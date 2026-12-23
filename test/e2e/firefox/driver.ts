import { firefox } from "@playwright/test";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import type { MessageType, Payload, ReplyPayload } from "../../../src/protocol/messages.ts";
import { createAccountRecord } from "../support/product.ts";

// Firefox only installs an extension through Puppeteer, whose page API hangs there. So the
// extension page stays the one Puppeteer page and every other tab goes through raw BiDi.

const ID = "pk-extension@password-keeper";
const UUID = "3f0c2b1e-8a57-4c1d-9a43-0d6c5b7e2f10";
const KEYS: Readonly<Record<string, string>> = {
  ...{ ArrowDown: "\uE015", Enter: "\uE007" },
  ...{ Tab: "\uE004", Escape: "\uE00C" },
};
type Scope = typeof globalThis & { readonly browser: Api };
interface Value {
  readonly type: string;
  readonly value?: unknown;
}
interface Node {
  readonly context: string;
  readonly url: string;
  readonly children?: readonly Node[];
}
interface Bidi {
  send(method: string, input: object): Promise<unknown>;
}
interface Api {
  readonly runtime: { sendMessage(message: unknown): Promise<Envelope> };
  readonly storage: { readonly local: { set(items: object): Promise<void> } };
  readonly permissions: { request(permissions: object): Promise<boolean> };
  readonly tabs: {
    getCurrent(): Promise<{ readonly id: number } | undefined>;
    create(input: {
      readonly url: string;
      readonly active: boolean;
    }): Promise<{ readonly id: number }>;
    update(id: number, input: { readonly active: boolean }): Promise<unknown>;
    remove(id: number): Promise<void>;
  };
}
type Envelope =
  { readonly ok: true; readonly payload: unknown } | { readonly ok: false; readonly code: string };

/** A page of another site, driven through BiDi. */
export interface Tab {
  readonly id: number; // the id of `browser.tabs`
  evaluate<T>(expression: string): Promise<T>; // the page serializes it, so any JSON value
  click(selector: string): Promise<void>; // a real pointer press in the middle of the element
  press(...keys: string[]): Promise<void>; // `ArrowDown`, `Enter`, `Tab`, or one character
  menuText(): Promise<string | null>; // the menu frame, or `null` while the page has none
  resize(width: number, height: number, scale: number): Promise<void>;
  picture(): Promise<string>; // a PNG file in base64
}

export interface FirefoxDriver {
  readonly baseUrl: string; // `moz-extension://…/`
  send<T extends MessageType>(type: T, payload: Payload<T>): Promise<ReplyPayload<T>>;
  saveItem(item: object): Promise<string>; // adds the fields that every stored item carries
  allowSites(): Promise<void>; // as the user does in the settings
  open(url: string): Promise<Tab>; // a new active tab, once its document is complete
  closeTab(tab: Tab): Promise<void>;
  showTab(tab: Tab): Promise<void>;
  /** The corner at the top left of the active tab, also of a page of the extension. PNG, base64. */
  corner(width: number, height: number, scale: number): Promise<string>;
  toolbarPopup(): Promise<string | null>; // the address of the open toolbar popup
  closeToolbarPopup(): Promise<void>;
  close(): Promise<void>;
}

/** Runs `expression` in `context` and parses the JSON that the page returned. */
async function evaluate(bidi: Bidi, context: string, expression: string): Promise<unknown> {
  const reply = (await bidi.send("script.evaluate", {
    target: { context },
    awaitPromise: false,
    expression: `JSON.stringify(${expression})`,
  })) as { readonly result: { readonly type: string; readonly result?: Value } };
  if (reply.result.type === "exception") throw new Error("The page raised an exception");
  const value = reply.result.result;
  if (value === undefined || value.type === "undefined") return undefined;
  return JSON.parse(String(value.value));
}

/** The first frame below `node` whose address contains `part`. */
function findFrame(node: Node, part: string): Node | undefined {
  for (const child of node.children ?? []) {
    if (child.url.includes(part)) return child;
    const deeper = findFrame(child, part);
    if (deeper !== undefined) return deeper;
  }
  return undefined;
}

class SiteTab implements Tab {
  readonly id: number;
  readonly #driver: Driver;
  readonly #url: string;
  constructor(driver: Driver, id: number, url: string) {
    this.#driver = driver;
    this.id = id;
    this.#url = url;
  }
  evaluate<T>(expression: string): Promise<T> {
    return this.#driver.run<T>(this.#url, expression);
  }
  click(selector: string): Promise<void> {
    return this.#driver.click(this.#url, selector);
  }
  press(...keys: string[]): Promise<void> {
    return this.#driver.press(this.#url, keys);
  }
  menuText(): Promise<string | null> {
    return this.#driver.menu(this.#url);
  }
  resize(width: number, height: number, scale: number): Promise<void> {
    return this.#driver.resize(this.#url, width, height, scale);
  }
  picture(): Promise<string> {
    return this.#driver.picture(this.#url);
  }
}

