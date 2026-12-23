import { join } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { REPO_ROOT } from "../corpus/load.ts";
import { expect, PASSWORD, test as product } from "../e2e/support/product.ts";

// Pictures of the shipped extension in Chromium, in the size that the Chrome Web Store asks for.
// The website and the vault are made up. The toolbar's popup cannot be photographed, so the same
// page is opened by itself and laid over the website, where the browser would show it.

/** With `SCALE`, 1280 by 800 pixels. */
const SIZE = { width: 1024, height: 640 };
const SCALE = 1.25;
const DIRECTORY = join(REPO_ROOT, "docs/store");
const SITE = "www.harborbooks.example";

const PAGE = `<!doctype html><html lang="en"><title>Harbor Books</title><style>
  * { box-sizing: border-box; margin: 0 }
  body { font: 16px/1.5 system-ui, sans-serif; color: #1f2a37; background: #f3efe7; min-height: 100vh }
  header { display: flex; gap: 32px; align-items: center; padding: 20px 56px; background: #fff }
  header b { font: 700 22px Georgia, serif; margin-right: auto }
  main { display: grid; grid-template-columns: 1fr 384px; gap: 48px; padding: 72px 56px }
  h1 { font: 700 46px/1.15 Georgia, serif; margin-bottom: 18px }
  main p { font-size: 18px; max-width: 340px }
  form { display: grid; gap: 18px; padding: 32px; background: #dfe7e6; border-radius: 12px; align-self: start }
  h2 { font: 700 24px Georgia, serif }
  label { display: grid; gap: 6px; font-weight: 600; font-size: 14px }
  input { font: inherit; padding: 11px 12px; border: 1px solid #9aa5b1; border-radius: 8px }
  form button { font: inherit; font-weight: 600; padding: 12px; border: 0; border-radius: 8px; color: #fff; background: #1f4e5f }
</style><header><b>Harbor Books</b><span>Fiction</span><span>Travel</span><span>Children</span></header>
<main><section><h1>Good books,<br>close to the water</h1><p>Sign in to see your orders and your reading list.</p></section>
<form onsubmit="event.preventDefault()"><h2>Sign in</h2>
  <label>Email <input name="email" type="email" autocomplete="username"></label>
  <label>Password <input name="password" type="password" autocomplete="current-password"></label>
  <button>Sign in</button></form></main></html>`;

const test = product.extend({
  context: async ({ extension, profile }, use) => {
    const context = await chromium.launchPersistentContext(profile, {
      ...{
        channel: "chromium",
        viewport: SIZE,
        deviceScaleFactor: SCALE,
        locale: "en-US",
        colorScheme: "light",
      },
      args: [
        ...["--host-resolver-rules=MAP *.example 127.0.0.1", "--ignore-certificate-errors"],
        ...[`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
      ],
    });
    await use(context);
    await context.close();
  },
});

test("pictures for the stores", async ({ product, page, pages, url, context }) => {
  const { send, saveLogin, allowSites, baseUrl } = product;
  const save = (from: Page, name: string) =>
    from.screenshot({ path: join(DIRECTORY, `${name}.png`), animations: "disabled" });

  // Without a server, the extension would say that the session has expired. It cannot read this
  // one, but only looks whether there is one.
  await product.page.evaluate(async () => {
    const { storage } = (globalThis as unknown as { chrome: { storage: Storages } }).chrome;
    await storage.local.set({ tokens: { v: 1, key: "AA==", iv: "AA==", data: "AA==" } });
  });
  await send("session/unlock", { password: PASSWORD });
  const totp = "otpauth://totp/Harbor%20Books?secret=JBSWY3DPEHPK3PXP&issuer=Harbor%20Books";
  const password = "Kelp-Lantern-48-Drift";
  const site = `https://${SITE}`;
  await saveLogin("Harbor Books, Jane", site, { username: "jane@example.com", password, totp });
  await saveLogin("Harbor Books, work", site, { username: "orders@example.com", password });
  await saveLogin("Harbor Books, Tom", site, { username: "tom@example.com", password });
  await saveLogin("Harbor Books, Mia", site, { username: "mia@example.com", password });
  await saveLogin("City Library", "https://library.example", { username: "jane.doe" });
  await allowSites();

  pages.set(`${SITE}/login`, PAGE);
  await page.goto(url(SITE, "/login"));
  await page.bringToFront();
  await page.getByLabel("Email").click();
  const isMenuShown = async () => {
    const menu = page.frames().find((it) => it.url().includes("menu.html"));
    return (await menu?.getByText("Harbor Books, work").isVisible()) ?? false;
  };
  await expect.poll(isMenuShown).toBe(true);
  await page.waitForTimeout(800);
  await save(page, "1-menu");
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { name: "Good books" }).click();
  await page.waitForTimeout(400);
  const background = (await page.screenshot()).toString("base64");

  const tabId = await product.page.evaluate(async (host) => {
    const { chrome } = globalThis as unknown as {
      chrome: { tabs: { query(filter: object): Promise<{ id: number; url?: string }[]> } };
    };
    return (await chrome.tabs.query({})).find((it) => it.url?.includes(host))?.id ?? -1;
  }, SITE);
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 360, height: 200 });
  await popup.goto(`${baseUrl}popup.html?tab=${tabId}`);

  const frame = await context.newPage();
  async function savePopup(name: string): Promise<void> {
    await popup.waitForTimeout(400);
    const picture = (await popup.screenshot({ fullPage: true, animations: "disabled" })).toString(
      "base64",
    );
    await frame.setContent(`<style>body { margin: 0 } img { display: block; zoom: ${1 / SCALE} }
      .popup { position: absolute; top: 10px; right: 30px; border-radius: 10px; box-shadow: 0 0 0 1px #0002, 0 12px 40px #0005 }
      </style><img src="data:image/png;base64,${background}"><img class="popup" src="data:image/png;base64,${picture}">`);
    await save(frame, name);
  }
  await expect(popup.getByRole("option")).toHaveCount(4);
  await savePopup("2-popup");
  await popup.getByRole("button", { name: "Generator" }).click();
  await savePopup("3-generator");
  await popup.getByRole("button", { name: "Search the vault" }).click();
  await popup.getByRole("option").filter({ hasText: "jane@example.com" }).click();
  // A code that has just begun.
  await expect(popup.getByText(/Expires in (2[5-9]|30) seconds/)).toBeVisible({ timeout: 35_000 });
  await savePopup("4-login");

  await product.page.evaluate(async () => {
    const { storage } = (globalThis as unknown as { chrome: { storage: Storages } }).chrome;
    const { account } = await storage.local.get("account");
    await storage.local.set({
      account: { ...account, server: "https://vault.example.com", email: "jane@example.com" },
    });
  });
  const settings = await context.newPage();
  await settings.goto(`${baseUrl}options.html`);
  await expect(settings.getByLabel("Lock after")).toBeVisible();
  await settings.evaluate(() => {
    // Shows two sections as a whole.
    document.documentElement.style.zoom = "0.8";
    document.querySelectorAll("section")[1]?.scrollIntoView();
  });
  await settings.waitForTimeout(400);
  await save(settings, "5-settings");
});

interface Storages {
  readonly local: {
    get(key: string): Promise<{ account?: object }>;
    set(items: object): Promise<void>;
  };
}
