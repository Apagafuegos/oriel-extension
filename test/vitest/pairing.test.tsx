import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { ProtocolError } from "@/src/protocol/errors.ts";
import type { DesktopProblem, DesktopView } from "@/src/protocol/messages.ts";
import { errorText, loadTexts, t } from "@/src/ui/i18n.ts";
import { Desktop } from "@/src/ui/settings/Desktop.tsx";
import { Pairing } from "@/src/ui/settings/Pairing.tsx";
import { type Answers, expectAccessible, fakeClient, mount, unmount } from "./support/ui.ts";

// The desktop section of the options page, and the words that both applications compare.

beforeAll(() => loadTexts("en"));
afterEach(unmount);

const WORDS = "alpha-bravo-charlie-delta-echo";

const OFF: DesktopView = { isPaired: false, state: { status: "off", problem: null } };
const PAIRED_OFF: DesktopView = { isPaired: true, state: { status: "off", problem: null } };
const CONNECTING: DesktopView = { isPaired: false, state: { status: "connecting" } };

function buttonOf(host: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find((it) => it.textContent === text);
}

function requiredButton(host: HTMLElement, text: string): HTMLButtonElement {
  const found = buttonOf(host, text);
  if (found === undefined) throw new Error(`no button ${text}`);
  return found;
}

function mountDesktop(
  answers: Answers,
  requestAccess: () => Promise<boolean> = () => Promise.resolve(true),
) {
  const fake = fakeClient(answers);
  const host = mount(() => <Desktop client={fake.client} requestAccess={requestAccess} />);
  return { fake, host };
}

describe("pairing: the words", () => {
  it("pairing shows the words and both answers, different first", () => {
    const host = mount(() => (
      <Pairing words={WORDS} isConfirmed={false} onConfirm={() => {}} onCancel={() => {}} />
    ));
    expect(host.querySelector("h3")?.textContent).toBe(t("desktop.compare"));
    expect([...host.querySelectorAll("ol.words li")].map((it) => it.textContent)).toEqual([
      "alpha",
      "bravo",
      "charlie",
      "delta",
      "echo",
    ]);
    expect(host.textContent).toContain(t("desktop.compareHint"));
    const buttons = [...host.querySelectorAll("button")];
    expect(buttons.map((it) => it.textContent)).toEqual([
      t("desktop.different"),
      t("desktop.same"),
    ]);
    expect(buttons.some((it) => it.classList.contains("primary"))).toBe(false);
    expect(buttonOf(host, t("desktop.same"))?.disabled).toBe(true);
  });

  it("pairing confirms only after the delay and only from a real click", async () => {
    let confirmed = 0;
    const host = mount(() => (
      <Pairing
        words={WORDS}
        isConfirmed={false}
        onConfirm={() => {
          confirmed += 1;
        }}
        onCancel={() => {}}
      />
    ));
    const same = requiredButton(host, t("desktop.same"));
    expect(same.disabled).toBe(true);
    await expect.poll(() => same.disabled, { timeout: 3000 }).toBe(false);
    // A click that no input produced must not confirm.
    same.click();
    expect(confirmed).toBe(0);
    await userEvent.click(same);
    expect(confirmed).toBe(1);
  });

  it("pairing cancels, and waits for the desktop app once confirmed", async () => {
    let cancelled = 0;
    const host = mount(() => (
      <Pairing
        words={WORDS}
        isConfirmed={false}
        onConfirm={() => {}}
        onCancel={() => {
          cancelled += 1;
        }}
      />
    ));
    await userEvent.click(requiredButton(host, t("desktop.different")));
    expect(cancelled).toBe(1);

    unmount();
    const waiting = mount(() => (
      <Pairing
        words={WORDS}
        isConfirmed={true}
        onConfirm={() => {}}
        onCancel={() => {
          cancelled += 1;
        }}
      />
    ));
    expect(waiting.querySelector("[role=status]")?.textContent).toBe(t("desktop.waiting"));
    await userEvent.click(requiredButton(waiting, t("action.cancel")));
    expect(cancelled).toBe(2);
  });
});

