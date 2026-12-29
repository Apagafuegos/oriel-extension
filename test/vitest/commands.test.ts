import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONTEXT_MENU,
  chooseBest,
  isPartial,
  partLabel,
  readMenuCommand,
} from "../../src/engine/commands.ts";
import { FIELD_KINDS } from "../../src/protocol/kinds.ts";
import { createBackground } from "./support/background.ts";

describe("chooseBest", () => {
  const match = (itemId: string, exactHost: boolean) => ({ itemId, exactHost });
  it.each([
    ["nothing", [], { choice: "nothing" }],
    ["the only one", [match("a", false)], { choice: "fill", itemId: "a" }],
    [
      "the only one of this host",
      [match("a", false), match("b", true), match("c", false)],
      { choice: "fill", itemId: "b" },
    ],
    ["two of this host", [match("a", true), match("b", true)], { choice: "ask" }],
    ["two of the same site", [match("a", false), match("b", false)], { choice: "ask" }],
  ])("%s", (_, matches, expected) => expect(chooseBest(matches)).toEqual(expected));
});

describe("context menu", () => {
  it("gives every entry a meaning, except the one that only opens others", () => {
    const silent = CONTEXT_MENU.filter(({ id }) => readMenuCommand(id) === null);
    expect(silent.map(({ id }) => id)).toEqual(["field"]);
    expect(new Set(CONTEXT_MENU.map(({ id }) => id)).size).toBe(CONTEXT_MENU.length);
  });
  it("tells an empty field from a forgotten correction", () => {
    expect(readMenuCommand("field:none")).toEqual({ command: "correct", kind: null });
    expect(readMenuCommand("field:reset")).toEqual({ command: "correct" });
    expect(readMenuCommand("field:totp")).toEqual({ command: "correct", kind: "totp" });
  });
  it.each(["", "field:cardCvv", "field:constructor", "unknown", 3])("ignores %j", (id) =>
    expect(readMenuCommand(id)).toBeNull(),
  );
});

it("has a name for every part", () => {
  for (const kind of FIELD_KINDS) expect(partLabel(kind)).toMatch(/^[a-z]/i);
  expect(partLabel("custom:customer number")).toBe("“customer number”");
  expect(isPartial({ skipped: [], failed: [] })).toBe(false);
  expect(isPartial({ skipped: [{}], failed: [] })).toBe(true);
});

describe("commands", () => {
  let opened: number[];
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
    opened = [];
  });
  afterEach(() => void vi.useRealTimers());

  const openChooser = (tabId: number) => void opened.push(tabId);

  it("let the user choose if the tags of this browser leave out the only login", async () => {
    const background = createBackground({ openChooser, isHidden: true });
    const page = await background.page({ fields: ["username"] });
    await background.autofill.fillBest(1);
    expect(opened).toEqual([1]);
    expect(page.values.size).toBe(0);
  });

  it("fill the frame that the user is in, or else the page", async () => {
    const background = createBackground({ openChooser });
    const page = await background.page({ fields: ["username"] });
    const frame = await background.page({
      ...{ frame: 5, origin: "https://id.shop.example", topOrigin: "https://shop.example" },
      fields: ["username"],
    });
    await background.autofill.fillBest(1);
    expect(page.values.size).toBe(1);
    expect(frame.values.size).toBe(0);
    expect(opened).toEqual([]);
  });

  it("open the popup while the vault is locked, and decrypt nothing", async () => {
    const background = createBackground({ openChooser });
    background.state.isLocked = true;
    await background.page({ fields: ["username"] });
    await background.autofill.fillBest(1);
    expect(opened).toEqual([1]);
    expect(background.revealed).toEqual([]);
  });

  it("offer to copy what is missing, and copy only that", async () => {
    const copied: string[] = [];
    const background = createBackground({ copy: async (text) => void copied.push(text) });
    background.settings.continueSignIn = false;
    const page = await background.page({
      ...{ fields: ["username", "currentPassword"], hidden: ["currentPassword"] },
    });
    await background.choose();
    const notice = await background.notice(page);
    expect(notice?.view).toMatchObject({
      ...{ type: "result", copyable: ["currentPassword"] },
      outcome: {
        filled: ["username"],
        skipped: [{ kind: "currentPassword", reason: "NotVisible" }],
      },
    });
    expect(background.revealed).toEqual(["username"]);
    await notice?.send("notice/respond", { action: "copy", kind: "username" });
    expect(copied).toEqual([]);
  });

  it("copy a missing part when the user asks for it", async () => {
    const copied: string[] = [];
    const background = createBackground({ copy: async (text) => void copied.push(text) });
    const page = await background.page({
      ...{ fields: ["username", "currentPassword"], hidden: ["currentPassword"] },
    });
    await background.choose();
    const notice = await background.notice(page);
    await notice?.send("notice/respond", { action: "copy", kind: "currentPassword" });
    expect(copied).toEqual(["value of currentPassword"]);
    expect(JSON.stringify([page.received, notice?.received])).not.toContain("value of currentP");
  });
});
