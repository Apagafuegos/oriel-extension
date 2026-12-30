import { createSignal } from "solid-js";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { type Access, App as Options } from "@/entrypoints/options/App.tsx";
import type { SessionState, Settings } from "@/src/protocol/messages.ts";
import { App, type Tab } from "@/src/ui/App.tsx";
import { loadTexts, t } from "@/src/ui/i18n.ts";
import "@/src/ui/app.css";
import { type Answers, expectAccessible, fails, fakeClient, mount, unmount } from "./support/ui.ts";

// The views together, as the popup, the side panel and the settings show them.

beforeAll(() => loadTexts("en"));
afterEach(unmount);

const UNLOCKED: SessionState = {
  ...{ status: "unlocked", mode: "full", offline: false, signInNeeded: false, retryAt: null },
};
const LOCKED: SessionState = { ...UNLOCKED, status: "locked" };
const SHOP = { itemId: "a", itemType: "login", name: "Shop", subtitle: "jane" } as const;
const BANK = { itemId: "b", itemType: "login", name: "Bank", subtitle: "jo" } as const;
const TAB: Tab = { id: 7, origin: "https://shop.test" };

const VAULT: Answers = {
  "tag-filter/get": () => ({ known: [], chosen: [], missing: [] }),
  "items/suggest": () => [SHOP],
  "items/search": () => ({ total: 2, items: [BANK, SHOP] }),
  "items/get": () => ({
    ...{ item: BANK, revision: 3 },
    fields: [{ field: "/data/login/username", label: "username", secret: false, value: "jo" }],
  }),
  "items/edit": () => ({
    revision: 3,
    item: JSON.stringify({ name: "Bank", data: { login: { username: "jo" } } }),
  }),
  "items/folders": () => [],
  "items/save": () => ({ itemId: "b", revision: 4 }),
  "items/delete": () => null,
  "generator/generate": () => ({ value: "generated", bits: 120 }),
  "generator/history": () => [],
  "fill/request": () => ({ status: "done", filled: ["username"], skipped: [], failed: [] }),
};

const button = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (it) => (it.getAttribute("aria-label") ?? it.textContent) === name,
  );
function press(host: HTMLElement, name: string): void {
  const found = button(host, name);
  if (found === undefined) throw new Error(`no button "${name}"`);
  found.click();
}
const titleOf = (host: HTMLElement) => () => host.querySelector("h1")?.textContent;
const names = (host: HTMLElement) => () =>
  [...host.querySelectorAll("[role=option] .row-title")].map((it) => it.textContent);
const control = (host: HTMLElement, label: string) =>
  [...host.querySelectorAll("label")].find((it) => it.textContent === label)
    ?.control as HTMLInputElement;

function vault(answers: Answers = {}, initial: Tab | null = TAB, isPanel = false) {
  const fake = fakeClient({ ...VAULT, ...answers });
  const [tab, setTab] = createSignal(initial);
  const filled: string[] = [];
  const host = mount(() => (
    <App
      {...{ client: fake.client, isPanel }}
      state={UNLOCKED}
      tab={tab()}
      onFilled={() => filled.push("filled")}
      onOpenSettings={() => {}}
    />
  ));
  return { ...fake, host, setTab, filled };
}