class Driver implements FirefoxDriver {
  readonly baseUrl = `moz-extension://${UUID}/`;
  readonly #browser: Browser;
  readonly #bidi: Bidi;
  readonly #page: Page;
  #counter = 0;
  constructor(browser: Browser, bidi: Bidi, page: Page) {
    this.#browser = browser;
    this.#bidi = bidi;
    this.#page = page;
  }

  async send<T extends MessageType>(type: T, payload: Payload<T>): Promise<ReplyPayload<T>> {
    const message = { v: 1, id: "firefox-e2e", type, payload };
    const reply = await this.#page.evaluate(
      (value) => (globalThis as Scope).browser.runtime.sendMessage(value),
      message,
    );
    if (!reply.ok) throw new Error(`${type}: ${reply.code}`);
    return reply.payload as ReplyPayload<T>;
  }

  async saveItem(item: object): Promise<string> {
    const value = {
      ...{ schema_version: 1, item_version: 1, created_at: 1, updated_at: 1 },
      ...item,
    };
    return (await this.send("items/save", { item: JSON.stringify(value) })).itemId;
  }

  async allowSites(): Promise<void> {
    await this.#page.evaluate(() => {
      const { browser } = globalThis as Scope;
      const button = document.createElement("button");
      button.id = "oriel-allow";
      button.style.cssText = "position:fixed;left:0;top:0;width:80px;height:40px;z-index:99999";
      const origins = ["https://*/*", "http://*/*"];
      button.onclick = () => void browser.permissions.request({ origins });
      document.body.append(button);
    });
    // The browser only answers a permission request of the active tab, and a script click is not a
    // user gesture, so the window of the browser sends the mouse events.
    await this.#page.evaluate(async () => {
      const { browser } = globalThis as Scope;
      const current = await browser.tabs.getCurrent();
      if (current !== undefined) await browser.tabs.update(current.id, { active: true });
    });
    await this.#bidi.send("script.evaluate", {
      target: { context: await this.#chrome() },
      awaitPromise: false,
      expression: `{
        const { x, y } = gBrowser.selectedBrowser.getBoundingClientRect();
        for (const type of ["mousedown", "mouseup"]) {
          window.synthesizeMouseEvent(type, x + 40, y + 20, { button: 0, clickCount: 1 }, {});
        }
      }`,
    });
    await until(
      async () => (await this.send("session/state", {})).mode,
      (mode) => mode === "full",
      "the extension to get the sites",
    );
    await this.#page.evaluate(() => document.querySelector("#oriel-allow")?.remove());
  }

  async open(url: string): Promise<Tab> {
    this.#counter += 1;
    const unique = `${url}${url.includes("?") ? "&" : "?"}n=${this.#counter}`;
    const id = await this.#page.evaluate(
      (address) =>
        (globalThis as Scope).browser.tabs
          .create({ url: address, active: true })
          .then((tab) => tab.id),
      unique,
    );
    const tab = new SiteTab(this, id, unique);
    await until(
      () => this.run<string>(unique, "document.readyState").catch(() => "loading"),
      (state) => state === "complete",
      `the page at ${unique}`,
    );
    return tab;
  }

  async closeTab(tab: Tab): Promise<void> {
    await this.#page.evaluate((id) => (globalThis as Scope).browser.tabs.remove(id), tab.id);
  }

  async showTab(tab: Tab): Promise<void> {
    await this.#page.evaluate(async (id) => {
      await (globalThis as Scope).browser.tabs.update(id, { active: true });
    }, tab.id);
  }

  /** BiDi takes no pictures of pages that belong to an extension, but the browser itself can. */
  async corner(width: number, height: number, scale: number): Promise<string> {
    const context = await this.#chrome();
    await this.#bidi.send("script.evaluate", {
      target: { context },
      awaitPromise: false,
      expression: `{
        window.orielPicture = null;
        const { currentWindowGlobal } = gBrowser.selectedBrowser.browsingContext;
        const area = new DOMRect(0, 0, ${width}, ${height});
        void currentWindowGlobal.drawSnapshot(area, ${scale}, "white").then((image) => {
          const canvas = document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
          canvas.width = image.width;
          canvas.height = image.height;
          canvas.getContext("2d").drawImage(image, 0, 0);
          window.orielPicture = canvas.toDataURL().split(",")[1];
        });
      }`,
    });
    const picture = await until(
      () => evaluate(this.#bidi, context, "window.orielPicture"),
      (it) => typeof it === "string",
      "the picture",
    );
    return String(picture);
  }

  async toolbarPopup(): Promise<string | null> {
    const open = await evaluate(
      this.#bidi,
      await this.#chrome(),
      `(() => [...document.querySelectorAll("browser.webextension-popup-browser")]
        .find((it) => it.closest("panel")?.state === "open")?.currentURI?.spec ?? null)()`,
    );
    return typeof open === "string" ? open : null;
  }

  async closeToolbarPopup(): Promise<void> {
    await this.#bidi.send("script.evaluate", {
      target: { context: await this.#chrome() },
      awaitPromise: false,
      expression: `[...document.querySelectorAll("browser.webextension-popup-browser")]
        .forEach((it) => it.closest("panel")?.hidePopup?.())`,
    });
    await until(
      () => this.toolbarPopup(),
      (url) => url === null,
      "the toolbar popup to close",
    );
  }

  async close(): Promise<void> {
    // Puppeteer does not always resolve `close` in this Firefox.
    await Promise.race([
      this.#browser.close().catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 5_000).unref()),
    ]);
  }

  async run<T>(url: string, expression: string): Promise<T> {
    return (await evaluate(this.#bidi, await this.#context(url), expression)) as T;
  }

  async click(url: string, selector: string): Promise<void> {
    const at = await this.run<{ readonly x: number; readonly y: number } | null>(
      url,
      `(() => {
        const element = [document, ...(window.roots ?? [])]
          .map((scope) => scope.querySelector(${JSON.stringify(selector)}))
          .find((found) => found !== null);
        if (element === undefined) return null;
        const box = element.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      })()`,
    );
    if (at === null) throw new Error(`The page at ${url} has no ${selector}`);
    const move = { type: "pointerMove", x: at.x, y: at.y };
    await this.#bidi.send("input.performActions", {
      context: await this.#context(url),
      actions: [
        {
          type: "pointer",
          id: "mouse",
          parameters: { pointerType: "mouse" },
          actions: [move, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }],
        },
      ],
    });
  }

  async press(url: string, keys: readonly string[]): Promise<void> {
    const actions = keys.flatMap((value) => [
      { type: "keyDown", value: KEYS[value] ?? value },
      { type: "keyUp", value: KEYS[value] ?? value },
    ]);
    await this.#bidi.send("input.performActions", {
      context: await this.#context(url),
      actions: [{ type: "key", id: "keyboard", actions }],
    });
  }

  async menu(url: string): Promise<string | null> {
    const [root] = (await this.#tree({ maxDepth: 3 })).filter((it) => it.url === url);
    const frame = root === undefined ? undefined : findFrame(root, "menu.html");
    if (frame === undefined) return null;
    const text = await evaluate(this.#bidi, frame.context, "document.body.innerText");
    return typeof text === "string" ? text : null;
  }

  async resize(url: string, width: number, height: number, scale: number): Promise<void> {
    const viewport = { width, height };
    const context = await this.#context(url);
    await this.#bidi.send("browsingContext.setViewport", {
      ...{ context, viewport, devicePixelRatio: scale },
    });
  }

  async picture(url: string): Promise<string> {
    const context = await this.#context(url);
    const reply = (await this.#bidi.send("browsingContext.captureScreenshot", { context })) as {
      readonly result: { readonly data: string };
    };
    return reply.result.data;
  }

  async #context(url: string): Promise<string> {
    const [found] = (await this.#tree({})).filter((it) => it.url === url);
    if (found === undefined) throw new Error(`No tab at ${url}`);
    return found.context;
  }

  async #chrome(): Promise<string> {
    const [window] = await this.#tree({ "moz:scope": "chrome" });
    if (window === undefined) throw new Error("Firefox has no browser window");
    return window.context;
  }

  async #tree(scope: object): Promise<readonly Node[]> {
    const reply = (await this.#bidi.send("browsingContext.getTree", scope)) as {
      readonly result?: { readonly contexts?: readonly Node[] };
    };
    return reply.result?.contexts ?? [];
  }
}

