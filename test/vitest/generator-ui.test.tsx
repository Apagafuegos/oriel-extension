import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { Generator, levelOf } from "@/src/ui/Generator.tsx";
import { GeneratorHistory } from "@/src/ui/GeneratorHistory.tsx";
import { loadTexts, t } from "@/src/ui/i18n.ts";
import { expectAccessible, fails, fakeClient, mount, unmount } from "./support/ui.ts";

beforeAll(() => loadTexts("en"));
afterEach(unmount);

const PASSWORD_DEFAULTS = {
  style: "password",
  length: 20,
  uppercase: true,
  lowercase: true,
  digits: true,
  symbols: true,
};

const HISTORY = [
  {
    password: "secret-one",
    site: "https://example.com/login",
    createdAt: Date.UTC(2024, 0, 2, 3, 4),
  },
  { password: "secret-two", site: "", createdAt: Date.UTC(2024, 1, 3, 4, 5) },
  { password: "secret-three", site: "not a url", createdAt: Date.UTC(2024, 2, 4, 5, 6) },
];

/** The control of the label with this text. */
const control = <T extends HTMLElement>(host: HTMLElement, label: string): T | undefined => {
  const found = [...host.querySelectorAll("label")].find((it) => it.textContent === label);
  return found?.control as T | undefined;
};

function clickLabel(host: HTMLElement, label: string): void {
  control<HTMLInputElement>(host, label)?.click();
}