describe("app: tags of this browser", () => {
  const WORK: Answers = {
    "tag-filter/get": () => ({ known: ["Work"], chosen: ["Work"], missing: [] }),
  };
  const showAll = (count: number) => t("tags.showAll", { count });

  it("leave out logins of a page until the user asks for all", async () => {
    const { host, setTab } = vault({
      ...WORK,
      "items/suggest": () => [SHOP, { ...BANK, hidden: true }],
    });
    await expect.poll(names(host)).toEqual(["Shop"]);
    await expectAccessible(host);
    press(host, showAll(1));
    await expect.poll(names(host)).toEqual(["Shop", "Bank"]);
    setTab({ id: 8, origin: "https://bank.test" });
    await expect.poll(names(host)).toEqual(["Shop"]);
  });

  it("do not let the page look as if it had no login", async () => {
    const { host } = vault({ ...WORK, "items/suggest": () => [{ ...BANK, hidden: true }] });
    await expect.poll(() => host.textContent).toContain(t("tags.none", { names: "Work" }));
    press(host, showAll(1));
    await expect.poll(names(host)).toEqual(["Bank"]);
  });

  it("leave out items of the search, but not while items are selected", async () => {
    const { host, payloads } = vault({
      ...WORK,
      ...{ "labels/list": () => ({ folders: [], tags: [] }), "items/labels": () => [] },
      "items/search": ({ all }) =>
        all ? { total: 2, items: [BANK, SHOP] } : { total: 1, items: [SHOP], hidden: 1 },
    });
    press(host, t("search.label"));
    await expect.poll(names(host)).toEqual(["Shop"]);
    press(host, t("pick.several"));
    await expect.poll(names(host)).toEqual(["Bank", "Shop"]);
    press(host, t("action.cancel"));
    await expect.poll(names(host)).toEqual(["Shop"]);
    press(host, showAll(1));
    await expect.poll(names(host)).toEqual(["Bank", "Shop"]);
    expect(payloads("items/search").at(-1)).toMatchObject({ all: true });
    expect(button(host, showAll(1))).toBeUndefined();
  });

  it("are reported when they are gone", async () => {
    const { host, payloads } = vault({
      "tag-filter/get": () => ({ known: [], chosen: [], missing: ["Work"] }),
      "tag-filter/set": () => null,
    });
    const text = t("tags.missing", { names: "Work" });
    await expect.poll(() => host.textContent).toContain(text);
    press(host, t("tags.dismiss"));
    await expect.poll(() => host.textContent).not.toContain(text);
    expect(payloads("tag-filter/set")).toEqual([{ tags: [] }]);
  });
});

