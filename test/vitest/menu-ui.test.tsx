import axe from "axe-core";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "@/entrypoints/menu/App.tsx";
import "@/entrypoints/menu/style.css";
import type { MenuOption, MenuView } from "@/src/protocol/messages.ts";

const ITEMS: readonly MenuOption[] = [
  { optionId: "a", kind: "login", title: "alice", subtitle: "login", savedHost: "example.com" },
  { optionId: "b", kind: "passkey", title: "bob", subtitle: "Passkey" },
  { optionId: "c", kind: "totp", title: "GitHub", subtitle: "123 456" },
];

const READY: MenuView = { state: "ready", options: ITEMS, accessible: false };
const LOCKED: MenuView = { state: "locked", options: [], accessible: false };
const EMPTY: MenuView = { state: "empty", options: [], accessible: false };
const NOMATCH: MenuView = { state: "ready", options: [], accessible: false };
const ONE: MenuView = { ...READY, options: ITEMS.slice(0, 1) };
const MARKUP: MenuView = {
  ...READY,
  options: [{ optionId: "x", kind: "login", title: "<img src=x onerror=alert(1)>", subtitle: "m" }],
};

let dispose: (() => void) | undefined;

/** Mounts into the 320x240 frame that the overlay hands to this document. */
function mount(
  view: MenuView | (() => MenuView),
  activeId: () => string | null = () => null,
  canFill = true,
  hidden = 0,
): HTMLElement {
  dispose?.();
  const host = document.createElement("div");
  host.style.cssText = "position: relative; width: 320px; height: 240px";
  document.body.append(host);
  const shown = typeof view === "function" ? view : () => view;
  dispose = render(
    () => <App {...{ hidden, canFill }} view={shown()} activeId={activeId()} listboxId="options" />,
    host,
  );
  return host;
}

const list = (host: HTMLElement) => host.querySelector<HTMLElement>('[role="listbox"]');
const rows = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('[role="option"]')];
const status = (host: HTMLElement) => host.querySelector('[role="status"]')?.textContent;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
});

describe("inline menu", () => {
  it("renders a labelled listbox with positioned options", () => {
    const host = mount(READY);
    expect(list(host)?.getAttribute("aria-label")).toBe("Oriel suggestions");
    expect(list(host)?.getAttribute("tabindex")).toBe("-1");
    expect(rows(host).map((it) => it.id)).toEqual(["option-a", "option-b", "option-c"]);
    expect(rows(host).map((it) => it.getAttribute("aria-posinset"))).toEqual(["1", "2", "3"]);
    expect(rows(host).map((it) => it.getAttribute("aria-setsize"))).toEqual(["3", "3", "3"]);
    expect(rows(host)[0]?.textContent).toContain("alice");
    expect(rows(host)[0]?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("offers to show what is left out, also if that is everything", () => {
    const host = mount(READY, () => "show-all", true, 2);
    expect(rows(host).at(-1)?.textContent).toBe("Show all (2 more)");
    expect(rows(host).map((it) => it.getAttribute("aria-setsize"))).toEqual(["4", "4", "4", "4"]);
    expect(list(host)?.getAttribute("aria-activedescendant")).toBe(rows(host).at(-1)?.id);
    expect(rows(mount(NOMATCH, () => null, true, 1))).toHaveLength(1);
  });

  it("follows the active option", () => {
    const [active, setActive] = createSignal<string | null>(null);
    const host = mount(READY, active);
    expect(list(host)?.getAttribute("aria-activedescendant")).toBeNull();
    expect(rows(host).map((it) => it.getAttribute("aria-selected"))).toEqual([
      "false",
      "false",
      "false",
    ]);
    setActive("b");
    expect(list(host)?.getAttribute("aria-activedescendant")).toBe("option-b");
    expect(rows(host).map((it) => it.getAttribute("aria-selected"))).toEqual([
      "false",
      "true",
      "false",
    ]);
  });

  it("follows a changed view", () => {
    const [view, setView] = createSignal<MenuView>(LOCKED);
    const host = mount(view);
    expect(status(host)).toBe("Oriel is locked");
    setView(READY);
    expect(rows(host)).toHaveLength(3);
    expect(status(host)).toBe("3 suggestions available");
    setView(NOMATCH);
    expect(host.textContent).toContain("Nothing matches what you typed");
    setView(EMPTY);
    expect(status(host)).toBe("No saved items for this site");
  });

  it("shows savedHost only when it is set", () => {
    const host = mount(READY);
    expect(rows(host)[0]?.textContent).toContain("Saved for example.com");
    expect(rows(host)[1]?.textContent).not.toContain("Saved for");
  });

  it("renders markup in a title as text", () => {
    const host = mount(MARKUP);
    expect(host.querySelector("img")).toBeNull();
    expect(rows(host)[0]?.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("shows every state with its status text", () => {
    const locked = mount(LOCKED);
    expect(locked.textContent).toContain("Oriel is locked");
    expect(locked.textContent).toContain("Open the extension from the toolbar to unlock.");
    expect(status(locked)).toBe("Oriel is locked");
    expect(status(mount(EMPTY))).toBe("No saved items for this site");
    const none = mount(NOMATCH);
    expect(none.textContent).toContain("Nothing matches what you typed");
    expect(status(none)).toBe("Nothing matches what you typed");
    expect(status(mount(ONE))).toBe("1 suggestion available");
    expect(status(mount(READY))).toBe("3 suggestions available");
    expect(mount(READY).querySelector('[role="listbox"] [role="status"]')).toBeNull();
  });

  it("points to the popup when the frame cannot prove it is visible", () => {
    expect(mount(READY).querySelector("footer")?.textContent).toBe("Oriel");
    const popup = mount(READY, () => null, false);
    expect(popup.querySelector("footer")?.textContent).toBe(
      "Your choice opens in the toolbar popup",
    );
  });

  it("keeps options out of the tab order and free of handlers", () => {
    for (const row of rows(mount(READY))) {
      expect(row.tabIndex).toBe(-1);
      expect(row.onclick).toBeNull();
      expect([...row.attributes].filter((it) => it.name.startsWith("on"))).toEqual([]);
    }
  });

  it("is 44px per option and does not overflow a 160px frame", () => {
    const host = mount(READY);
    for (const row of rows(host))
      expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(host.querySelector("main")?.getBoundingClientRect().height).toBe(240);
    host.style.width = "160px";
    host.style.height = "64px";
    expect(host.scrollWidth).toBeLessThanOrEqual(160);
    for (const row of rows(host))
      expect(row.getBoundingClientRect().width).toBeLessThanOrEqual(160);
  });

  it("cuts a long title instead of widening the row", () => {
    const long = { optionId: "a", kind: "login", title: "x".repeat(200), subtitle: "y" } as const;
    const host = mount({ ...READY, options: [long] });
    const title = host.querySelector<HTMLElement>(".title");
    expect(title?.scrollWidth).toBeGreaterThan(title?.clientWidth ?? 0);
    expect(host.querySelector(".body")?.scrollWidth).toBeLessThanOrEqual(320);
    expect(rows(host)[0]?.getBoundingClientRect().height).toBeLessThan(60);
  });

  it("has no axe violations in any state", async () => {
    for (const view of [READY, LOCKED, EMPTY]) {
      const { violations } = await axe.run(mount(view));
      expect(violations.map((it) => it.id)).toEqual([]);
    }
  });
});