function setRange(host: HTMLElement, label: string, value: number): void {
  const input = control<HTMLInputElement>(host, label);
  if (input === undefined) throw new Error(`no range labeled ${label}`);
  input.value = String(value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function setText(host: HTMLElement, label: string, value: string): void {
  const input = control<HTMLInputElement>(host, label);
  if (input === undefined) throw new Error(`no field labeled ${label}`);
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function clickButton(host: HTMLElement, text: string): void {
  const button = [...host.querySelectorAll("button")].find((it) => it.textContent === text);
  if (button === undefined) throw new Error(`no button ${text}`);
  button.click();
}

describe("generator-ui options", () => {
  it("sends the exact options on mount and after every change", async () => {
    const { client, payloads } = fakeClient({
      "generator/generate": () => ({ value: "pw", bits: 40 }),
    });
    const host = mount(() => <Generator client={client} onOpenHistory={() => {}} />);
    const options = () =>
      payloads("generator/generate").map((it) => (it as { options: unknown }).options);

    await expect.poll(() => options().length).toBe(1);
    expect(options()[0]).toEqual(PASSWORD_DEFAULTS);

    setRange(host, t("generator.length"), 30);
    await expect.poll(() => options().length).toBe(2);
    expect(options()[1]).toEqual({ ...PASSWORD_DEFAULTS, length: 30 });

    clickLabel(host, t("generator.uppercase"));
    await expect.poll(() => options().length).toBe(3);
    expect(options()[2]).toEqual({ ...PASSWORD_DEFAULTS, length: 30, uppercase: false });

    clickLabel(host, t("generator.passphrase"));
    await expect.poll(() => options().length).toBe(4);
    expect(options()[3]).toEqual({
      style: "passphrase",
      words: 6,
      separator: "-",
      capitalize: false,
    });

    clickLabel(host, t("generator.capitalize"));
    await expect.poll(() => options().length).toBe(5);
    expect(options()[4]).toEqual({
      style: "passphrase",
      words: 6,
      separator: "-",
      capitalize: true,
    });

    setText(host, t("generator.separator"), ".");
    await expect.poll(() => options().length).toBe(6);
    expect(options()[5]).toEqual({
      style: "passphrase",
      words: 6,
      separator: ".",
      capitalize: true,
    });

    setRange(host, t("generator.words"), 9);
    await expect.poll(() => options().length).toBe(7);
    expect(options()[6]).toEqual({
      style: "passphrase",
      words: 9,
      separator: ".",
      capitalize: true,
    });

    // Going back to passwords keeps what was chosen before.
    clickLabel(host, t("generator.password"));
    await expect.poll(() => options().length).toBe(8);
    expect(options()[7]).toEqual({ ...PASSWORD_DEFAULTS, length: 30, uppercase: false });
  });

  it("cannot switch off the last rule that is on", async () => {
    const { client } = fakeClient({ "generator/generate": () => ({ value: "pw", bits: 40 }) });
    const host = mount(() => <Generator client={client} onOpenHistory={() => {}} />);
    await expect.poll(() => host.querySelector("output.generated")?.textContent).toBe("pw");

    for (const label of [
      t("generator.uppercase"),
      t("generator.lowercase"),
      t("generator.symbols"),
    ]) {
      clickLabel(host, label);
    }
    const digits = control<HTMLInputElement>(host, t("generator.digits"));
    expect(digits?.checked).toBe(true);
    expect(digits?.disabled).toBe(true);
    digits?.click();
    expect(digits?.checked).toBe(true);
  });
});

describe("generator-ui answers", () => {
  it("ignores a late answer for older options", async () => {
    const pending: ((answer: { readonly value: string; readonly bits: number }) => void)[] = [];
    const { client } = fakeClient({
      "generator/generate": () =>
        new Promise((resolve) => {
          pending.push(resolve);
        }),
    });
    const host = mount(() => <Generator client={client} onOpenHistory={() => {}} />);
    await expect.poll(() => pending.length).toBe(1);

    setRange(host, t("generator.length"), 40);
    await expect.poll(() => pending.length).toBe(2);
    const first = pending[0];
    const second = pending[1];
    if (first === undefined || second === undefined) throw new Error("requests missing");

    second({ value: "newer", bits: 80 });
    await expect.poll(() => host.querySelector("output.generated")?.textContent).toBe("newer");
    first({ value: "older", bits: 20 });
    // Let the dropped answer arrive before checking again.
    await Promise.resolve();
    expect(host.querySelector("output.generated")?.textContent).toBe("newer");
  });
});

describe("generator-ui strength", () => {
  it("names the level of the bits and shows it", async () => {
    expect([0, 49, 50, 69, 70, 99, 100].map((it) => levelOf(it))).toEqual([
      "weak",
      "weak",
      "fair",
      "fair",
      "strong",
      "strong",
      "excellent",
    ]);

    const { client } = fakeClient({ "generator/generate": () => ({ value: "pw", bits: 60 }) });
    const host = mount(() => <Generator client={client} onOpenHistory={() => {}} />);
    const text = t("generator.strength", { level: t("generator.fair") });
    await expect.poll(() => host.querySelector("meter")?.getAttribute("aria-label")).toBe(text);
    expect(host.textContent).toContain(text);
    expect(host.querySelector("meter")?.getAttribute("value")).toBe("60");
  });
});

describe("generator-ui keep", () => {
  it("keeps a password before it copies or uses it", async () => {
    const order: string[] = [];
    const { client, payloads } = fakeClient({
      "generator/generate": () => ({ value: "pw-1", bits: 60 }),
      "generator/keep": () => {
        order.push("keep");
        return null;
      },
    });
    const host = mount(() => (
      <Generator
        client={client}
        onOpenHistory={() => {}}
        onUse={(password) => order.push(`use:${password}`)}
      />
    ));
    await expect.poll(() => host.querySelector("output.generated")?.textContent).toBe("pw-1");

    clickButton(host, t("action.copy"));
    await expect.poll(() => payloads("generator/keep")).toEqual([{ value: "pw-1", copy: true }]);
    await expect
      .poll(() => host.querySelector("[role=status]")?.textContent)
      .toBe(t("clipboard.copied", { label: t("generator.password") }));

    clickButton(host, t("generator.use"));
    await expect.poll(() => order).toEqual(["keep", "keep", "use:pw-1"]);
    expect(payloads("generator/keep")).toEqual([
      { value: "pw-1", copy: true },
      { value: "pw-1", copy: false },
    ]);
  });

  it("shows the error and does not use the password when keeping fails", async () => {
    const used: string[] = [];
    const { client } = fakeClient({
      "generator/generate": () => ({ value: "pw-2", bits: 60 }),
      "generator/keep": fails("Internal"),
    });
    const host = mount(() => (
      <Generator
        client={client}
        onOpenHistory={() => {}}
        onUse={(password) => used.push(password)}
      />
    ));
    await expect.poll(() => host.querySelector("output.generated")?.textContent).toBe("pw-2");

    clickButton(host, t("generator.use"));
    await expect
      .poll(() => host.querySelector("[role=alert]")?.textContent)
      .toBe(t("popup.failed"));
    expect(used).toEqual([]);
  });

  it("has no use button without onUse", async () => {
    const { client } = fakeClient({ "generator/generate": () => ({ value: "pw-3", bits: 60 }) });
    const host = mount(() => <Generator client={client} onOpenHistory={() => {}} />);
    await expect.poll(() => host.querySelector("output.generated")?.textContent).toBe("pw-3");
    const labels = [...host.querySelectorAll("button")].map((it) => it.textContent);
    expect(labels).not.toContain(t("generator.use"));
    expect(labels).toContain(t("action.copy"));
  });
});

describe("generator-ui history", () => {
  it("hides the passwords until the user asks for them", async () => {
    const { client } = fakeClient({ "generator/history": () => HISTORY });
    const host = mount(() => <GeneratorHistory client={client} onBack={() => {}} />);
    await expect.poll(() => host.textContent).toContain("example.com");

    expect(host.innerHTML).not.toContain("secret-one");
    expect(host.innerHTML).toContain("••••••••");
    // The site of a password from the generator view, and one that is not an address.
    expect(host.textContent).toContain(t("generator.title"));
    expect(host.textContent).toContain("not a url");

    host.querySelector<HTMLElement>("[aria-label^='Show: example.com']")?.click();
    expect(host.innerHTML).toContain("secret-one");
    expect(host.innerHTML).not.toContain("secret-two");
  });

  it("shows the empty text and asks before clearing", async () => {
    const empty = fakeClient({ "generator/history": () => [] });
    const host = mount(() => <GeneratorHistory client={empty.client} onBack={() => {}} />);
    await expect.poll(() => host.textContent).toContain(t("generator.historyEmpty"));
    const labels = [...host.querySelectorAll("button")].map((it) => it.textContent);
    expect(labels).not.toContain(t("generator.clearHistory"));
    unmount();

    const { client, payloads } = fakeClient({
      "generator/history": () => HISTORY,
      "generator/clear-history": () => null,
    });
    const full = mount(() => <GeneratorHistory client={client} onBack={() => {}} />);
    await expect.poll(() => full.textContent).toContain("example.com");

    clickButton(full, t("generator.clearHistory"));
    expect(full.textContent).toContain(t("generator.clearConfirm"));
    expect(payloads("generator/clear-history")).toEqual([]);

    clickButton(full, t("generator.clearHistory"));
    await expect.poll(() => payloads("generator/clear-history")).toEqual([{}]);
    await expect.poll(() => full.textContent).toContain(t("generator.historyEmpty"));
    expect(full.innerHTML).not.toContain("secret-one");
  });
});

describe("generator-ui accessibility", () => {
  it("has no violations in both styles and in the history", async () => {
    const { client } = fakeClient({
      "generator/generate": () => ({ value: "pw-aB3!", bits: 72 }),
      "generator/history": () => HISTORY,
    });
    const host = mount(() => (
      <Generator client={client} onOpenHistory={() => {}} onUse={() => {}} />
    ));
    await expect.poll(() => host.querySelector("output.generated")?.textContent).toBe("pw-aB3!");
    await expectAccessible(host);

    clickLabel(host, t("generator.passphrase"));
    await expect.poll(() => host.querySelector("output.generated")?.textContent).toBe("pw-aB3!");
    await expectAccessible(host);
    unmount();

    const historyHost = mount(() => <GeneratorHistory client={client} onBack={() => {}} />);
    await expect.poll(() => historyHost.textContent).toContain("example.com");
    await expectAccessible(historyHost);
  });
});
