import type { BrowserContext, Page } from "@playwright/test";
import { expect, PASSWORD, type Product, test } from "./support/product.ts";
import { unlessStuck } from "./support/test.ts";

// Items that ask for the master password again, in the extension as it is shipped.

const FORM = `<!doctype html><title>Sign in</title><form>
  <input name="user" autocomplete="username">
  <input name="pass" type="password" autocomplete="current-password"></form>`;

/** Fills from a popup that belongs to the page, and returns the window that asks. */
async function fillAndWait(product: Product, context: BrowserContext, page: Page) {
  const { page: control, baseUrl } = product;
  const tabId = await control.evaluate(async () => {
    const { chrome } = globalThis as unknown as {
      chrome: { tabs: { query(filter: object): Promise<{ id: number; url?: string }[]> } };
    };
    return (await chrome.tabs.query({})).find(({ url }) => url?.includes("pk.test"))?.id ?? -1;
  });
  const popup = await context.newPage();
  await popup.goto(`${baseUrl}popup.html?tab=${tabId}`);
  await expect(popup.getByRole("option")).toHaveCount(1);
  await page.bringToFront();
  const opened = context.waitForEvent("page");
  await popup.getByRole("option").dispatchEvent("click");
  const window = await opened;
  await window.getByLabel("Master password").waitFor();
  return window;
}

test.describe("reprompt", () => {
  test.beforeEach(async ({ product, page, pages, url }) => {
    await product.send("session/unlock", { password: PASSWORD });
    await product.allowSites();
    await product.saveLogin("Bank", "https://bank.pk.test", {}, { reprompt: true });
    pages.set("bank.pk.test/", FORM);
    await page.goto(url("bank.pk.test", "/"));
  });

  test("fills the password after the right one was typed in the window", async ({
    product,
    context,
    page,
  }) => {
    const window = await fillAndWait(product, context, page);
    await expect(window.locator("main")).toContainText("Bank");
    await window.getByLabel("Master password").fill("wrong");
    await window.keyboard.press("Enter");
    await expect(window.getByRole("alert")).toHaveText("Wrong master password. Try again.");
    await expect(page.locator("[name=pass]")).toHaveValue("");
    await window.getByLabel("Master password").fill(PASSWORD);
    await unlessStuck(window.keyboard.press("Enter"));
    await expect(page.locator("[name=pass]")).toHaveValue("canary-password");
    await expect.poll(() => window.isClosed()).toBe(true);
  });

  test("fills only the user name when the window is closed or the vault is locked", async ({
    product,
    context,
    page,
  }) => {
    const window = await fillAndWait(product, context, page);
    await window.close();
    await expect(page.locator("[name=user]")).toHaveValue("jane");
    await expect(page.locator("[name=pass]")).toHaveValue("");

    const again = await fillAndWait(product, context, page);
    await product.send("session/lock", {});
    await expect.poll(() => again.isClosed()).toBe(true);
    await expect(page.locator("[name=pass]")).toHaveValue("");
  });

  test("shows the password in the popup after it was confirmed", async ({ product, context }) => {
    const popup = await context.newPage();
    await popup.goto(`${product.baseUrl}popup.html`);
    await popup.getByRole("button", { name: "Search the vault" }).click();
    await popup.getByRole("option").click();
    await expect(popup.getByText("asks for your master password")).toBeVisible();
    await expect(popup.getByRole("button", { name: "Show: Password" })).toHaveCount(0);
    await popup.getByLabel("Master password").fill(PASSWORD);
    await popup.keyboard.press("Enter");
    await popup.getByRole("button", { name: "Show: Password" }).click();
    await expect(popup.getByText("canary-password")).toBeVisible();
  });
});