/** Installs `xpi`, stores an account, and leaves the vault locked. */
export async function launchFirefox(xpi: string, hosts: readonly string[]): Promise<FirefoxDriver> {
  const browser = await puppeteer.launch({
    ...{ browser: "firefox", executablePath: firefox.executablePath() },
    acceptInsecureCerts: true,
    args: ["-remote-allow-system-access"], // pages of extensions count as parts of the browser
    extraPrefsFirefox: {
      "extensions.webextOptionalPermissionPrompts": false,
      "extensions.webextensions.uuids": JSON.stringify({ [ID]: UUID }),
      "network.dns.localDomains": hosts.join(","),
      "xpinstall.signatures.required": false,
    },
  });
  await browser.installExtension(xpi);
  const [page] = await browser.pages();
  if (page === undefined) throw new Error("Firefox opened no page");
  const { connection } = browser as unknown as { readonly connection: Bidi };
  const driver = new Driver(browser, connection, page);
  // Firefox opens the extension page, but never tells Puppeteer that it has loaded.
  page.goto(`moz-extension://${UUID}/popup.html`).catch(() => undefined);
  await until(
    () =>
      page
        .evaluate(() => typeof (globalThis as Partial<Scope>).browser?.runtime !== "undefined")
        .catch(() => false),
    (ready) => ready,
    "the extension page",
  );
  await page.evaluate(
    (account) => (globalThis as Scope).browser.storage.local.set({ account }),
    await createAccountRecord(),
  );
  return driver;
}

/** Polls `read` every 50 ms until `done` accepts its value, and names both on a timeout. */
export async function until<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  what: string,
  ms = 10_000,
): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() >= deadline) {
      throw new Error(`Timed out after ${ms} ms waiting for ${what} (last: ${String(value)})`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }
}
