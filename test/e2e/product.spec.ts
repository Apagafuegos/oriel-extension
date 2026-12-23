import type { Page } from "@playwright/test";
import { expect, PASSWORD, test } from "./support/product.ts";

// The shipped extension with its real vault. The other tests have a vault that is only a table.

const FORM = `<!doctype html><title>Sign in</title><form onsubmit="event.preventDefault()">
  <p><label>Username <input name="user" autocomplete="username"></label></p>
  <p><label>Password <input name="pass" type="password" autocomplete="current-password"></label></p>
  <button>Log in</button></form>`;
const valuesOf = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll("input")].map((it) => it.value));

// Chromium gives a command no key if it uses the suggested one itself, as it does with Ctrl+Shift+L.
test("the browser accepts the key for filling", async ({ product }) => {
  const commands = await product.page.evaluate(() => {
    const { chrome } = globalThis as unknown as {
      chrome: { commands: { getAll(): Promise<{ name: string; shortcut: string }[]> } };
    };
    return chrome.commands.getAll();
  });
  expect(commands).toContainEqual(
    expect.objectContaining({ name: "fill", shortcut: "Ctrl+Shift+F" }),
  );
});

test("product unlocks, saves a login, and fills it from the menu and the popup", async ({
  product,
  page,
  pages,
  url,
}) => {
  const { send, saveLogin, allowSites } = product;
  expect(await send("session/state", {})).toMatchObject({ status: "locked", mode: "minimal" });
  await expect(send("items/search", { query: "", offset: 0, limit: 10 })).rejects.toThrow(
    "VaultLocked",
  );
  await expect(send("session/unlock", { password: "wrong" })).rejects.toThrow(
    "AuthenticationFailed",
  );
  expect(await send("session/unlock", { password: PASSWORD })).toMatchObject({
    status: "unlocked",
  });
  const itemId = await saveLogin("Shop", "https://shop.pk.test");
  await saveLogin("Other", "https://other.example");
  await allowSites();

  pages.set("shop.pk.test/login", FORM);
  await page.goto(url("shop.pk.test", "/login"));
  await page.bringToFront();
  const tabId = await product.page.evaluate(async () => {
    const { chrome } = globalThis as unknown as {
      chrome: { tabs: { query(filter: object): Promise<{ id: number; url?: string }[]> } };
    };
    const tabs = await chrome.tabs.query({});
    return tabs.find(({ url: address }) => address?.includes("shop.pk.test"))?.id ?? -1;
  });
  expect(await send("items/suggest", { tabId })).toMatchObject([{ itemId, name: "Shop" }]);

  await page.getByLabel("Username").click();
  await expect.poll(() => page.frames().some((it) => it.url().includes("menu.html"))).toBe(true);
  // Opening the menu takes a moment, and so does arming it.
  await expect
    .poll(async () => {
      await page.waitForTimeout(500);
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      return valuesOf(page);
    })
    .toEqual(["jane", "canary-password"]);

  await page.reload();
  expect(await valuesOf(page)).toEqual(["", ""]);
  expect(await send("fill/request", { tabId, itemId })).toMatchObject({
    ...{ status: "done", filled: ["username", "currentPassword"] },
  });
  expect(await valuesOf(page)).toEqual(["jane", "canary-password"]);

  await send("session/lock", {});
  await expect(send("items/get", { itemId })).rejects.toThrow("VaultLocked");
});
