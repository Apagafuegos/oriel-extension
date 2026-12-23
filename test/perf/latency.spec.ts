import type { BrowserContext, Frame, Page } from "@playwright/test";
import { firstOption, menuClosed, menuOpened } from "../e2e/support/menu.ts";
import { expect, PASSWORD, type Product, test } from "../e2e/support/product.ts";
import { until } from "../e2e/support/test.ts";
import { record } from "./report.ts";

// Latency budgets of the extension. The specs only measure and record; `report.ts` judges.

const ROUNDS = 60;
const HOST = "shop.pk.test";
/** The same form as in the popup list test, plus a plain button to leave the field. */
const FORM = `<!doctype html><title>Sign in</title><form>
  <input name="user" autocomplete="username">
  <input name="pass" type="password" autocomplete="current-password"></form>
  <button id="elsewhere" type="button">elsewhere</button>`;

const menuFrame = (page: Page): Frame | undefined =>
  page.frames().find((it) => !it.isDetached() && it.url().includes("menu.html"));
const waitForMenuFrame = (page: Page): Promise<Frame> =>
  until(
    async () => {
      const frame = menuFrame(page);
      if (frame === undefined) return undefined;
      // A frame that is being replaced still shows up for a moment, and cannot be used.
      return (await frame.evaluate(() => true).catch(() => false)) ? frame : undefined;
    },
    (it) => it !== undefined,
  ) as Promise<Frame>;

/** How many options the menu shows, looking into the extension frame. */
const optionCount = async (page: Page): Promise<number> =>
  (await menuFrame(page)
    ?.getByRole("option")
    .count()
    .catch(() => 0)) ?? 0;

/** Waits until the menu shows an option, polling often so that a round is not slowed down. */
const waitForOptions = (page: Page): Promise<number> =>
  until(
    () => optionCount(page),
    (it) => it > 0,
  );

/** The moment the page painted the menu's host element, in the page's time. */
async function watchVisible(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scope = globalThis as unknown as { perfVisible: number };
    scope.perfVisible = Number.NaN;
    const origin = performance.timeOrigin;
    const loop = () => {
      const shown = [...document.querySelectorAll("*")].some(
        (it) => /^oriel-[a-z]{8}$/.test(it.localName) && it.getBoundingClientRect().width > 0,
      );
      if (shown) scope.perfVisible = origin + performance.now();
      else requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
}

/** The moment the field got the focus, in the page's time. */
async function watchFocusin(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scope = globalThis as unknown as { perfFocusin: number };
    scope.perfFocusin = Number.NaN;
    document.querySelector("[name=user]")?.addEventListener(
      "focusin",
      (event) => {
        scope.perfFocusin = performance.timeOrigin + event.timeStamp;
      },
      { once: true, capture: true },
    );
  });
}

