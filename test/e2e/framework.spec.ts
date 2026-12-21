import { join } from "node:path";
import type { Page } from "@playwright/test";
import { build } from "vite";
import { REPO_ROOT } from "../corpus/load.ts";
import type { PageResult } from "../corpus/score.ts";
import {
  FRAMEWORKS,
  type Framework,
  type RouteExpectation,
} from "../fixtures/framework/contract.ts";
import { frameworkPage } from "./support/frameworks.ts";
import { type Background, expect, test as extensionTest } from "./support/test.ts";

// Fills applications of six frameworks and compares what the application itself sent afterwards.

const load = async (framework: Framework): Promise<readonly RouteExpectation[]> =>
  (await import(`../fixtures/framework/${framework}/expect.ts`)).default;
const routes = Object.fromEntries(
  await Promise.all(FRAMEWORKS.map(async (it) => [it, await load(it)] as const)),
) as Readonly<Record<Framework, readonly RouteExpectation[]>>;

/** The classifier as a script. It takes the place of the extension, whose world tests cannot enter. */
async function evaluator(): Promise<string> {
  const result = await build({
    ...{ configFile: false, logLevel: "error", resolve: { alias: { "@": REPO_ROOT } } },
    build: {
      write: false,
      lib: {
        entry: join(REPO_ROOT, "test/corpus/evaluate.ts"),
        ...{ formats: ["iife"], name: "pkCorpus" },
      },
    },
  });
  const [output] = Array.isArray(result) ? result : [result];
  if (output === undefined || !("output" in output)) throw new Error("No bundle");
  return output.output[0].code;
}

const test = extensionTest.extend<
  object,
  { evaluate: string; app: (framework: Framework) => ReturnType<typeof frameworkPage> }
>({
  evaluate: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names from this pattern.
    async ({}, use) => use(await evaluator()),
    { scope: "worker" },
  ],
  app: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names from this pattern.
    async ({}, use) => {
      const pages = new Map<Framework, ReturnType<typeof frameworkPage>>();
      await use((framework) => {
        const page = pages.get(framework) ?? frameworkPage(framework);
        pages.set(framework, page);
        return page;
      });
    },
    { scope: "worker" },
  ],
});

const COUNT = "[...document.querySelectorAll('input')].length";
/** Remembers shadow roots, because a test cannot look into closed ones. */
const rememberRoots = (page: Page, mode?: ShadowRootMode) =>
  page.addInitScript((forced) => {
    const roots: ShadowRoot[] = [];
    Object.assign(window, { roots });
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      const root = attach.call(this, forced === undefined ? init : { ...init, mode: forced });
      roots.push(root);
      return root;
    };
  }, mode);
/** Applications render some time after the page has loaded. Until then, Tab would lead nowhere. */
const HAS_INPUT = "[document, ...window.roots].some((it) => it.querySelector('input') !== null)";
/** Goes to the first field like a user without a mouse, which also works in closed shadow roots. */
async function enterForm(page: Page, background: Background, route: string): Promise<void> {
  if (route === "dialog") {
    expect(await page.evaluate(COUNT), "The dialog is closed at first").toBe(0);
    await page.getByRole("button").click();
  }
  await page.waitForFunction(HAS_INPUT);
  // The page renders the form anew after 200 ms.
  if (route === "delayed") await page.waitForTimeout(400);
  await page.keyboard.press("Tab");
  await background.focusedOn(new URL(page.url()).origin);
}

for (const framework of FRAMEWORKS) {
  test.describe(framework, () => {
    for (const { id, route, lang, fields, intent, submitState } of routes[framework]) {
      const path = `/${framework}/${route}`;

      test(`${id} sends what the extension filled in`, async ({
        pages,
        url,
        page,
        background,
        app,
      }) => {
        const errors: string[] = [];
        page.on("pageerror", ({ message }) => errors.push(message));
        await rememberRoots(page);
        pages.set(`shop.pk.test${path}`, (await app(framework))(lang));
        await page.goto(url("shop.pk.test", path));
        await enterForm(page, background, route);
        const item = route === "formatted" ? "card" : "login";
        expect(await background.fill(item)).toMatchObject({
          ...{ status: "done", filled: Object.values(fields).filter((it) => it !== "mustNotFill") },
          ...{ skipped: [], failed: [] },
        });
        // The extension gave the focus back, so Enter sends the form.
        await page.keyboard.press("Enter");
        await expect.poll(() => page.evaluate(() => window.submitted)).toEqual(submitState);
        expect(errors).toEqual([]);
      });

      test(`${id} is understood`, async ({ pages, url, page, background, app, evaluate }) => {
        // Closed roots are open here, because only extensions can look into them.
        await rememberRoots(page, "open");
        pages.set(`shop.pk.test${path}`, (await app(framework))(lang));
        await page.goto(url("shop.pk.test", path));
        await enterForm(page, background, route);
        await page.addScriptTag({ content: evaluate });
        const found = await page.evaluate(
          (selectors) =>
            (
              globalThis as unknown as {
                evaluatePage(selectors: readonly string[], ignore: boolean): PageResult;
              }
            ).evaluatePage(selectors, false),
          Object.keys(fields),
        );
        expect(
          Object.fromEntries(found.fields.map((it) => [it.selector, it.kind ?? "mustNotFill"])),
        ).toEqual(fields);
        expect(new Set(found.fields.map((it) => it.intent))).toEqual(new Set([intent]));
      });
    }
  });
}
