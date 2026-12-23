import type { Page } from "@playwright/test";
import type { Box } from "../../src/overlay/position.ts";
import {
  chosenIn,
  claimed,
  firstOption,
  menuBox,
  menuClosed,
  menuOpened,
  offerMenus,
} from "./support/menu.ts";
import { type Background, expect, test as extensionTest, type Scope } from "./support/test.ts";

// The menu for honest users on ordinary pages. It has to work here, or its safety means nothing.

const FORM = `<form onsubmit="event.preventDefault(); window.sent = true">
  <p><label>Username <input name="user"></label></p>
  <p><label>Password <input name="pass" type="password"></label></p><button>Log in</button></form>
  <script>
    window.seen = [];
    addEventListener("keydown", ({ key }) => seen.push(key));
  </script>`;
/** Longer than arming, and enough for a slow machine. */
const ARMED = 500;
const FILLED = ["jane", "canary-password"];
const EMPTY = ["", ""];

const valuesOf = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll("input")].map((it) => it.value));
const seenBy = (page: Page) => page.evaluate(() => (window as unknown as { seen: string[] }).seen);

async function clickOption(page: Page): Promise<void> {
  const { x, y } = firstOption(await menuOpened(page));
  await page.mouse.move(x, y, { steps: 5 });
  await page.mouse.down();
  await page.mouse.up();
}
const chosenOnce = (background: Background) =>
  expect.poll(() => chosenIn(background)).toEqual(["login"]);

const test = extensionTest.extend<{ start: (html?: string) => Promise<Box> }>({
  /** Opens a page and clicks the user name, which opens the menu. */
  start: async ({ pages, url, page, background }, use) => {
    await offerMenus(background);
    await use(async (html = FORM) => {
      pages.set("shop.pk.test/login", html);
      await page.goto(url("shop.pk.test", "/login"));
      await page.getByLabel("Username").click();
      const box = await menuOpened(page);
      await claimed(background);
      await page.waitForTimeout(ARMED);
      return box;
    });
  },
});

