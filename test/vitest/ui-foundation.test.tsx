import axe from "axe-core";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { App, type AppProps } from "@/src/ui/App.tsx";
import "@/src/ui/base.css";
import "@/src/ui/app.css";
import { type ErrorCode, ProtocolError } from "@/src/protocol/errors.ts";
import type {
  DesktopUnlock,
  FillOutcome,
  ItemSummary,
  SessionState,
} from "@/src/protocol/messages.ts";
import type { Client } from "@/src/ui/client.ts";
import { chooseLocale, LOCALES, loadTexts, t } from "@/src/ui/i18n.ts";
import { createListKeys } from "@/src/ui/list-keys.ts";

const UNLOCKED: SessionState = {
  ...{ status: "unlocked", mode: "full", offline: false, signInNeeded: false, retryAt: null },
};
const LOCKED: SessionState = { ...UNLOCKED, status: "locked" };
const ITEMS: readonly ItemSummary[] = [
  { itemId: "a", itemType: "login", name: "Shop", subtitle: "jane" },
  { itemId: "b", itemType: "login", name: "Shop at work", subtitle: "jane@work.test" },
  { itemId: "c", itemType: "apiKey", name: "Key", subtitle: "", savedHost: "api.shop.test" },
];
const FILLED: FillOutcome = { status: "done", filled: ["username"], skipped: [], failed: [] };
const fails = (code: ErrorCode) => () => {
  throw new ProtocolError(code);
};

let dispose: (() => void) | undefined;
type Answers = Partial<Record<string, (payload: never) => unknown>>;
function mount(answers: Answers = {}, props: Partial<AppProps> = {}) {
  const log: string[] = [];
  const listeners = new Set<(state: SessionState) => void>();
  const all: Answers = { "items/suggest": () => ITEMS, "fill/request": () => FILLED, ...answers };
  const client: Client = {
    send: async (type, payload) => {
      log.push(`${type} ${JSON.stringify(payload)}`);
      return (await all[type]?.(payload as never)) as never;
    },
    onSessionChanged(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onDesktopChanged: () => () => {},
  };
  const host = document.createElement("div");
  document.body.append(host);
  const tab = { id: 7, origin: "https://shop.test" };
  dispose = render(
    () => (
      <App
        {...{ client, tab, state: UNLOCKED }}
        onFilled={() => log.push("closed")}
        onOpenSettings={() => log.push("settings")}
        {...props}
      />
    ),
    host,
  );
  const announce = (state: SessionState) => {
    for (const listener of listeners) listener(state);
  };
  return { host, log, announce, listeners };
}
beforeAll(() => loadTexts("en-US"));
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
});

const rows = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>("[role=option]")];
const active = (host: HTMLElement) =>
  host.querySelector("[aria-selected=true] .row-title")?.textContent;
const hasList = (host: HTMLElement) =>
  expect.poll(() => document.activeElement === host.querySelector("[role=listbox]")).toBe(true);
const fillsOf = (log: readonly string[]) => log.filter((it) => it.startsWith("fill/request"));

describe("ui-foundation: current site", () => {
  it("fills the first item with Enter alone, and closes", async () => {
    const { host, log } = mount();
    await hasList(host);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => log.at(-1)).toBe("closed");
    expect(fillsOf(log)).toEqual(['fill/request {"tabId":7,"itemId":"a"}']);
  });

  it("moves with the keys, and starts over at the ends", async () => {
    const { host, log } = mount();
    await hasList(host);
    const seen: unknown[] = [];
    for (const key of ["ArrowDown", "End", "ArrowDown", "ArrowUp", "Home", "ArrowDown"]) {
      await userEvent.keyboard(`{${key}}`);
      seen.push(active(host));
    }
    expect(seen).toEqual(["Shop at work", "Key", "Shop", "Key", "Shop", "Shop at work"]);
    const list = host.querySelector("[role=listbox]");
    expect(list?.getAttribute("aria-activedescendant")).toBe("item-b");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => log.at(-1)).toBe("closed");
    expect(fillsOf(log)).toEqual(['fill/request {"tabId":7,"itemId":"b"}']);
  });

  it("fills on a click, and only once at a time", async () => {
    let finish = (_: FillOutcome) => {};
    const { host, log } = mount({
      "fill/request": () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    await hasList(host);
    rows(host)[2]?.click();
    rows(host)[0]?.click();
    await userEvent.keyboard("{Enter}");
    expect(fillsOf(log)).toEqual(['fill/request {"tabId":7,"itemId":"c"}']);
    finish(FILLED);
    await expect.poll(() => log.at(-1)).toBe("closed");
  });

  it("stays open and says what is missing", async () => {
    const skipped = [{ kind: "currentPassword", reason: "ReadOnly" }] as const;
    const { host, log } = mount({ "fill/request": () => ({ ...FILLED, skipped }) });
    await hasList(host);
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => host.querySelector("[role=status]")?.textContent)
      .toContain("read-only");
    expect(log).not.toContain("closed");
  });

  it("names the site that an item was saved for, and shows markup as text", async () => {
    const name = "<img src=x onerror=alert(1)>";
    const { host } = mount({ "items/suggest": () => [{ ...ITEMS[2], name }] });
    await hasList(host);
    expect(rows(host)[0]?.textContent).toContain(name);
    expect(rows(host)[0]?.textContent).toContain("Saved for api.shop.test");
    expect(host.querySelector("img")).toBeNull();
  });

  it("tells when there is nothing, or no page", async () => {
    const { host } = mount({ "items/suggest": () => [] });
    await expect.poll(() => host.textContent).toContain("No saved login for this site");
    dispose?.();
    const other = mount({}, { tab: null });
    await expect.poll(() => other.host.textContent).toContain("Open a website");
    expect(other.log).toEqual(["tag-filter/get {}"]);
  });
});

