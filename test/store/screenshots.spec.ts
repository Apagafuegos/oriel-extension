import { chromium, type Page } from "@playwright/test";
import { expect, PASSWORD, test as product } from "../e2e/support/product.ts";
import { LOGINS, PAGE, SITE } from "./content.ts";
import { AS_POPUP, beside, POPUP_WIDTH, SCALE, saveScene } from "./scene.ts";

// Pictures of the shipped extension in Chromium. The website and the vault are made up. The
// toolbar's popup cannot be photographed, so the same page is opened by itself.

const test = product.extend({
  context: async ({ extension, profile }, use) => {
    const context = await chromium.launchPersistentContext(profile, {
      ...{
        channel: "chromium",
        viewport: null,
        locale: "en-US",
        colorScheme: "light",
      },
      args: [
        // Not Playwright's own setting, which leaves the menu blurred, a frame of another origin.
        ...[`--force-device-scale-factor=${SCALE}`, "--window-size=1200,1000"],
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
  const take = async (from: Page, options: object = {}) => {
    await from.waitForTimeout(400);
    return (await from.screenshot({ animations: "disabled", ...options })).toString("base64");
  };

  // Without a server, the extension would say that the session has expired. It cannot read this
  // one, but only looks whether there is one.
  await product.page.evaluate(async () => {
    const { storage } = (globalThis as unknown as { chrome: { storage: Storages } }).chrome;
    await storage.local.set({ tokens: { v: 1, key: "AA==", iv: "AA==", data: "AA==" } });
  });
  await send("session/unlock", { password: PASSWORD });
  for (const { name, uri, login } of LOGINS) await saveLogin(name, uri, login);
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
  await page.keyboard.press("ArrowDown");
  const menu = await take(page, { clip: { x: 0, y: 0, width: 460, height: 500 } });

  const tabId = await product.page.evaluate(async (host) => {
    const { chrome } = globalThis as unknown as {
      chrome: { tabs: { query(filter: object): Promise<{ id: number; url?: string }[]> } };
    };
    return (await chrome.tabs.query({})).find((it) => it.url?.includes(host))?.id ?? -1;
  }, SITE);
  const popup = await context.newPage();
  await popup.goto(`${baseUrl}popup.html?tab=${tabId}`);
  await popup.addStyleTag({ content: AS_POPUP });
  const takePopup = async () => {
    await popup.waitForTimeout(400);
    const height = await popup.evaluate(() => document.body.getBoundingClientRect().height);
    return take(popup, { clip: { x: 0, y: 0, width: POPUP_WIDTH, height } });
  };

  await expect(popup.getByRole("option")).toHaveCount(4);
  const list = await takePopup();
  await popup.getByRole("button", { name: "Generator" }).click();
  const generator = await takePopup();
  await popup.getByRole("button", { name: "Search the vault" }).click();
  await expect(popup.getByRole("option")).toHaveCount(5);
  const search = await takePopup();
  await popup.emulateMedia({ colorScheme: "dark" });
  const darkSearch = await takePopup();
  await popup.getByRole("option").filter({ hasText: "jane@example.com" }).click();
  // A code that has just begun.
  await expect(popup.getByText(/Expires in (2[5-9]|30) seconds/)).toBeVisible({ timeout: 35_000 });
  const login = await takePopup();

  // Its own browser, because this one draws everything larger.
  const browser = await chromium.launch();
  const scene = await browser.newPage();
  await saveScene(scene, "1-menu", {
    title: "Fill in where you sign in",
    parts: [beside(menu, 660)],
  });
  await saveScene(scene, "2-popup", {
    title: "Every login for the site",
    parts: [beside(list, 700)],
  });
  await saveScene(scene, "3-login", {
    title: "Passwords and <nobr>one-time</nobr> codes",
    isDark: true,
    parts: [beside(login, 700)],
  });
  await saveScene(scene, "4-generator", {
    title: "Password generator",
    parts: [beside(generator, 510)],
  });
  await saveScene(scene, "5-light-and-dark", {
    title: "Light and dark",
    parts: [
      { picture: search, width: 540, x: 480, y: 84 },
      { picture: darkSearch, width: 540, x: 668, y: 276 },
    ],
  });
  await browser.close();
});

interface Storages {
  readonly local: {
    set(items: object): Promise<void>;
  };
}