test.describe("overlay", () => {
  test("fills after a click on an option and disappears", async ({ start, page, background }) => {
    await start();
    await clickOption(page);
    await expect.poll(() => valuesOf(page)).toEqual(FILLED);
    expect(await chosenIn(background)).toEqual(["login"]);
    expect(await menuBox(page)).toBeNull();
  });

  test("fills with the keyboard, without the page seeing the keys", async ({ start, page }) => {
    await start();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect.poll(() => valuesOf(page)).toEqual(FILLED);
    expect(await seenBy(page)).toEqual([]);
    expect(await page.evaluate("window.sent")).toBeUndefined();
    // The focus never left the field.
    await expect(page.getByLabel("Username")).toBeFocused();
  });

  test("leaves Enter to the page as long as no option is active", async ({
    start,
    page,
    background,
  }) => {
    await start();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate("window.sent")).toBe(true);
    expect(await chosenIn(background)).toEqual([]);
  });

  test("narrows the list by the typed text, and typing makes no option active", async ({
    start,
    page,
    background,
  }) => {
    await start();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.type("zzz");
    await page.waitForTimeout(100);
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(100);
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate("window.sent")).toBe(true);
    expect(await chosenIn(background)).toEqual([]);
    await page.getByLabel("Username").fill("jan");
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(100);
    await page.keyboard.press("Enter");
    await chosenOnce(background);
  });

  for (const key of ["Escape", "Tab"]) {
    test(`closes with ${key}, and opens again with Arrow Down`, async ({ start, page }) => {
      await start();
      await page.keyboard.press(key);
      await menuClosed(page);
      const next = page.getByLabel(key === "Tab" ? "Password" : "Username");
      await expect(next).toBeFocused();
      if (key === "Tab") return;
      await page.keyboard.press("ArrowDown");
      await menuOpened(page);
    });
  }

  test("moves into the menu and back in accessible mode", async ({ start, page, background }) => {
    await offerMenus(background, true);
    await start();
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(50);
    await page.keyboard.press("ArrowDown");
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.localName))
      .toMatch(/^oriel-/);
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Username")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(ARMED);
    // The menu goes away while the key is on its way, and then the browser sometimes never answers
    // the driver. What counts is that the key arrived.
    void page.keyboard.press("Enter").catch(() => {});
    await chosenOnce(background);
    await expect.poll(() => valuesOf(page)).toEqual(FILLED);
  });

  test("stays closed for an autofocused field until the user does something", async ({
    pages,
    url,
    page,
    background,
  }) => {
    const html = FORM.replace('name="user"', 'name="user" autofocus');
    await offerMenus(background);
    pages.set("shop.pk.test/login", html);
    await page.goto(url("shop.pk.test", "/login"));
    // Playwright runs scripts in a page like a user who acts, which would let the menu open. So
    // nothing may look into the page before the menu was offered and refused.
    await background.focusedOn(new URL(url("shop.pk.test", "/")).origin);
    await page.waitForTimeout(500);
    expect(await menuBox(page)).toBeNull();
    await expect(page.getByLabel("Username")).toBeFocused();
    await page.getByLabel("Username").click();
    await menuOpened(page);
  });

  for (const [name, html] of [
    [
      "a modal dialog",
      `<dialog>${FORM}</dialog><script>document.querySelector("dialog").showModal()</script>`,
    ],
    [
      "a page that allows no frames",
      `<meta http-equiv="content-security-policy"
         content="default-src 'none'; script-src 'unsafe-inline'">${FORM}`,
    ],
    ["a zoomed page", `<style>html { zoom: 1.5 }</style>${FORM}`],
    [
      "a page that restyles everything",
      `<style>* { opacity: 0.9 !important; filter: blur(1px) !important;
         transform: scale(0.9) !important; animation: x 1s infinite !important }
         @keyframes x { to { opacity: 0 } }</style>${FORM}`,
    ],
  ] as const) {
    test(`works in ${name}`, async ({ start, page, background }) => {
      const box = await start(html);
      expect(box).toMatchObject({ width: 320, height: 240 });
      await clickOption(page);
      await chosenOnce(background);
    });
  }

  test("follows the field and closes when it is scrolled away", async ({ start, page }) => {
    const box = await start(
      `<div style="height:300px;overflow:auto">${FORM}<div style="height:2000px"></div></div>`,
    );
    await page.evaluate(() => document.querySelector("div")?.scrollBy(0, 10));
    await expect.poll(async () => (await menuBox(page))?.y).toBe(box.y - 10);
    await page.evaluate(() => document.querySelector("div")?.scrollBy(0, 200));
    await menuClosed(page);
  });

  test("stays usable when the page changes something harmless", async ({
    start,
    page,
    background,
  }) => {
    await start();
    await page.evaluate(() => {
      setInterval(() => document.body.classList.toggle("dark"), 20);
      setInterval(() => document.body.append(document.createElement("i")), 20);
    });
    await page.waitForTimeout(200);
    await clickOption(page);
    await chosenOnce(background);
  });

  test("gives up on a page that keeps tampering", async ({ start, page, background }) => {
    await start();
    await page.evaluate(() => {
      let isOn = false;
      setInterval(() => {
        isOn = !isOn;
        document.body.style.opacity = isOn ? "0.5" : "1";
      }, 50);
    });
    await menuClosed(page);
    await expect
      .poll(() => background.worker.evaluate(() => (globalThis as Scope).harness.tampered))
      .toBe(1);
    await page.getByLabel("Password").click();
    await page.waitForTimeout(300);
    expect(await menuBox(page)).toBeNull();
  });

  test("shows the page neither its content nor how many options there are", async ({
    start,
    page,
    background,
  }) => {
    await background.worker.evaluate(() => {
      Object.assign((globalThis as Scope).harness, { menu: true });
    });
    await start(
      `<script>
        const attach = Element.prototype.attachShadow;
        window.roots = [];
        Element.prototype.attachShadow = function (init) {
          const root = attach.call(this, { ...init, mode: "open" });
          roots.push(root);
          return root;
        };
      </script>${FORM}`,
    );
    const found = await page.evaluate(() => {
      const host = [...document.querySelectorAll("*")].find((it) => /^oriel-/.test(it.localName));
      const { roots } = window as unknown as { roots: unknown[] };
      return {
        ...{ roots: roots.length, shadow: host?.shadowRoot ?? null, frames: window.length },
        text: host?.textContent,
        html: document.documentElement.outerHTML.includes("jane"),
      };
    });
    expect(found).toEqual({ roots: 0, shadow: null, frames: 0, text: "", html: false });
    expect(await valuesOf(page)).toEqual(EMPTY);
  });
});