describe("ui-foundation: session", () => {
  it("unlocks and shows the items", async () => {
    const { host, log } = mount({ "session/unlock": () => UNLOCKED }, { state: LOCKED });
    await userEvent.keyboard("secret{Enter}");
    await hasList(host);
    expect(log.slice(0, 2)).toEqual([
      ...["desktop/state {}", 'session/unlock {"password":"secret"}'],
    ]);
    expect(host.querySelector("input")).toBeNull();
  });

  it("unlocks with a paired desktop app, or says why not", async () => {
    let outcome: DesktopUnlock = "denied";
    const { host } = mount(
      {
        "desktop/state": () => ({ isPaired: true, state: { status: "connected" } }),
        ...{ "desktop/unlock": () => outcome, "session/state": () => UNLOCKED },
      },
      { state: LOCKED },
    );
    const button = () =>
      [...host.querySelectorAll("button")].find((it) => it.textContent === t("desktop.unlock"));
    await expect.poll(button).toBeDefined();
    for (const [next, text] of [
      ["denied", t("desktop.unlockDenied")],
      ["other-account", t("desktop.otherAccount")],
      ["failed", t("desktop.failed")],
      ["unavailable", t("desktop.notRunning")],
    ] as const) {
      outcome = next;
      await userEvent.click(button() as HTMLButtonElement);
      await expect.poll(() => host.querySelector("[role=alert]")?.textContent).toBe(text);
    }
    outcome = "unlocked";
    await userEvent.click(button() as HTMLButtonElement);
    await hasList(host);
  });

  it("explains a wrong password, and waits after too many", async () => {
    let state = LOCKED;
    const { host, log } = mount(
      { "session/unlock": fails("AuthenticationFailed"), "session/state": () => state },
      { state },
    );
    const alert = () => host.querySelector("[role=alert]")?.textContent;
    await userEvent.keyboard("wrong{Enter}");
    await expect.poll(alert).toBe("Wrong master password. Try again.");
    state = { ...LOCKED, retryAt: Date.now() + 1_500 };
    await userEvent.keyboard("wrong{Enter}");
    await expect.poll(alert).toMatch(/^Too many attempts\. Try again in \d seconds?\.$/);
    await userEvent.keyboard("wrong{Enter}");
    expect(log.filter((it) => it.startsWith("session/unlock"))).toHaveLength(2);
    await expect
      .poll(() => host.querySelector<HTMLButtonElement>("[type=submit]")?.disabled, {
        timeout: 3_000,
      })
      .toBe(false);
  });

  it("removes the items as soon as the vault is locked", async () => {
    const { host, log, announce, listeners } = mount();
    await hasList(host);
    host.querySelector<HTMLElement>("[aria-label='Lock now']")?.click();
    expect(log.at(-1)).toBe("session/lock {}");
    announce(LOCKED);
    expect(rows(host)).toEqual([]);
    expect(host.textContent).not.toContain("jane");
    expect(host.querySelector("input")).not.toBeNull();
    dispose?.();
    dispose = undefined;
    expect(listeners.size).toBe(0);
  });

  it("asks a new user to set it up", async () => {
    const { host, log } = mount({}, { state: { ...UNLOCKED, status: "signed-out" } });
    host.querySelector<HTMLElement>(".primary")?.click();
    expect(log).toEqual(["settings"]);
  });
});

