import type { Page } from "@playwright/test";
import { expect, PASSWORD, type Product, test } from "./support/product.ts";

const FORM = `<!doctype html><title>Sign in</title><form>
  <input name="user" autocomplete="username">
  <input name="pass" type="password" autocomplete="current-password"></form>`;

/** The popup for a tab. The toolbar's own popup shows the same page, but no driver can reach it. */
async function openPopup({ page, baseUrl }: Product, address: string): Promise<Page> {
  const tabId = await page.evaluate(async (part) => {
    const { chrome } = globalThis as unknown as {
      chrome: { tabs: { query(filter: object): Promise<{ id: number; url?: string }[]> } };
    };
    return (await chrome.tabs.query({})).find(({ url }) => url?.includes(part))?.id ?? -1;
  }, address);
  const popup = await page.context().newPage();
  await popup.setViewportSize({ width: 360, height: 480 });
  const problems: string[] = [];
  popup.on("console", (it) => {
    if (it.type() === "error") problems.push(it.text());
  });
  await popup.goto(`${baseUrl}popup.html?tab=${tabId}`);
  await expect(popup.locator("header")).toBeVisible();
  expect(problems).toEqual([]);
  return popup;
}

test.describe("popup-list", () => {
  test("unlocks, and fills the only match with Enter", async ({ product, page, pages, url }) => {
    await product.allowSites();
    pages.set("shop.pk.test/login", FORM);
    await page.goto(url("shop.pk.test", "/login"));
    const popup = await openPopup(product, "shop.pk.test");
    await popup.keyboard.type("wrong");
    await popup.keyboard.press("Enter");
    await expect(popup.getByRole("alert")).toHaveText("Wrong master password. Try again.");
    await popup.keyboard.type(PASSWORD);
    await popup.keyboard.press("Enter");
    await expect(popup.getByText("No saved login for this site")).toBeVisible();
    await popup.close();

    await product.saveLogin("Shop", "https://shop.pk.test");
    const again = await openPopup(product, "shop.pk.test");
    await expect(again.getByRole("option", { name: "Shop" })).toHaveAttribute(
      ...(["aria-selected", "true"] as const),
    );
    // The drawings come from the HTML of the page, and a missing one causes no error.
    const icon = await again.locator("[role=option] use").boundingBox();
    expect(icon?.width).toBeGreaterThan(5);
    const closed = again.waitForEvent("close");
    await again.keyboard.press("Enter");
    await closed;
    await expect(page.locator("[name=user]")).toHaveValue("jane");
    await expect(page.locator("[name=pass]")).toHaveValue("canary-password");
  });

  test("closes the list everywhere when the vault is locked", async ({
    product,
    page,
    pages,
    url,
  }) => {
    await product.send("session/unlock", { password: PASSWORD });
    await product.allowSites();
    await product.saveLogin("Shop", "https://shop.pk.test");
    pages.set("shop.pk.test/login", FORM);
    await page.goto(url("shop.pk.test", "/login"));
    const popup = await openPopup(product, "shop.pk.test");
    await expect(popup.getByRole("option")).toHaveCount(1);
    await product.send("session/lock", {});
    await expect(popup.getByRole("option")).toHaveCount(0);
    await expect(popup.getByLabel("Master password")).toBeFocused();
  });
});
