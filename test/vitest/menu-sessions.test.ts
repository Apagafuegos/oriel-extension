import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MenuView } from "../../src/protocol/messages.ts";
import { type ClientPort, createRouter } from "../../src/protocol/router.ts";
import type { BrowserSender, ContentSender } from "../../src/protocol/sender.ts";
import { createMenus } from "../../src/vault/menu.ts";

const BASE = "chrome-extension://abc/";
const VIEW: MenuView = {
  ...{ state: "ready", accessible: false },
  options: [{ optionId: "a", kind: "login", title: "Shop", subtitle: "jane" }],
};

let chosen: string[];
let tampered: number;
let menus: ReturnType<typeof createMenus>;
let router: ReturnType<typeof createRouter>;

beforeEach(() => {
  vi.useFakeTimers();
  chosen = [];
  tampered = 0;
  menus = createMenus({ onTampered: () => tampered++ });
  router = createRouter({
    extension: { id: "abc", baseUrl: BASE },
    handlers: menus.handlers,
    onRejected: () => {},
  });
});
afterEach(() => {
  vi.useRealTimers();
});

/** A port as the background sees it, connected through the real router. */
function connect(sender: BrowserSender) {
  const received: { type?: string; ok?: boolean; payload?: unknown }[] = [];
  const listeners: ((message: unknown) => void)[] = [];
  const onGone: (() => void)[] = [];
  const port: ClientPort = {
    sender: { id: "abc", ...sender },
    postMessage: (message) => received.push(message as (typeof received)[number]),
    disconnect: () => {},
    onMessage: { addListener: (listener) => listeners.push(listener) },
    onDisconnect: { addListener: (listener) => onGone.push(listener) },
  };
  router.onConnect(port);
  return {
    ...{ port, received },
    types: () => received.map(({ type }) => type).filter((it) => it !== undefined),
    leave: () => {
      for (const run of onGone) run();
    },
    async send(type: string, payload: object) {
      for (const run of listeners) run({ v: 1, id: "x", type, payload });
      await vi.advanceTimersByTimeAsync(0);
      return received.at(-1);
    },
  };
}
const page = (tab = 1) =>
  connect({
    url: "https://shop.pk.test/",
    origin: "https://shop.pk.test",
    tab: { id: tab },
    frameId: 0,
  });
const frame = (tab = 1) => connect({ url: `${BASE}menu.html`, tab: { id: tab }, frameId: 3 });
const contentSender = (origin: string | null): ContentSender => ({
  ...{ class: "content", tabId: 1, frameId: 0, documentId: undefined, origin },
  ...{ originReported: true, topOrigin: origin },
});

function open(at: ReturnType<typeof page>, origin: string | null = "https://shop.pk.test"): string {
  menus.open({
    document: { sender: contentSender(origin), port: at.port },
    ...{ fieldRef: "f1", view: VIEW },
    onChosen: (optionId) => chosen.push(optionId),
    onHandoff: (optionId) => chosen.push(`popup ${optionId}`),
  });
  const event = at.received.findLast(({ type }) => type === "menu/open");
  return (event?.payload as { token: string } | undefined)?.token ?? "";
}

describe("menu sessions", () => {
  it("give the options to the frame that has the token, and take one choice", async () => {
    const [document, menu] = [page(), frame()];
    const token = open(document);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    // The page side learns nothing about the content.
    expect(JSON.stringify(document.received)).not.toMatch(/jane|Shop|options/);
    expect(await menu.send("menu/claim", { token })).toMatchObject({ ok: true, payload: VIEW });
    expect(await menu.send("menu/activate", { optionId: "a", via: "pointer" })).toMatchObject({
      ok: true,
    });
    expect(document.types()).toEqual(["menu/open", "menu/close"]);
    expect(await menu.send("menu/activate", { optionId: "a", via: "pointer" })).toMatchObject({
      ...{ ok: false, code: "Unauthorized" },
    });
    expect(chosen).toEqual(["a"]);
  });

  it("refuse a frame without a valid token", async () => {
    const menu = frame();
    open(page());
    for (const token of ["0", "0".repeat(64)]) {
      expect(await menu.send("menu/claim", { token })).toMatchObject({ code: "Unauthorized" });
    }
    await menu.send("menu/activate", { optionId: "a", via: "pointer" });
    await menu.send("menu/handoff", { optionId: "a" });
    expect(chosen).toEqual([]);
  });

  it("end when a token is presented again, for both frames", async () => {
    const [document, menu, thief] = [page(), frame(), frame()];
    const token = open(document);
    await menu.send("menu/claim", { token });
    expect(await thief.send("menu/claim", { token })).toMatchObject({ code: "Unauthorized" });
    await menu.send("menu/activate", { optionId: "a", via: "pointer" });
    expect(document.types()).toContain("menu/close");
    expect(chosen).toEqual([]);
  });

  it("refuse a token in another tab, and after five seconds", async () => {
    const document = page();
    expect(await frame(2).send("menu/claim", { token: open(document) })).toMatchObject({
      code: "Unauthorized",
    });
    const token = open(document);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await frame().send("menu/claim", { token })).toMatchObject({ code: "Unauthorized" });
    expect(document.types().at(-1)).toBe("menu/close");
  });

  it("end with the document, with the frame, and with the next menu", async () => {
    const [document, menu] = [page(), frame()];
    await menu.send("menu/claim", { token: open(document) });
    open(document);
    await menu.send("menu/activate", { optionId: "a", via: "pointer" });

    const second = frame();
    await second.send("menu/claim", { token: open(document) });
    second.leave();
    expect(document.types().at(-1)).toBe("menu/close");

    const third = frame();
    await third.send("menu/claim", { token: open(document) });
    document.leave();
    await third.send("menu/activate", { optionId: "a", via: "keyboard" });
    expect(chosen).toEqual([]);
  });

  it("refuse an option that was not offered", async () => {
    const menu = frame();
    await menu.send("menu/claim", { token: open(page()) });
    expect(await menu.send("menu/activate", { optionId: "b", via: "pointer" })).toMatchObject({
      code: "NotFound",
    });
    expect(chosen).toEqual([]);
  });

  it("hand a choice without proof to the popup and fill nothing", async () => {
    const menu = frame();
    await menu.send("menu/claim", { token: open(page()) });
    await menu.send("menu/handoff", { optionId: "a" });
    expect(chosen).toEqual(["popup a"]);
  });

  it("pass keys and text on only for the menu of the same document", async () => {
    const [document, other, menu] = [page(), page(), frame()];
    const token = open(document);
    await menu.send("menu/claim", { token });
    await other.send("menu/key", { token, key: "Enter" });
    await document.send("menu/key", { token, key: "ArrowDown" });
    await document.send("menu/filter", { token, text: "ja" });
    expect(menu.types()).toEqual(["menu/key", "menu/filter"]);
  });

  it("are not offered to opaque origins, nor to a document that tampered", async () => {
    const document = page();
    expect(open(document, null)).toBe("");
    const token = open(document);
    const menu = frame();
    await menu.send("menu/claim", { token });
    // The frame usually disappears before the reason arrives.
    menu.leave();
    await document.send("menu/closed", { token, reason: "tampered" });
    expect(tampered).toBe(1);
    document.received.length = 0;
    expect(open(document)).toBe("");
  });
});