describe("ui-foundation: accessibility", () => {
  const partial: Answers = {
    "fill/request": () => ({
      ...FILLED,
      skipped: [{ kind: "currentPassword", reason: "ReadOnly" }],
    }),
  };
  const offline = { ...UNLOCKED, offline: true };
  const screens: [string, Answers, SessionState][] = [
    ["items", partial, offline],
    ["nothing", { "items/suggest": () => [] }, UNLOCKED],
    [
      "unlock",
      { "session/unlock": fails("AuthenticationFailed"), "session/state": () => LOCKED },
      LOCKED,
    ],
    ["set-up", {}, { ...UNLOCKED, status: "signed-out" }],
  ];
  const themes = ["light", "dark", "high-contrast"];
  it.each(screens.flatMap((it) => themes.map((theme) => [theme, ...it] as const)))(
    "has no violation (%s, %s)",
    async (theme, name, answers, state) => {
      document.documentElement.dataset["pkTheme"] = theme;
      try {
        const { host } = mount(answers, { state });
        if (name === "items") {
          await hasList(host);
          await userEvent.keyboard("{Enter}");
          await expect.poll(() => host.querySelector(".result")).not.toBeNull();
        }
        if (name === "unlock") {
          await userEvent.keyboard("wrong{Enter}");
          await expect.poll(() => host.querySelector("[role=alert]")?.textContent).not.toBe("");
        }
        const { violations } = await axe.run(host, {
          runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"],
        });
        expect(violations.map(({ id, nodes }) => [id, nodes.map((it) => it.html)])).toEqual([]);
      } finally {
        delete document.documentElement.dataset["pkTheme"];
      }
    },
  );
});

describe("ui-foundation: lists", () => {
  it("leave typing and input methods alone, and survive changes", () => {
    const [ids, setIds] = createSignal<readonly string[]>(["a", "b", "c"]);
    const chosen: string[] = [];
    const input = document.createElement("input");
    document.body.append(input);
    let keys: ReturnType<typeof createListKeys> | undefined;
    dispose = render(() => {
      keys = createListKeys({ ids, onChoose: (id) => chosen.push(id) });
      input.addEventListener("keydown", keys.onKeyDown);
      return null;
    }, document.createElement("div"));
    /** Returns whether the list took the key. */
    const press = (key: string, more: KeyboardEventInit = {}) =>
      !input.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true, ...more }));
    expect([press("Home"), press("End"), press("x"), press("ArrowDown", { altKey: true })]).toEqual(
      [...[false, false, false, false]],
    );
    expect(press("Enter", { isComposing: true })).toBe(false);
    expect(press("ArrowDown")).toBe(true);
    expect(keys?.active()).toBe("b");
    setIds(["c", "b"]);
    expect(keys?.active()).toBe("b");
    setIds(["c"]);
    expect(keys?.active()).toBe("c");
    press("Enter");
    press("Enter", { repeat: true });
    expect(chosen).toEqual(["c"]);
    setIds([]);
    expect(press("Enter")).toBe(false);
  });
});

describe("ui-foundation: languages", () => {
  it("have every text with the same arguments", async () => {
    const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name).sort();
    const en = (await LOCALES.en()).default;
    for (const [locale, load] of Object.entries(LOCALES)) {
      const { shared, own } = (await load()).default;
      expect(shared.locale).toBe(locale);
      expect(Object.keys(own)).toEqual(Object.keys(en.own));
      for (const [key, text] of Object.entries(own)) {
        expect(text, `${locale} ${key}`).not.toBe("");
        expect(names(text), `${locale} ${key}`).toEqual(names(en.own[key as keyof typeof en.own]));
      }
    }
  });

  it("are chosen like the browser's own", async () => {
    expect(["pt-BR", "de_AT", "ZH-tw", "xx", ""].map(chooseLocale)).toEqual([
      ...["pt", "de", "zh", "en", "en"],
    ]);
    await loadTexts("de-DE");
    expect(t("popup.savedFor", { host: "{host}" })).toBe("Gespeichert für {host}");
    expect(t("unlock.retryIn", { seconds: 1 })).toContain("1");
    expect(document.documentElement.lang).toBe("de");
    await loadTexts("en");
  });
});
