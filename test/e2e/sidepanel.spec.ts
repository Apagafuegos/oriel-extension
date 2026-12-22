import type { Page } from "@playwright/test";
import { expect, PASSWORD, type Product, test } from "./support/product.ts";

const FORM = `<!doctype html><title>Sign in</title><form>
  <input name="user" autocomplete="username">
  <input name="pass" type="password" autocomplete="current-password"></form>`;

/**
 * The page of the panel in a tab of its own, behind the one in front. No driver can open the real
 * panel, but it asks the browser for the same thing: the tab in front of its window.
 */
async function openPanel({ page, baseUrl }: Product): Promise<Page> {
  const panel = await page.context().newPage();
  await panel.goto(`${baseUrl}sidepanel.html`);
  await expect(panel.locator("header")).toBeVisible();
  return panel;
}

/** What the toolbar button says for the tab with this address. */
const badge = ({ page }: Product, address: string) =>
  page.evaluate(async (part) => {
    const { chrome } = globalThis as unknown as {
      chrome: {
        tabs: { query(filter: object): Promise<{ id: number; url?: string }[]> };
        action: {
          getBadgeText(details: object): Promise<string>;
          getTitle(details: object): Promise<string>;
        };
      };
    };
    const tabId = (await chrome.tabs.query({})).find(({ url }) => url?.includes(part))?.id;
    const [text, title] = await Promise.all([
      ...([chrome.action.getBadgeText({ tabId }), chrome.action.getTitle({ tabId })] as const),
    ]);
    return `${text} ${title}`;
  }, address);

test.describe("sidepanel", () => {
  test("follows the user to another tab, and fills there", async ({
    product,
    context,
    page,
    pages,
    url,
  }) => {
    await product.send("session/unlock", { password: PASSWORD });
    await product.allowSites();
    // They share a domain, so both would fit both pages without a rule.
    for (const [name, host] of [
      ["Shop", "shop.pk.test"],
      ["Bank", "bank.pk.test"],
    ] as const) {
      await product.saveLogin(name, "", { uris: [{ uri: url(host, "/"), match_rule: "host" }] });
    }
    pages.set("shop.pk.test/login", FORM);
    pages.set("bank.pk.test/login", FORM);
    await page.goto(url("shop.pk.test", "/login"));
    const other = await context.newPage();
    await other.goto(url("bank.pk.test", "/login"));

    const panel = await openPanel(product);
    await page.bringToFront();
    await expect(panel.getByRole("option")).toHaveText(/Shop/);
    await other.bringToFront();
    await expect(panel.getByRole("option")).toHaveText(/Bank/);
    // A click would bring the panel's own tab to the front.
    await panel.getByRole("option").dispatchEvent("click");
    await expect(other.locator("[name=pass]")).toHaveValue("canary-password");
    await expect(page.locator("[name=pass]")).toHaveValue("");
    // Unlike the popup, it stays.
    expect(panel.isClosed()).toBe(false);
  });

  test("shows the number of logins on the button until the vault is locked", async ({
    product,
    page,
    pages,
    url,
  }) => {
    await product.send("session/unlock", { password: PASSWORD });
    await product.allowSites();
    pages.set("shop.pk.test/login", FORM);
    await page.goto(url("shop.pk.test", "/login"));
    await page.bringToFront();
    await product.saveLogin("Shop", "https://shop.pk.test");
    await expect
      .poll(() => badge(product, "shop.pk.test"))
      .toMatch(/^1 Logins for this website: 1/);
    await product.saveLogin("Shop at work", "https://shop.pk.test");
    await expect.poll(() => badge(product, "shop.pk.test")).toMatch(/^2 /);
    await product.send("session/lock", {});
    await expect.poll(() => badge(product, "shop.pk.test")).toBe("– Password Keeper is locked");
  });
});