describe("pairing: the desktop section", () => {
  it("pairing loads the state once and follows later changes", async () => {
    const { fake, host } = mountDesktop({ "desktop/state": () => OFF });
    await expect.poll(() => host.textContent).toContain(t("desktop.about"));
    expect(fake.payloads("desktop/state")).toEqual([{}]);
    fake.announceDesktop({ isPaired: true, state: { status: "connected" } });
    await expect.poll(() => host.textContent).toContain(t("desktop.connected"));
  });

  it("pairing keeps a change that arrives before the first load", async () => {
    let resolveState: ((view: DesktopView) => void) | undefined;
    const { fake, host } = mountDesktop({
      "desktop/state": () =>
        new Promise<DesktopView>((resolve) => {
          resolveState = resolve;
        }),
    });
    fake.announceDesktop({ isPaired: true, state: { status: "connected" } });
    resolveState?.(OFF);
    await expect.poll(() => host.textContent).toContain(t("desktop.connected"));
    expect(host.textContent).not.toContain(t("desktop.about"));
  });

  it("pairing asks the browser and pairs, without a message when it refuses", async () => {
    let asked = 0;
    const { fake, host } = mountDesktop(
      { "desktop/state": () => OFF, "desktop/pair": () => null },
      () => {
        asked += 1;
        return Promise.resolve(true);
      },
    );
    await expect.poll(() => buttonOf(host, t("desktop.connect"))).toBeDefined();
    buttonOf(host, t("desktop.connect"))?.click();
    // The browser only shows its prompt while the click is running.
    expect(asked).toBe(1);
    await expect.poll(() => fake.payloads("desktop/pair")).toEqual([{}]);

    unmount();
    const refused = mountDesktop({ "desktop/state": () => OFF, "desktop/pair": () => null }, () =>
      Promise.resolve(false),
    );
    await expect.poll(() => buttonOf(refused.host, t("desktop.connect"))).toBeDefined();
    await userEvent.click(requiredButton(refused.host, t("desktop.connect")));
    await expect
      .poll(() => refused.host.querySelector("[role=alert]")?.textContent)
      .toBe(t("desktop.notAllowed"));
    expect(refused.fake.payloads("desktop/pair")).toEqual([]);
  });

  it("pairing cancels while connecting and confirms or cancels the words", async () => {
    const { fake, host } = mountDesktop({
      "desktop/state": () => CONNECTING,
      "desktop/disconnect": () => null,
    });
    await expect
      .poll(() => host.querySelector("[role=status]")?.textContent)
      .toBe(t("desktop.connecting"));
    await userEvent.click(requiredButton(host, t("action.cancel")));
    await expect.poll(() => fake.payloads("desktop/disconnect")).toEqual([{}]);

    unmount();
    const comparing = mountDesktop({
      "desktop/state": () => ({
        isPaired: false,
        state: { status: "comparing", words: WORDS, isConfirmed: false },
      }),
      "desktop/confirm": () => null,
      "desktop/disconnect": () => null,
    });
    await expect.poll(() => comparing.host.querySelector("ol.words")).not.toBeNull();
    const same = requiredButton(comparing.host, t("desktop.same"));
    await expect.poll(() => same.disabled, { timeout: 3000 }).toBe(false);
    await userEvent.click(same);
    await expect.poll(() => comparing.fake.payloads("desktop/confirm")).toEqual([{}]);
    await userEvent.click(requiredButton(comparing.host, t("desktop.different")));
    await expect.poll(() => comparing.fake.payloads("desktop/disconnect")).toEqual([{}]);
  });

  it("pairing removes a connected app", async () => {
    const { fake, host } = mountDesktop({
      "desktop/state": () => ({ isPaired: true, state: { status: "connected" } }),
      "desktop/unpair": () => null,
    });
    await expect.poll(() => host.textContent).toContain(t("desktop.connected"));
    await userEvent.click(requiredButton(host, t("desktop.remove")));
    await expect.poll(() => fake.payloads("desktop/unpair")).toEqual([{}]);
  });

  it("pairing tries again with a paired app, and pairs again after an identity change", async () => {
    const { fake, host } = mountDesktop({
      "desktop/state": () => PAIRED_OFF,
      "desktop/connect": () => null,
      "desktop/unpair": () => null,
    });
    await expect.poll(() => buttonOf(host, t("desktop.tryAgain"))).toBeDefined();
    buttonOf(host, t("desktop.tryAgain"))?.click();
    await expect.poll(() => fake.payloads("desktop/connect")).toEqual([{}]);
    await userEvent.click(requiredButton(host, t("desktop.remove")));
    await expect.poll(() => fake.payloads("desktop/unpair")).toEqual([{}]);

    unmount();
    const changed = mountDesktop({
      "desktop/state": () => ({
        isPaired: true,
        state: { status: "off", problem: "identity-changed" },
      }),
      "desktop/pair": () => null,
    });
    await expect.poll(() => buttonOf(changed.host, t("desktop.connect"))).toBeDefined();
    await userEvent.click(requiredButton(changed.host, t("desktop.connect")));
    await expect.poll(() => changed.fake.payloads("desktop/pair")).toEqual([{}]);
  });

  it("pairing shows every problem text", async () => {
    const cases: readonly (readonly [DesktopProblem, string | null])[] = [
      ["not-installed", t("desktop.notInstalled")],
      ["not-running", t("desktop.notRunning")],
      ["not-allowed", t("desktop.notAllowed")],
      ["identity-changed", t("desktop.changed")],
      ["failed", t("desktop.failed")],
      ["closed", t("desktop.failed")],
    ];
    for (const [problem, text] of cases) {
      unmount();
      const { host } = mountDesktop({
        "desktop/state": () => ({ isPaired: false, state: { status: "off", problem } }),
      });
      await expect.poll(() => host.textContent).toContain(t("desktop.about"));
      expect(host.querySelector("[role=alert]")?.textContent ?? null).toBe(text);
    }
  });

  it("pairing shows no error when a paired app has only been closed", async () => {
    const { host } = mountDesktop({
      "desktop/state": () => ({ isPaired: true, state: { status: "off", problem: "closed" } }),
    });
    await expect.poll(() => host.textContent).toContain(t("desktop.notConnected"));
    expect(host.querySelector("[role=alert]")).toBeNull();
  });

  it("pairing shows a failed request and keeps its button disabled while it runs", async () => {
    let rejectState: ((problem: unknown) => void) | undefined;
    const { fake, host } = mountDesktop({
      "desktop/state": () => CONNECTING,
      "desktop/disconnect": () =>
        new Promise<null>((_resolve, reject) => {
          rejectState = reject;
        }),
    });
    await expect.poll(() => buttonOf(host, t("action.cancel"))).toBeDefined();
    const cancel = requiredButton(host, t("action.cancel"));
    cancel.click();
    await expect.poll(() => cancel.disabled).toBe(true);
    rejectState?.(new ProtocolError("Internal"));
    await expect.poll(() => cancel.disabled).toBe(false);
    await expect
      .poll(() => host.querySelector("[role=alert]")?.textContent)
      .toBe(errorText("Internal"));
    expect(fake.payloads("desktop/disconnect")).toEqual([{}]);
  });

  it("pairing is accessible in its main states", async () => {
    const cases: readonly (readonly [DesktopView, string])[] = [
      [OFF, t("desktop.about")],
      [
        { isPaired: false, state: { status: "comparing", words: WORDS, isConfirmed: false } },
        t("desktop.compare"),
      ],
      [
        { isPaired: false, state: { status: "comparing", words: WORDS, isConfirmed: true } },
        t("desktop.waiting"),
      ],
      [{ isPaired: true, state: { status: "connected" } }, t("desktop.connected")],
      [
        { isPaired: true, state: { status: "off", problem: "identity-changed" } },
        t("desktop.notConnected"),
      ],
    ];
    for (const [view, marker] of cases) {
      unmount();
      const { host } = mountDesktop({ "desktop/state": () => view });
      await expect.poll(() => host.textContent).toContain(marker);
      await expectAccessible(host);
    }
  });
});