/** The moment the frame painted its first option, in the page's time. */
async function watchPainted(frame: Frame): Promise<void> {
  await frame.evaluate(() => {
    const scope = globalThis as unknown as { perfPainted: number };
    scope.perfPainted = Number.NaN;
    const origin = performance.timeOrigin;
    let seen = false;
    const loop = () => {
      if (seen) {
        scope.perfPainted = origin + performance.now();
        return;
      }
      seen = document.querySelector("[role=option]") !== null;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
}

const mark = (page: Page | Frame, name: string): Promise<number> =>
  page.evaluate(
    (key) => (globalThis as unknown as Record<string, number>)[key] ?? Number.NaN,
    name,
  );

interface MenuMarks {
  readonly focusin: number;
  readonly visible: number;
  readonly painted: number;
}

/** Times one focus from the `focusin` event to the menu showing its options. */
async function measureFocus(
  page: Page,
  frame: Frame,
  act: () => Promise<void>,
): Promise<MenuMarks> {
  await watchFocusin(page);
  await watchVisible(page);
  await watchPainted(frame);
  await act();
  const focusin = await until(() => mark(page, "perfFocusin"), Number.isFinite);
  const visible = await until(() => mark(page, "perfVisible"), Number.isFinite);
  const painted = await until(() => mark(frame, "perfPainted"), Number.isFinite);
  return { focusin, visible, painted };
}

/** What the browser does by itself after half a minute. Copied from the conditional test. */
async function suspend(context: BrowserContext, page: Page): Promise<void> {
  const devtools = await context.newCDPSession(page);
  const targets = async () => (await devtools.send("Target.getTargets")).targetInfos;
  const worker = (await targets()).find(({ type }) => type === "service_worker");
  if (worker === undefined) throw new Error("The background is not running");
  const { targetId } = worker;
  await devtools.send("Target.closeTarget", { targetId });
  await until(targets, (all) => !all.some((it) => it.targetId === targetId));
}

/** A vault that is unlocked and has access to all sites, ready for every test. */
async function prepare(product: Product): Promise<void> {
  await product.send("session/unlock", { password: PASSWORD });
  await product.allowSites();
}

test("popup first paint", async ({ product, page }) => {
  await prepare(product);
  for (let index = 0; index < 20; index++) {
    await product.saveLogin(`Login ${index}`, `https://${HOST}`);
  }
  const samples: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    // A hidden tab does not paint, so the popup has to be the one in front.
    await page.bringToFront();
    // About blank in between, so that the popup really is a fresh document.
    await page.goto("about:blank");
    await page.goto(`${product.baseUrl}popup.html`);
    const paint = await until(
      () =>
        page.evaluate(() => {
          const entry = performance
            .getEntriesByType("paint")
            .find((it) => it.name === "first-contentful-paint");
          return entry?.startTime ?? Number.NaN;
        }),
      Number.isFinite,
    );
    samples.push(paint);
  }
  record({
    name: "popup first paint",
    unit: "ms",
    limit: 120,
    minSamples: ROUNDS,
    samples,
  });
});

test("focus to menu, first in a page", async ({ product, page, pages, url }) => {
  await prepare(product);
  await product.saveLogin("Shop", `https://${HOST}`);
  pages.set(`${HOST}/`, FORM);
  // A tab in the back throttles animation frames, which the menu needs.
  await page.bringToFront();
  const samples: number[] = [];
  const visible: number[] = [];
  const painted: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    await page.goto("about:blank");
    await page.goto(url(HOST, "/"));
    // The extension prepares an empty menu frame while the page is idle.
    await page.waitForTimeout(700);
    const frame = await waitForMenuFrame(page);
    const marks = await measureFocus(page, frame, () => page.locator("[name=user]").click());
    samples.push(Math.max(marks.visible, marks.painted) - marks.focusin);
    visible.push(marks.visible - marks.focusin);
    painted.push(marks.painted - marks.focusin);
    expect(await optionCount(page)).toBe(1);
  }
  record({
    name: "focus to menu, first in a page",
    unit: "ms",
    limit: 50,
    minSamples: ROUNDS,
    samples,
    stages: { "element visible": visible, "options painted": painted },
  });
});

test("focus to menu, warm", async ({ product, page, pages, url }) => {
  await prepare(product);
  await product.saveLogin("Shop", `https://${HOST}`);
  pages.set(`${HOST}/`, FORM);
  // A tab in the back throttles animation frames, which the menu needs.
  await page.bringToFront();
  const samples: number[] = [];
  const visible: number[] = [];
  const painted: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    await page.goto("about:blank");
    await page.goto(url(HOST, "/"));
    // Open once, so that the second focus has to use a freshly prepared frame.
    const old = await waitForMenuFrame(page);
    await page.locator("[name=user]").click();
    await waitForOptions(page);
    // A plain button is no field, so the menu closes and a new spare frame is prepared.
    await page.locator("#elsewhere").focus();
    await menuClosed(page);
    // The driver hears a little later that the old frame is gone.
    await until(async () => old.isDetached(), Boolean);
    const frame = await waitForMenuFrame(page);
    const marks = await measureFocus(page, frame, () => page.locator("[name=user]").click());
    samples.push(Math.max(marks.visible, marks.painted) - marks.focusin);
    visible.push(marks.visible - marks.focusin);
    painted.push(marks.painted - marks.focusin);
    expect(await optionCount(page)).toBe(1);
  }
  record({
    name: "focus to menu, warm",
    unit: "ms",
    limit: 50,
    minSamples: ROUNDS,
    samples,
    stages: { "element visible": visible, "options painted": painted },
  });
});