describe("app: vault", () => {
  it("goes from the search to an item, its form and back, and keeps the search", async () => {
    const { host, payloads } = vault();
    press(host, t("search.label"));
    await expect.poll(names(host)).toEqual(["Bank", "Shop"]);
    await userEvent.keyboard("ba");
    await expect.poll(() => payloads("items/search").at(-1)).toMatchObject({ query: "ba" });
    await userEvent.keyboard("{Enter}");
    await expect.poll(titleOf(host)).toBe("Bank");
    press(host, t("item.edit"));
    await expect.poll(() => control(host, t("edit.name"))?.value).toBe("Bank");
    press(host, t("action.save"));
    await expect.poll(titleOf(host)).toBe("Bank");
    press(host, t("item.back"));
    await expect.poll(() => host.querySelector<HTMLInputElement>("input")?.value).toBe("ba");
  });

  it("keeps what is being typed when the background reports something", async () => {
    const { host, announce } = vault();
    press(host, t("item.new"));
    press(host, t("item.type.login"));
    await expect.poll(() => control(host, t("edit.name"))?.value).toBe("shop.test");
    expect(control(host, t("field.uri")).value).toBe("https://shop.test");
    await userEvent.fill(control(host, t("field.username")), "typed");
    announce({ ...UNLOCKED, offline: true });
    expect(host.textContent).toContain("Offline");
    expect(control(host, t("field.username")).value).toBe("typed");
    // Only the form's own way back, which asks first.
    expect(button(host, t("search.label"))).toBeUndefined();
  });

  it("removes everything when the vault is locked, and starts over after that", async () => {
    const { host, announce } = vault();
    press(host, t("search.label"));
    await expect.poll(names(host)).toEqual(["Bank", "Shop"]);
    await userEvent.keyboard("ba{Enter}");
    await expect.poll(titleOf(host)).toBe("Bank");
    announce(LOCKED);
    expect(host.textContent).not.toContain("jo");
    announce(UNLOCKED);
    await expect.poll(names(host)).toEqual(["Shop"]);
    press(host, t("search.label"));
    expect(host.querySelector<HTMLInputElement>("input")?.value).toBe("");
  });

  it("fills an item from its view, only where there is a page", async () => {
    const { host, payloads, filled, setTab } = vault();
    press(host, t("search.label"));
    await expect.poll(names(host)).toEqual(["Bank", "Shop"]);
    await userEvent.keyboard("{Enter}");
    await expect.poll(titleOf(host)).toBe("Bank");
    press(host, t("action.fill"));
    await expect.poll(() => filled).toEqual(["filled"]);
    expect(payloads("fill/request")).toEqual([{ tabId: 7, itemId: "b" }]);
    setTab({ id: 8, origin: null });
    expect(button(host, t("action.fill"))).toBeUndefined();
  });

  it("never offers the logins of the previous page", async () => {
    let answer = (_: readonly (typeof SHOP | typeof BANK)[]) => {};
    const { host, setTab } = vault(
      {
        "items/suggest": ({ tabId }) =>
          tabId === 7
            ? [SHOP]
            : new Promise((resolve) => {
                answer = resolve;
              }),
      },
      TAB,
      true,
    );
    await expect.poll(names(host)).toEqual(["Shop"]);
    setTab({ id: 8, origin: "https://bank.test" });
    expect(names(host)()).toEqual([]);
    await expect.poll(() => String(answer)).not.toBe("(_) => {}");
    answer([BANK]);
    await expect.poll(names(host)).toEqual(["Bank"]);
    expect(host.textContent).toContain("bank.test");
  });

  it("explains in the panel why it does not know the page", async () => {
    const { host, announce } = vault({ "items/suggest": () => [] }, { id: 7, origin: null }, true);
    await expect.poll(() => host.textContent).toContain(t("popup.noPage"));
    announce({ ...UNLOCKED, mode: "minimal" });
    await expect.poll(() => host.textContent).toContain(t("settings.accessMinimal"));
  });

  it("is accessible in every view", async () => {
    const { host } = vault();
    for (const name of ["search.label", "item.new", "generator.title"] as const) {
      press(host, t(name));
      await expect.poll(() => host.querySelector("[aria-current]")?.ariaLabel).toBe(t(name));
      await expectAccessible(host);
    }
    press(host, t("generator.history"));
    await expect.poll(titleOf(host)).toBe(t("generator.history"));
    await expectAccessible(host);
  });
});

const SETTINGS: Settings = {
  ...{ lockAfterMinutes: 15, clipboardClearSeconds: 30, lockWithDesktop: true, agentFill: false },
  ...{ inlineMenu: true, accessibleMenu: false, continueSignIn: true, copyTotpAfterFill: true },
  passkeyUpgrades: false,
};
const ACCOUNT = { server: "https://vault.test", email: "jane@pk.test" };

function options(state: SessionState, answers: Answers = {}, access: Partial<Access> = {}) {
  const asked: string[] = [];
  const fake = fakeClient({
    "account/get": () => (state.status === "signed-out" ? null : ACCOUNT),
    "settings/get": () => SETTINGS,
    "settings/update": () => null,
    "sites/list": () => [],
    "two-step/get": () => ({ isOn: false, codesLeft: 0 }),
    "devices/list": () => [],
    "auth/sign-in": () => ({ next: "second-factor" }),
    "auth/second-factor": () => null,
    ...answers,
  });
  const all: Access = {
    requestServer: async (origin) => asked.push(`server ${origin}`) > 0,
    requestFull: async () => asked.push("full") > 0,
    dropFull: async (server) => void asked.push(`drop ${server}`),
    ...access,
  };
  const host = mount(() => <Options client={fake.client} state={state} access={all} />);
  return { ...fake, host, asked };
}

