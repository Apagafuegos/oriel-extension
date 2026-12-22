import { rm } from "node:fs/promises";
import { test as base, chromium, expect, firefox } from "@playwright/test";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { HOST_RULES, startServer, type TestServer } from "../corpus/server.ts";
import type { Action, Controls } from "./extension/permissions/controls.ts";
import { buildExtension } from "./support/build.ts";
import type { Scope } from "./support/test.ts";

// Puppeteer, because it is the one that can install an extension in Firefox and press the toolbar
// button in Chromium. Both browsers are the ones that Playwright has downloaded.

const ID = "pk-extension@password-keeper";
const UUID = "3f0c2b1e-8a57-4c1d-9a43-0d6c5b7e2f10";
const LOGIN = `<!doctype html><title>Sign in</title><form>
  <input name="username" autocomplete="username">
  <input name="password" type="password" autocomplete="current-password"></form>`;
const FRAME = `<!doctype html><title>Frame</title><iframe src="/login"></iframe>`;
const PAGES = new Map<string, string>([
  ...(["shop.pk.test/", "shop.pk.test/login", "two.pk.test/"] as const).map(
    (address) => [address, LOGIN] as const,
  ),
  ["shop.pk.test/frame", FRAME] as const,
]);

type Target = "chrome" | "firefox";
interface Extension {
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

const test = base.extend<{ target: Target; extension: Extension }, { server: TestServer }>({
  target: ["chrome", { option: true }],
  server: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names from this pattern.
    async ({}, use) => {
      const server = await startServer(({ hostname, pathname }) =>
        PAGES.get(`${hostname}${pathname}`),
      );
      await use(server);
      await server.close();
    },
    { scope: "worker" },
  ],
  extension: async ({ target }, use) => {
    const directory = await buildExtension("permissions", target);
    const extension = await launch(target, directory);
    await use(extension);
    await extension.browser.close();
    await rm(directory, { recursive: true, force: true });
  },
});

for (const target of ["chrome", "firefox"] as const) {
  test.describe(`permission-modes in ${target}`, () => {
    test.use({ target });

    test("no page has a script before the user agrees", async ({ extension, server }) => {
      const tab = await extension.open(server.url("shop.pk.test", "/"));
      expect(await extension.call("access")).toEqual({ full: false, server: false });
      expect(await extension.call("registered")).toEqual([]);
      expect(await extension.call("hasScript", tab)).toBe(false);
    });

    test("scripts come and go with the access, also in open pages", async ({
      extension: { call, open, press },
      server,
    }) => {
      const url = server.url("shop.pk.test", "/");
      const before = await open(url);
      await press("server");
      await expect.poll(() => call("access")).toEqual({ full: false, server: true });
      expect(await call("registered")).toEqual([]);

      await press("full");
      await expect.poll(() => call("registered")).toEqual(["content", "webauthn-main"]);
      await expect.poll(() => call("hasScript", before)).toBe(true);
      const after = await open(url);
      await expect.poll(() => call("hasScript", after)).toBe(true);

      await press("drop");
      await expect.poll(() => call("registered")).toEqual([]);
      for (const tab of [before, after]) {
        await expect.poll(() => call("hasScript", tab)).toBe(false);
      }
      // Sync goes on in the minimal mode.
      expect(await call("access")).toEqual({ full: false, server: true });
      expect(await call("hasScript", await open(url))).toBe(false);

      await press("full");
      await expect.poll(() => call("hasScript", before)).toBe(true);
    });
  });
}

test.describe("permission-modes in chrome", () => {
  test("the toolbar button gives access to one tab, and the shortcut fills it", async ({
    extension: { browser, id, call, open },
    server,
  }) => {
    const other = await open(server.url("two.pk.test", "/"));
    const worker = await (
      await browser.waitForTarget((it) => it.type() === "service_worker")
    ).worker();
    if (worker === null) throw new Error("The background is not running");
    const shortcut = () =>
      worker.evaluate(() => {
        const { chrome } = globalThis as unknown as {
          chrome: { commands: { onCommand: { dispatch(command: string): void } } };
        };
        chrome.commands.onCommand.dispatch("fill");
      });
    const devtools = await browser.target().createCDPSession();
    const page = await browser.newPage();
    const password = (path: string) =>
      page
        .frames()
        .find((frame) => frame.url().endsWith(path))
        ?.$eval("[name=password]", (it) => (it as HTMLInputElement).value);
    const press = async () => {
      const { targetInfos } = await devtools.send("Target.getTargets", { filter: [{}] });
      const tab = targetInfos.find((it) => it.type === "tab" && it.url === page.url());
      if (tab === undefined) throw new Error("No such tab");
      await devtools.send("Extensions.triggerAction", { id, targetId: tab.targetId });
    };

    await page.goto(server.url("shop.pk.test", "/"));
    await page.bringToFront();
    await press();
    await shortcut();
    await expect.poll(() => password("/")).toBe("canary-password");
    expect(await call("registered")).toEqual([]);
    expect(await call("hasScript", other)).toBe(false);
    // Nothing was asked for, so the page of another site has no script either.
    await page.goto(server.url("two.pk.test", "/"));
    const outcome = await worker.evaluate(() => (globalThis as Scope).harness.revealed.length);
    expect(outcome).toBe(1);
  });
});