test("choice to filled", async ({ product, page, pages, url }) => {
  await prepare(product);
  await product.saveLogin("Shop", `https://${HOST}`);
  pages.set(`${HOST}/`, FORM);
  // A tab in the back throttles animation frames, which the menu needs.
  await page.bringToFront();
  const samples: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    await page.goto("about:blank");
    await page.goto(url(HOST, "/"));
    await waitForMenuFrame(page);
    await page.locator("[name=user]").click();
    await waitForOptions(page);
    const frame = await waitForMenuFrame(page);
    // The menu ignores choices until the user had the time to see it.
    await page.waitForTimeout(700);
    // The frame posts the click time to the page, so it survives the closing menu.
    await frame.evaluate(() => {
      addEventListener(
        "click",
        (event) => {
          parent.postMessage({ perfClick: performance.timeOrigin + event.timeStamp }, "*");
        },
        { capture: true, once: true },
      );
    });
    await page.evaluate(() => {
      const scope = globalThis as unknown as { perfClick: number; perfInputs: number[] };
      scope.perfClick = Number.NaN;
      scope.perfInputs = [];
      addEventListener("message", (event) => {
        const data = event.data as { perfClick?: unknown } | null;
        if (typeof data?.perfClick === "number") scope.perfClick = data.perfClick;
      });
      for (const field of document.querySelectorAll("[name=user],[name=pass]")) {
        field.addEventListener(
          "input",
          (event) => scope.perfInputs.push(performance.timeOrigin + event.timeStamp),
          { capture: true },
        );
      }
    });
    const { x, y } = firstOption(await menuOpened(page));
    // Leaving first, so that the pointer really enters the menu and the gate arms again.
    await page.mouse.move(0, 0);
    await page.mouse.move(x, y, { steps: 10 });
    // Moving in re-arms the menu, and the arming delay is not part of the budget.
    await page.waitForTimeout(500);
    await page.mouse.click(x, y);
    const inputs = await until(
      () => page.evaluate(() => (globalThis as unknown as { perfInputs: number[] }).perfInputs),
      (it) => it.length >= 2,
    );
    const clicked = await until(() => mark(page, "perfClick"), Number.isFinite);
    samples.push(Math.max(...inputs) - clicked);
    await expect(page.locator("[name=user]")).toHaveValue("jane");
    await expect(page.locator("[name=pass]")).toHaveValue("canary-password");
  }
  record({
    name: "choice to filled",
    unit: "ms",
    limit: 35,
    minSamples: ROUNDS,
    samples,
  });
});

test("session restore", async ({ product, page, pages, url, context }) => {
  await prepare(product);
  await product.saveLogin("Shop", `https://${HOST}`);
  pages.set(`${HOST}/`, FORM);
  // A tab in the back throttles animation frames, which the menu needs.
  await page.bringToFront();
  const samples: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    await page.goto("about:blank");
    await page.goto(url(HOST, "/"));
    await page.waitForTimeout(700);
    await suspend(context, page);
    const frame = await waitForMenuFrame(page);
    const marks = await measureFocus(page, frame, () => page.locator("[name=user]").click());
    samples.push(Math.max(marks.visible, marks.painted) - marks.focusin);
    expect(await optionCount(page)).toBe(1);
  }
  record({
    name: "session restore",
    unit: "ms",
    limit: 250,
    minSamples: ROUNDS,
    samples,
  });
});