describe("app: settings", () => {
  it("leads a new user from the server to the settings", async () => {
    const { host, asked, announce, payloads } = options({
      ...{ ...UNLOCKED, status: "signed-out", mode: "minimal" },
    });
    await userEvent.fill(control(host, t("setup.server")), "vault.test");
    press(host, t("action.continue"));
    await expect.poll(() => control(host, t("setup.email"))).toBeDefined();
    await userEvent.fill(control(host, t("setup.email")), "jane@pk.test");
    await userEvent.fill(control(host, t("unlock.masterPassword")), "secret");
    press(host, t("setup.signIn"));
    await expect.poll(() => control(host, t("setup.totp"))).toBeDefined();
    await userEvent.fill(control(host, t("setup.totp")), "123 456");
    announce({ ...UNLOCKED, mode: "minimal" });
    press(host, t("action.continue"));
    await expect.poll(() => button(host, t("settings.allowAccess"))).toBeDefined();
    press(host, t("settings.allowAccess"));
    await expect.poll(() => host.textContent).toContain(t("setup.done"));
    expect(asked).toEqual(["server https://vault.test", "full"]);
    expect(payloads("auth/sign-in")).toEqual([
      { serverUrl: "https://vault.test", email: "jane@pk.test", password: "secret" },
    ]);
  });

  it("asks the browser during the click, and names the server that has to stay", async () => {
    const { host, asked, announce } = options(UNLOCKED);
    await expect.poll(() => button(host, t("settings.dropAccess"))).toBeDefined();
    await expect.poll(() => host.textContent).toContain(ACCOUNT.server);
    press(host, t("settings.dropAccess"));
    expect(asked).toEqual(["drop https://vault.test"]);
    announce({ ...UNLOCKED, mode: "minimal" });
    press(host, t("settings.allowAccess"));
    expect(asked.at(-1)).toBe("full");
  });

  it("saves a change, and takes it back if that fails", async () => {
    let answer: () => null = () => null;
    const { host, payloads } = options(UNLOCKED, { "settings/update": () => answer() });
    await expect.poll(() => control(host, t("settings.inlineMenu"))).toBeDefined();
    control(host, t("settings.inlineMenu")).click();
    await expect.poll(() => host.textContent).toContain(t("settings.saved"));
    expect(payloads("settings/update")).toEqual([{ inlineMenu: false }]);
    answer = fails("Internal");
    control(host, t("settings.copyTotp")).click();
    await expect
      .poll(() => host.querySelector(".message[role=alert]")?.textContent)
      .toBe(t("popup.failed"));
    expect(control(host, t("settings.copyTotp")).checked).toBe(true);
    expect(host.textContent).not.toContain(t("settings.saved"));
  });

  it("shows the websites only while the vault is open", async () => {
    const { host, announce, payloads } = options(LOCKED);
    await expect.poll(() => control(host, t("unlock.masterPassword"))).toBeDefined();
    expect(payloads("sites/list")).toEqual([]);
    announce(UNLOCKED);
    await expect.poll(() => host.textContent).toContain(t("settings.noSites"));
    await expectAccessible(host);
  });

  it("goes back to the start when this device is signed out", async () => {
    const { host, announce, payloads } = options(UNLOCKED);
    await expect.poll(() => host.textContent).toContain(t("devices.title"));
    await expect.poll(() => payloads("account/get")).toHaveLength(1);
    announce({ ...UNLOCKED, status: "signed-out" });
    await expect.poll(() => control(host, t("setup.server"))?.value).toBe(ACCOUNT.server);
    expect(host.textContent).not.toContain(t("devices.title"));
    // There are no settings to go back to.
    expect(button(host, t("item.back"))).toBeUndefined();
  });

  it("signs in again without asking for the server, and can go back", async () => {
    const { host } = options({ ...UNLOCKED, signInNeeded: true });
    await expect.poll(() => button(host, t("setup.signIn"))).toBeDefined();
    press(host, t("setup.signIn"));
    expect(control(host, t("setup.email")).value).toBe(ACCOUNT.email);
    press(host, t("item.back"));
    expect(control(host, t("setup.server")).value).toBe(ACCOUNT.server);
    press(host, t("item.back"));
    expect(host.querySelector("h1")?.textContent).toBe(t("popup.settings"));
  });
});
