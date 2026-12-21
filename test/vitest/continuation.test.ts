import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBackground, settle } from "./support/background.ts";

beforeEach(() => void vi.useFakeTimers({ now: 0 }));
afterEach(() => void vi.useRealTimers());

const begun = async (options: Parameters<typeof createBackground>[0] = {}) => {
  const background = createBackground(options);
  const page = await background.page({ fields: ["username"] });
  await background.choose();
  return { background, page };
};

describe("continuation", () => {
  it("fills the password and the code after one choice, each once", async () => {
    const { background, page } = await begun();
    expect(page.of("form/expect")).toHaveLength(1);
    await page.shows("currentPassword");
    expect(page.values.get("currentPassword")).toBe("value of currentPassword");
    await page.shows("totp");
    expect(page.values.get("totp")).toBe("123456");
    await page.shows("currentPassword");
    await page.shows("totp");
    expect(page.of("fill/values")).toHaveLength(3);
    expect(background.session.text()).toBe("[]");
  });

  it("does not go back to a step before the one that was filled", async () => {
    const { page } = await begun();
    await page.shows("totp");
    await page.shows("currentPassword");
    expect([...page.values.keys()]).toEqual(["username", "totp"]);
  });

  it("goes on in the next document of the same frame", async () => {
    const { background, page } = await begun();
    await page.leave();
    const next = await background.page();
    expect(next.of("form/expect")).toHaveLength(1);
    await next.shows("currentPassword");
    expect(next.values.size).toBe(1);
  });

  it("goes on after the background was suspended", async () => {
    const { background } = await begun();
    const woken = createBackground({ session: background.session });
    const page = await woken.page();
    await page.shows("currentPassword");
    expect(page.values.size).toBe(1);
  });

  it.each([
    ["another tab", { tab: 2 }],
    ["another frame", { frame: 4 }],
    ["another site", { origin: "https://evil.example" }],
    ["an unencrypted page of another host", { origin: "http://shop.example.evil.example" }],
  ])("does not reach %s", async (_, where) => {
    const { background, page } = await begun();
    await page.leave();
    const other = await background.page(where);
    await other.shows("currentPassword");
    expect(other.values.size).toBe(0);
    expect(background.revealed).toEqual(["username"]);
  });

  it("ends for good when the site leads somewhere else", async () => {
    const { background, page } = await begun();
    await page.leave();
    await (await background.page({ origin: "https://evil.example" })).leave();
    const back = await background.page();
    await back.shows("currentPassword");
    expect(back.values.size).toBe(0);
  });

  it("ends after two minutes, also if no alarm has run", async () => {
    const { background, page } = await begun();
    expect([...background.alarms.values()]).toEqual([120_000]);
    await settle(119_000);
    await page.shows("currentPassword");
    expect(page.values.has("currentPassword")).toBe(true);
    // A step does not extend the time.
    await settle(1_000);
    await page.shows("totp");
    expect(page.values.has("totp")).toBe(false);
  });

  it("is deleted by the alarm", async () => {
    const { background } = await begun();
    const [name = ""] = background.alarms.keys();
    vi.setSystemTime(120_000);
    await background.autofill.alarm(name);
    expect(background.session.text()).toBe("[]");
    expect(background.alarms.size).toBe(0);
  });

  it("tries a hidden field again without releasing anything, and gives up", async () => {
    const background = createBackground({});
    const page = await background.page({
      fields: ["username", "currentPassword"],
      hidden: ["currentPassword"],
    });
    await background.choose();
    for (let attempt = 0; attempt < 30; attempt++) {
      await page.shows("currentPassword");
      await settle(400);
    }
    expect(background.revealed).toEqual(["username"]);
    // The first look, ten more, and the choice itself.
    expect(page.of("fill/prepare").length).toBeLessThanOrEqual(12);
  });

  it.each([
    ["the vault is locked", (it: ReturnType<typeof createBackground>) => it.autofill.locked()],
    ["the tab is closed", (it: ReturnType<typeof createBackground>) => it.autofill.tabClosed(1)],
  ])("is forgotten when %s", async (_, act) => {
    const { background, page } = await begun();
    await act(background);
    expect(background.session.text()).toBe("[]");
    await page.shows("currentPassword");
    expect(page.values.size).toBe(1);
  });

  it("does not begin when the setting is off", async () => {
    const background = createBackground({});
    background.settings.continueSignIn = false;
    const page = await background.page({ fields: ["username"] });
    await background.choose();
    await page.shows("currentPassword");
    expect(page.values.size).toBe(1);
  });

  it("stores no secret", async () => {
    const { background } = await begun();
    expect(background.session.text()).not.toContain("value of");
  });
});
