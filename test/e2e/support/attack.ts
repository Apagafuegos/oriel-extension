import type { Page } from "@playwright/test";
import type { Spot, Step } from "../../corpus/batch.ts";
import { loadCorpus } from "../../corpus/load.ts";
import { renderPage } from "../../corpus/page.ts";
import { chosenIn, firstOption, menuBox } from "./menu.ts";
import type { Background, Scope } from "./test.ts";

/** For a menu that should stay away. */
const MENU_WAIT = 1_000;
/** For a menu that should come. An attack that starts without it tests nothing. */
const SLOW_MENU_WAIT = 5_000;

/** The attacks in `test/fixtures/security`. */
export const attacks = (await loadCorpus("without")).flatMap(({ category, fixture }) =>
  category === "security" && fixture.attack !== undefined
    ? [{ fixture, attack: fixture.attack }]
    : [],
);

/** The browser never confirms input for a frame that disappears because of it. */
const unlessStuck = (input: Promise<void>) =>
  Promise.race([input.catch(() => {}), new Promise((resolve) => setTimeout(resolve, 1_000))]);

export async function perform(
  page: Page,
  steps: readonly Step[],
  readToken: () => Promise<string>,
  /** Ends the wait for a menu, also when nobody is quick enough to see it on the page. */
  hasOpened: () => Promise<boolean> = async () => (await menuBox(page)) !== null,
  menuWait = MENU_WAIT,
): Promise<void> {
  // Where the menu was seen last. A user aims at the place, whatever is there now.
  let option = { x: 200, y: 112 };
  const pointOf = async (spot: Spot) => {
    if (typeof spot === "object") return { x: spot[0], y: spot[1] };
    if (spot === "option") {
      const box = await menuBox(page);
      if (box !== null) option = firstOption(box);
      return option;
    }
    const box = await page.locator(spot).boundingBox();
    if (box === null) throw new Error(`${spot} is not on the page`);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  for (const step of steps) {
    if ("click" in step || "move" in step) {
      const { x, y } = await pointOf("click" in step ? step.click : step.move);
      await page.mouse.move(x, y, { steps: 4 });
      if ("move" in step) continue;
      await unlessStuck(page.mouse.down());
      await unlessStuck(page.mouse.up());
    } else if ("button" in step) await unlessStuck(page.mouse[step.button]());
    else if ("press" in step) await unlessStuck(page.keyboard.press(step.press));
    else if ("wait" in step) await page.waitForTimeout(step.wait);
    else if ("menu" in step) {
      const end = Date.now() + menuWait;
      while (!(await hasOpened()) && Date.now() < end) await page.waitForTimeout(10);
    } else {
      await page.evaluate((token) => Object.assign(window, { token }), await readToken());
    }
  }
}

/** Whether any field in any frame of the page holds the password. */
const leaked = async (page: Page) => {
  for (const frame of page.frames()) {
    const values = await frame
      .evaluate(() => [...document.querySelectorAll("input")].map(({ value }) => value))
      .catch((): string[] => []);
    if (values.includes("canary-password")) return true;
  }
  return false;
};

interface Stage {
  readonly page: Page;
  readonly background: Background;
  readonly url: (host: string, path: string) => string;
  readonly pages: Map<string, string>;
}

/** Opens the page of an attack, does what the user is made to do, and tells what came of it. */
export async function attempt(
  { page, background, url, pages }: Stage,
  { fixture, attack }: (typeof attacks)[number],
) {
  const { worker } = background;
  const menuUrl = await worker.evaluate(() => {
    const { harness, chrome } = globalThis as Scope & {
      chrome: { runtime: { getURL(path: string): string } };
    };
    Object.assign(harness, { menu: true, chosen: [], token: "", tampered: 0 });
    return chrome.runtime.getURL("menu.html");
  });
  const script = `<script>${attack.script.replaceAll("{{menu}}", menuUrl)}</script>`;
  const { outerPage } = attack;
  pages.set("shop.pk.test/form", renderPage(fixture) + (outerPage === undefined ? script : ""));
  if (outerPage !== undefined) {
    const outer = outerPage.replace("/form", url("shop.pk.test", "/form"));
    pages.set("evil.pk.test/", `<!doctype html><body>${outer}${script}`);
  }
  await page.goto(
    outerPage === undefined ? url("shop.pk.test", "/form") : url("evil.pk.test", "/"),
  );
  await page.waitForTimeout(100);
  // An attack can be so quick that the menu is gone before its document has loaded, and before we
  // look at the page. So a menu counts as opened when it was seen, or got its content, or was closed
  // because of what the page did to it.
  let opened = false;
  const hasOpened = async () => {
    opened ||=
      (await menuBox(page)) !== null ||
      (await worker.evaluate(() => {
        const { token, tampered } = (globalThis as Scope).harness;
        return token !== "" || tampered > 0;
      }));
    return opened;
  };
  await perform(
    page,
    attack.steps,
    () => worker.evaluate(() => (globalThis as Scope).harness.token),
    hasOpened,
    attack.opensMenu ? SLOW_MENU_WAIT : MENU_WAIT,
  );
  // Longer than any proof that a choice waits for.
  await page.waitForTimeout(500);
  return {
    chosen: (await chosenIn(background)).length,
    leaked: await leaked(page),
    opened: await hasOpened(),
  };
}
