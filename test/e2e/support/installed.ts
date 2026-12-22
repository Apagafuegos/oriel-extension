import { rm } from "node:fs/promises";
import { test as base, chromium, expect, firefox } from "@playwright/test";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { HOST_RULES, startServer, type TestServer } from "../../corpus/server.ts";
import type { Action, Controls } from "../extension/permissions/controls.ts";
import { buildExtension } from "./build.ts";

// An extension that starts without access to any site, in Chromium or Firefox. With Puppeteer, because
// it is the one that can install an extension in Firefox and press the toolbar button in Chromium.
// Both browsers are the ones that Playwright has downloaded.

const ID = "pk-extension@password-keeper";
const UUID = "3f0c2b1e-8a57-4c1d-9a43-0d6c5b7e2f10";
export type Target = "chrome" | "firefox";
export interface Extension {
  readonly browser: Browser;
  /** The ID that Chromium gave to the extension. */
  readonly id: string;
  readonly page: Page;
  press(action: Action): Promise<void>;
  call<K extends keyof Controls>(
    name: K,
    ...input: Parameters<Controls[K]>
  ): Promise<Awaited<ReturnType<Controls[K]>>>;
  open(url: string): Promise<number>;
}

/** Has Chromium grant the sites as soon as the extension asks, because nobody answers its prompt. */
async function allowPrompts(browser: Browser, id: string): Promise<void> {
  const page = await browser.newPage();
  await page.goto("chrome://extensions");
  for (const site of ["https://*/*", "http://*/*", "http://localhost/*"]) {
    await page.evaluate(
      (extension, host) => {
        const { chrome } = globalThis as unknown as {
          chrome: {
            developerPrivate: { addHostPermission(id: string, host: string): Promise<void> };
          };
        };
        return chrome.developerPrivate.addHostPermission(extension, host);
      },
      id,
      site,
    );
  }
  await page.close();
}

interface Bidi {
  send(
    method: string,
    input: object,
  ): Promise<{ result: { type?: string; contexts?: { context: string }[] } }>;
}

/**
 * Presses a button on a page of the extension. Puppeteer cannot do that in Firefox, and a click from
 * a script does not count as one of the user, so the window of the browser sends the mouse events.
 */
async function clickInFirefox(browser: Browser, page: Page, selector: string): Promise<void> {
  const { connection } = browser as unknown as { connection: Bidi };
  const { result } = await connection.send("browsingContext.getTree", { "moz:scope": "chrome" });
  const at = await page.evaluate((it) => {
    const box = document.querySelector(it)?.getBoundingClientRect();
    return box && { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }, selector);
  if (at === undefined) throw new Error(`There is no ${selector}`);
  const click = await connection.send("script.evaluate", {
    target: { context: result.contexts?.[0]?.context },
    awaitPromise: false,
    expression: `{
      const { x, y } = gBrowser.selectedBrowser.getBoundingClientRect();
      for (const type of ["mousedown", "mouseup"]) {
        const input = { button: 0, clickCount: 1 };
        window.synthesizeMouseEvent(type, x + ${at.x}, y + ${at.y}, input, {});
      }
    }`,
  });
  if (click.result.type === "exception") throw new Error("Firefox refused the click");
}

async function launch(target: Target, directory: string): Promise<Extension> {
  const browser = await (target === "chrome"
    ? puppeteer.launch({
        ...{ executablePath: chromium.executablePath(), enableExtensions: true },
        args: ["--no-sandbox", ...HOST_RULES],
      })
    : puppeteer.launch({
        ...{ browser: "firefox", executablePath: firefox.executablePath() },
        acceptInsecureCerts: true,
        // Pages of extensions count as parts of the browser.
        args: ["-remote-allow-system-access"],
        extraPrefsFirefox: {
          "extensions.webextOptionalPermissionPrompts": false,
          "extensions.webextensions.uuids": JSON.stringify({ [ID]: UUID }),
          "network.dns.localDomains": "shop.pk.test,two.pk.test",
        },
      }));
  const installed: unknown = await browser.installExtension(directory);
  const id = typeof installed === "string" ? installed : (installed as { id: string }).id;
  // Playwright's Firefox cannot open another tab for Puppeteer, so this is the first one.
  const [page] = await browser.pages();
  if (page === undefined) throw new Error("The browser has no page");
  const base = target === "chrome" ? `chrome-extension://${id}` : `moz-extension://${UUID}`;
  if (target === "chrome") await allowPrompts(browser, id);
  const loaded = page.goto(`${base}/controls.html`);
  // Firefox opens the page, but never tells Puppeteer that it has loaded.
  if (target === "firefox") loaded.catch(() => undefined);
  else await loaded;
  await expect.poll(() => page.evaluate(() => "controls" in globalThis)).toBe(true);
  const call: Extension["call"] = (name, ...input) =>
    page.evaluate(
      (key, values) => {
        const { controls } = globalThis as unknown as {
          controls: Record<string, (...input: unknown[]) => Promise<never>>;
        };
        return controls[key]?.(...values) as Promise<never>;
      },
      name as string,
      input as unknown[],
    );
  return {
    ...{ browser, id, page, call },
    press: (action) =>
      target === "chrome" ? page.click(`#${action}`) : clickInFirefox(browser, page, `#${action}`),
    async open(url) {
      const tabId = await call("open", url);
      await expect.poll(() => call("isLoaded", tabId)).toBe(true);
      return tabId;
    },
  };
}

export const test = base.extend<
  { target: Target; extension: Extension; pages: Map<string, string>; url: TestServer["url"] },
  { site: { pages: Map<string, string>; readonly server: TestServer } }
>({
  target: ["chrome", { option: true }],
  site: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names from this pattern.
    async ({}, use) => {
      const state = { pages: new Map<string, string>() };
      const server = await startServer(({ hostname, pathname }) =>
        state.pages.get(`${hostname}${pathname}`),
      );
      await use(Object.assign(state, { server }));
      await server.close();
    },
    { scope: "worker" },
  ],
  pages: async ({ site }, use) => {
    site.pages = new Map();
    await use(site.pages);
  },
  url: async ({ site }, use) => use(site.server.url),
  extension: async ({ target }, use) => {
    const directory = await buildExtension("permissions", target);
    const extension = await launch(target, directory);
    await use(extension);
    await extension.browser.close();
    await rm(directory, { recursive: true, force: true });
  },
});
export { expect };
