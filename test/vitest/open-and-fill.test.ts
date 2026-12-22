import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBackground, settle } from "./support/background.ts";

beforeEach(() => void vi.useFakeTimers({ now: 0 }));
afterEach(() => void vi.useRealTimers());

const REQUEST = { itemId: "a", uri: "https://shop.example/login", expiresAt: 60_000 };
const LOGIN = ["username", "currentPassword"] as const;
const PASSWORD = "value of currentPassword";

async function chosen(
  options: Parameters<typeof createBackground>[0] = {},
  request: Partial<typeof REQUEST> = {},
) {
  const openTab = vi.fn(async (_url: string): Promise<number | undefined> => 1);
  const background = createBackground({ openTab, ...options });
  void background.autofill.openAndFill({ ...REQUEST, ...request });
  await settle();
  return { background, openTab };
}

describe("open-and-fill", () => {
  it("fills the login once in the tab that it opened", async () => {
    const { background, openTab } = await chosen();
    expect(openTab).toHaveBeenCalledExactlyOnceWith(REQUEST.uri);
    const page = await background.page();
    expect(page.of("form/expect").length).toBeGreaterThan(0);
    await page.shows(...LOGIN);
    expect(page.values.get("currentPassword")).toBe(PASSWORD);
    expect(page.of("fill/values")).toHaveLength(1);
    expect(page.of("fill/values")[0].submit).toBe(false);
    await page.shows(...LOGIN);
    await page.leave();
    const next = await background.page();
    await next.shows(...LOGIN);
    expect(next.values.size).toBe(0);
  });

  it("fills only once when two frames show a form at the same time", async () => {
    const { background } = await chosen();
    const page = await background.page();
    const frame = await background.page({ frame: 4 });
    await Promise.all([page.shows(...LOGIN), frame.shows(...LOGIN)]);
    expect(background.revealed).toEqual([...LOGIN]);
  });

  it("goes on with the password after the first step", async () => {
    const { background } = await chosen();
    const page = await background.page();
    await page.shows("username");
    await page.shows("currentPassword");
    expect([...page.values.keys()]).toEqual([...LOGIN]);
  });

  it("ends for good on another site, and says why", async () => {
    const { background } = await chosen();
    const other = await background.page({ origin: "https://evil.example" });
    expect((await background.notice(other))?.view).toMatchObject({
      ...{ type: "result", outcome: { status: "cancelled", code: "OriginMismatch" } },
    });
    await other.shows(...LOGIN);
    await other.leave();
    const back = await background.page();
    await back.shows(...LOGIN);
    expect(background.revealed).toEqual([]);
  });

  it("gives nothing to a frame of the right site inside another one", async () => {
    const { background } = await chosen();
    const frame = await background.page({ frame: 4, topOrigin: "https://evil.example" });
    await frame.shows(...LOGIN);
    expect(background.revealed).toEqual([]);
  });

  it("does not reach another tab", async () => {
    const { background } = await chosen();
    const other = await background.page({ tab: 2 });
    await other.shows(...LOGIN);
    expect(background.revealed).toEqual([]);
  });

  it.each([
    ["a minute", 3_600_000, 60_000],
    ["the time of the desktop app", 20_000, 20_000],
  ])("ends after %s", async (_, expiresAt, end) => {
    const { background } = await chosen({}, { expiresAt });
    const page = await background.page();
    await settle(end);
    await page.shows(...LOGIN);
    expect(background.revealed).toEqual([]);
  });

  it.each([
    ["is too old", { expiresAt: 0 }],
    ["names a script", { uri: "javascript:alert(1)" }],
    ["names a file", { uri: "file:///etc/passwd" }],
    ["names nothing", { uri: "" }],
  ])("opens nothing if the request %s", async (_, request) => {
    const { openTab, background } = await chosen({}, request);
    expect(openTab).not.toHaveBeenCalled();
    expect(background.session.text()).toBe("[]");
  });

  it("adds the scheme to an address without one", async () => {
    const { openTab } = await chosen({}, { uri: "shop.example" });
    expect(openTab).toHaveBeenCalledWith("https://shop.example/");
  });

  it("tries again while a field is covered, and then says so", async () => {
    const { background } = await chosen();
    const page = await background.page({ fields: LOGIN, hidden: LOGIN });
    await settle(400);
    for (let round = 0; round < 10; round += 1) {
      await page.send("form/shown", { kinds: LOGIN });
      expect(page.of("notice/open")).toHaveLength(0);
      const asked = page.of("form/expect").length;
      await settle(400);
      expect(page.of("form/expect")).toHaveLength(asked + 1);
    }
    await page.send("form/shown", { kinds: LOGIN });
    expect(page.of("notice/open")).toHaveLength(1);
    expect(background.session.text()).not.toContain("open-and-fill");
  });

  it("waits for the user to go to the page with the form", async () => {
    const { background } = await chosen();
    const home = await background.page();
    // A form for something else, such as a newsletter.
    await home.send("form/shown", { kinds: ["email"] });
    expect(home.of("notice/open")).toHaveLength(0);
    await home.leave();
    const page = await background.page();
    await page.shows(...LOGIN);
    expect(page.values.get("currentPassword")).toBe(PASSWORD);
  });

  it("asks for the master password once if the item wants it", async () => {
    const verify = vi.fn(async () => false);
    const { background } = await chosen({ verify, guarded: ["currentPassword"] });
    const page = await background.page();
    await page.shows("currentPassword");
    await page.shows("currentPassword");
    expect(verify).toHaveBeenCalledExactlyOnceWith("a", true);
    expect(background.revealed).toEqual([]);
  });

  it("lets the user unlock first", async () => {
    const background = createBackground({});
    background.state.isLocked = true;
    void background.autofill.openAndFill(REQUEST);
    await settle();
    expect(background.state.isLocked).toBe(false);
    const page = await background.page();
    await page.shows(...LOGIN);
    expect(page.values.get("currentPassword")).toBe(PASSWORD);
  });

  it("forgets the choice if the user does not unlock, or locks", async () => {
    const background = createBackground({});
    background.state.isLocked = true;
    background.state.unlocks = false;
    void background.autofill.openAndFill(REQUEST);
    await settle();
    expect(background.session.text()).toBe("[]");

    const { background: open } = await chosen();
    expect(open.session.text()).toContain("open-and-fill");
    await open.autofill.locked();
    expect(open.session.text()).toBe("[]");
  });

  it("goes on after the background was suspended", async () => {
    const { background } = await chosen();
    const woken = createBackground({ session: background.session });
    const page = await woken.page();
    await page.shows(...LOGIN);
    expect(page.values.get("currentPassword")).toBe(PASSWORD);
  });

  it("leaves the tab alone once the user has filled something there", async () => {
    const { background } = await chosen();
    const page = await background.page({ fields: ["username"] });
    await background.choose();
    expect(background.session.text()).not.toContain("open-and-fill");
    expect(page.of("fill/values")).toHaveLength(1);
  });
});
