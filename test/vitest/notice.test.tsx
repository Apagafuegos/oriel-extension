import axe from "axe-core";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { afterEach, describe, expect, it } from "vitest";
import { App, type AppProps } from "@/entrypoints/notice/App.tsx";
import "@/entrypoints/notice/style.css";
import type { NoticeEdit, NoticeView } from "@/src/protocol/messages.ts";

type SaveView = Extract<NoticeView, { type: "save" }>;
const SAVE: SaveView = {
  ...{ type: "save", mode: "save", locked: false, uncertain: false },
  ...{ name: "shop.example", username: "jane", uri: "https://shop.example" },
  folders: [{ id: "work", name: "Work" }],
};
const PARTIAL: NoticeView = {
  ...{ type: "result", isCodeCopied: false, copyable: ["currentPassword"] },
  outcome: {
    ...{ status: "done", filled: ["username"], failed: [] },
    skipped: [
      { kind: "currentPassword", reason: "ReadOnly" },
      { kind: "totp", reason: "NotVerified" },
    ],
  },
};

let dispose: (() => void) | undefined;
function mount(view: NoticeView | (() => NoticeView), props: Partial<AppProps> = {}): HTMLElement {
  dispose?.();
  const host = document.createElement("div");
  host.style.cssText = "width: 360px; height: 340px";
  document.body.append(host);
  const shown = typeof view === "function" ? view : () => view;
  const all = { hasFailed: false, isBusy: false, onDismiss() {}, onEdit() {}, ...props };
  dispose = render(() => <App {...all} view={shown()} />, host);
  return host;
}
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
});

const options = (host: HTMLElement) =>
  [...host.querySelectorAll("[data-option]")].map((it) => it.getAttribute("data-option"));
const button = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll("button")].find((it) => it.textContent === name);
function type(host: HTMLElement, label: string, value: string): void {
  const id = [...host.querySelectorAll("label")].find((it) => it.textContent === label)?.htmlFor;
  const field = host.querySelector<HTMLInputElement | HTMLSelectElement>(
    `#${CSS.escape(id ?? "")}`,
  );
  if (field === null) throw new Error(`No field "${label}"`);
  field.value = value;
  field.dispatchEvent(
    new Event(field.localName === "select" ? "change" : "input", { bubbles: true }),
  );
}

describe("notice", () => {
  it.each<[string, Partial<SaveView>, string, string, string[]]>([
    ["a new login", {}, "Save this login?", "Save", ["save", "never"]],
    [
      "a changed one",
      { mode: "update", name: "Shop" },
      "Update the password of Shop?",
      "Update",
      ["update"],
    ],
    [
      "a locked vault",
      { locked: true, folders: [] },
      "Save this login?",
      "Unlock and save",
      ["save", "never"],
    ],
    ["an unclear result", { uncertain: true }, "Did this work?", "Save", ["save", "never"]],
  ])("asks about %s", (_, part, title, action, expected) => {
    const host = mount({ ...SAVE, ...part });
    expect(host.querySelector(".title")?.textContent).toContain(title);
    expect(button(host, action)?.classList).toContain("primary");
    expect(options(host)).toEqual(expected);
  });

  it("reports every change, and takes all of them back", () => {
    const edits: (NoticeEdit | null)[] = [];
    const host = mount(SAVE, { onEdit: (it) => edits.push(it) });
    button(host, "Edit")?.click();
    type(host, "Username", "joe");
    type(host, "Folder", "work");
    expect(edits.at(-1)).toEqual({
      ...{ name: "shop.example", username: "joe", uri: "https://shop.example", folderId: "work" },
    });
    type(host, "Folder", "");
    expect(edits.at(-1)).not.toHaveProperty("folderId");
    button(host, "Undo changes")?.click();
    expect(edits.at(-1)).toBeNull();
    expect(host.textContent).toContain("jane");
    expect(host.textContent).not.toContain("joe");
  });

  it("names the agent, and lets the user stop it but not hide it", () => {
    const host = mount({ type: "agent", agent: "coder" });
    expect(host.textContent).toContain("Filled by agent via Oriel");
    expect(host.textContent).toContain("coder");
    expect(options(host)).toEqual(["stop-agent"]);
    expect(host.querySelector('[aria-label="Close"]')).toBeNull();
  });

  it("does nothing for good by itself, because only the gate may let that through", () => {
    let calls = 0;
    const count = () => void calls++;
    const host = mount(SAVE, { onDismiss: count, onEdit: count });
    for (const it of host.querySelectorAll<HTMLElement>("[data-option]")) it.click();
    expect(calls).toBe(0);
    host.querySelector<HTMLElement>('[aria-label="Close"]')?.click();
    expect(calls).toBe(1);
  });

  it("cannot be pressed twice, and says when something went wrong", () => {
    const enabled = (props: Partial<AppProps>) =>
      mount(SAVE, props).querySelectorAll("[data-option]:enabled").length;
    expect(enabled({ isBusy: true })).toBe(0);
    expect(enabled({ isBusy: false })).toBe(2);
    const host = mount(SAVE, { hasFailed: true });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("did not work");
  });

  it("tells what is missing, and offers to copy only what may be copied", () => {
    const host = mount(PARTIAL);
    expect(host.textContent).toContain("Filled in part");
    expect(host.textContent).toContain("Went in: username.");
    expect(host.textContent).toContain("the field is read-only");
    expect(host.textContent).toContain("you did not confirm it");
    expect(options(host)).toEqual(["copy currentPassword"]);
  });

  it("follows a changed view, and shows markup as text", () => {
    const [view, setView] = createSignal<NoticeView>({ ...SAVE, name: "<img src=x>" });
    const host = mount(view);
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain("<img src=x>");
    setView({ type: "saved", mode: "update", name: "Shop" });
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Updated");
    expect(options(host)).toEqual([]);
  });

  it("fits into its frame and has no accessibility problems", async () => {
    const views: NoticeView[] = [
      ...[SAVE, { ...SAVE, locked: true }, PARTIAL],
      { type: "continued", name: "Shop", username: "jane" },
      { type: "message", text: "not-located" },
    ];
    for (const view of views) {
      const host = mount(view);
      if (view === SAVE) button(host, "Edit")?.click();
      const { violations } = await axe.run(host, {
        // Landmarks and headings belong to whole pages.
        rules: { region: { enabled: false }, "page-has-heading-one": { enabled: false } },
      });
      expect(violations.map(({ id }) => id)).toEqual([]);
      expect(host.scrollWidth).toBeLessThanOrEqual(360);
    }
  });
});
