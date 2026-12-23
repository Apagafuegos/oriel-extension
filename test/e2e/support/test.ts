import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BrowserContext, test as base, chromium, type Worker } from "@playwright/test";
import { HOST_RULES, startServer, type TestServer } from "../../corpus/server.ts";
import type { Harness } from "../extension/background.ts";
import { buildExtension, type Variant } from "./build.ts";

type Scope = typeof globalThis & { harness: Harness };
/** Controls the background of the test extension. */
export interface Background {
  readonly worker: Worker;
  /** Runs `item` against the document whose field had the focus last, and waits for the end. */
  fill(item: string): Promise<Harness["outcome"]>;
  /** Waits until a field on `origin` was reported. */
  focusedOn(origin: string): Promise<void>;
}

interface TestFixtures {
  /** HTML by `host/path`. A test fills it before it opens a page. */
  pages: Map<string, string>;
  /** Address of a page. */
  url: TestServer["url"];
  background: Background;
  /** Where the browser keeps everything about its user. */
  profile: string;
  /** Starts the browser with an extension from a directory. */
  launch: (extension: string) => Promise<BrowserContext>;
}
interface WorkerFixtures {
  variant: Variant;
  extension: string;
  server: { readonly server: TestServer; pages: Map<string, string> };
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  variant: ["protected", { scope: "worker", option: true }],
  extension: [
    async ({ variant }, use) => {
      const directory = await buildExtension(variant);
      await use(directory);
      await rm(directory, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
  server: [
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
  pages: async ({ server }, use) => {
    server.pages = new Map();
    await use(server.pages);
  },
  url: async ({ server }, use) => use(server.server.url),
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names from this pattern.
  profile: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), "oriel-e2e-profile-"));
    await use(directory);
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  },
  launch: async ({ profile }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (extension) => {
      const context = await chromium.launchPersistentContext(profile, {
        // The headless shell has no extensions.
        channel: "chromium",
        // Real users have the back/forward cache, which keeps documents alive after they are left.
        ignoreDefaultArgs: ["--disable-back-forward-cache"],
        args: [
          ...HOST_RULES,
          ...[`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
        ],
      });
      contexts.push(context);
      return context;
    });
    for (const context of contexts) await context.close();
  },
  context: async ({ extension, launch }, use) => use(await launch(extension)),
  page: async ({ context }, use) => use(context.pages()[0] ?? (await context.newPage())),
  background: async ({ context }, use) => use(await connect(context)),
});

async function connect(context: BrowserContext): Promise<Background> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  return {
    worker,
    async fill(item) {
      await worker.evaluate((it) => (globalThis as Scope).harness.start(it), item);
      return outcomeOf(worker);
    },
    async focusedOn(origin) {
      await until(
        () => worker.evaluate(() => (globalThis as Scope).harness.focused().origin),
        (it) => it === origin,
      );
    },
  };
}

/** Repeats `read` until its result fits. */
export async function until<T>(read: () => Promise<T>, fits: (it: T) => boolean): Promise<T> {
  const end = Date.now() + 12_000;
  while (true) {
    const it = await read();
    if (fits(it)) return it;
    if (Date.now() > end) throw new Error(`Still ${JSON.stringify(it)}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
/**
 * For input that makes its own frame or window disappear. The browser never confirms it or reports
 * an error, so a test has to look at what came of it.
 */
export const unlessStuck = (input: Promise<void>): Promise<unknown> =>
  Promise.race([input.catch(() => {}), new Promise((resolve) => setTimeout(resolve, 1_000))]);
export const outcomeOf = (worker: Worker) =>
  until(
    () => worker.evaluate(() => (globalThis as Scope).harness.outcome),
    (it) => it !== null,
  );
export { expect } from "@playwright/test";
export type { Scope };
