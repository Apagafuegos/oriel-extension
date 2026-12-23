import type { BrowserContext, Page } from "@playwright/test";
import { menuClosed, menuOpened } from "../e2e/support/menu.ts";
import { expect, PASSWORD, type Product, test } from "../e2e/support/product.ts";
import { until } from "../e2e/support/test.ts";
import { record } from "./report.ts";

// Main-thread and memory budgets of the extension, next to the latency ones. The specs only
// measure and record; `report.ts` judges.

const HOST = "shop.pk.test";
const ROUNDS = 50;
/** Heap numbers are stable between collections, so a handful of rounds is enough. */
const HEAP_ROUNDS = 5;
/** The top document plus ten frames is where the heap of one page is spread over. */
const FRAMES = 10;
const FORM = `<!doctype html><title>Sign in</title><form>
  <input name="user" autocomplete="username">
  <input name="pass" type="password" autocomplete="current-password"></form>`;

/** A login form with a storm of 50 DOM changes every 10 ms beside it and inside it. */
const STORM = `<!doctype html><title>Sign in</title><form id="form">
  <input name="user" autocomplete="username">
  <input name="pass" type="password" autocomplete="current-password"><div id="inside"></div></form>
  <div id="beside"></div>
  <script>
    const holders = [document.getElementById("beside"), document.getElementById("inside")];
    const texts = [[], []], boxes = [[], []];
    holders.forEach((holder, h) => {
      for (let i = 0; i < 50; i++) {
        const node = document.createTextNode("x");
        holder.append(node); texts[h].push(node);
        const box = document.createElement("span");
        box.className = "c0"; holder.append(box); boxes[h].push(box);
      }
    });
    let n = 0;
    globalThis.mutations = 0; globalThis.longest = 0; globalThis.from = 0;
    new MutationObserver((records) => { globalThis.mutations += records.length; })
      .observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        if (entry.startTime >= globalThis.from) globalThis.longest = Math.max(globalThis.longest, entry.duration);
    }).observe({ entryTypes: ["longtask"] });
    setInterval(() => {
      for (let i = 0; i < 50; i++) {
        const holder = holders[i % 2], kind = (i >> 1) % 4;
        if (kind === 0) texts[i % 2][i].data = String(n++);
        else if (kind === 1) boxes[i % 2][i].className = "c" + (n++ & 1);
        else if (kind === 2) holder.append(document.createElement("i"));
        else {
          const last = holder.lastElementChild;
          if (last && last.localName === "i") last.remove();
          else holder.append(document.createElement("i"));
        }
      }
    }, 10);
  </script>`;

/** Ten same-origin frames that each hold the login form. */
const FRAMES_PAGE = `<!doctype html><title>Frames</title>${Array.from(
  { length: FRAMES },
  (_, index) => `<iframe src="/frame?i=${index}"></iframe>`,
).join("")}`;

/** A page whose own script adds and removes the login form, and keeps nothing else. */
const SPA = `<!doctype html><title>App</title><div id="app"></div>
  <script>
    const app = document.getElementById("app");
    const LOGIN = '<form><input name="user" autocomplete="username"><input name="pass" type="password" autocomplete="current-password"></form>';
    globalThis.openForm = () => { app.innerHTML = LOGIN; };
    globalThis.closeForm = () => { app.replaceChildren(); };
  </script>`;

type Devtools = Awaited<ReturnType<BrowserContext["newCDPSession"]>>;

/** A vault that is unlocked and has access to all sites, ready for every test. */
async function prepare(product: Product): Promise<void> {
  await product.send("session/unlock", { password: PASSWORD });
  await product.allowSites();
}

/** Whether any document of the page holds a menu element, which proves the content script runs. */
async function anyHostElement(page: Page): Promise<boolean> {
  for (const frame of page.frames()) {
    if (frame.isDetached()) continue;
    const found = await frame
      .evaluate(() =>
        [...document.querySelectorAll("*")].some((it) => /^oriel-[a-z]{8}$/.test(it.localName)),
      )
      .catch(() => false);
    if (found) return true;
  }
  return false;
}

/** A fresh page in front, so that it paints and its frames load. */
async function openPage(context: BrowserContext, address: string): Promise<Page> {
  const page = await context.newPage();
  await page.bringToFront();
  await page.goto(address);
  return page;
}

/** The heap of the renderer, after two collections, so that garbage does not count. */
async function rendererHeap(devtools: Devtools): Promise<number> {
  await devtools.send("HeapProfiler.collectGarbage");
  await devtools.send("HeapProfiler.collectGarbage");
  return (await devtools.send("Runtime.getHeapUsage")).usedSize;
}

/**
 * What is alive in the renderer, in bytes. Machine code is apart, because the browser compiles
 * functions that run often. That goes on for a while and then stops, and is not what a leak is.
 */
async function retained(devtools: Devtools): Promise<{ objects: number; code: number }> {
  const chunks: string[] = [];
  const onChunk = ({ chunk }: { chunk: string }) => void chunks.push(chunk);
  devtools.on("HeapProfiler.addHeapSnapshotChunk", onChunk);
  await devtools.send("HeapProfiler.collectGarbage");
  await devtools.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  devtools.off("HeapProfiler.addHeapSnapshotChunk", onChunk);
  const { snapshot, nodes } = JSON.parse(chunks.join("")) as {
    snapshot: { meta: { node_fields: string[]; node_types: [string[]] } };
    nodes: number[];
  };
  const { node_fields: fields, node_types: types } = snapshot.meta;
  const code = types[0].indexOf("code");
  const size = fields.indexOf("self_size");
  const sums = { objects: 0, code: 0 };
  for (let at = 0; at < nodes.length; at += fields.length) {
    sums[nodes[at] === code ? "code" : "objects"] += nodes[at + size] ?? 0;
  }
  return sums;
}

const stormState = (page: Page, clear = false): Promise<{ mutations: number; longest: number }> =>
  page.evaluate((reset) => {
    const scope = globalThis as unknown as { mutations: number; longest: number; from: number };
    const value = { mutations: scope.mutations, longest: scope.longest };
    if (reset) {
      scope.mutations = 0;
      scope.longest = 0;
      scope.from = performance.now();
    }
    return value;
  }, clear);

interface CpuNode {
  readonly id: number;
  readonly callFrame: { readonly url: string };
  readonly children?: readonly number[];
}
interface CpuProfile {
  readonly nodes: readonly CpuNode[];
  readonly startTime: number;
  readonly endTime: number;
  readonly samples?: readonly number[];
  readonly timeDeltas?: readonly number[];
}

/**
 * How much of the profile the extension spent, in percent. The parent chain of every sample counts,
 * so that native code called by the extension is attributed to it as well.
 */
function extensionShare(profile: CpuProfile): number {
  const total = profile.endTime - profile.startTime;
  if (total <= 0) throw new Error("The profiler returned an empty profile");
  const byId = new Map<number, CpuNode>(profile.nodes.map((it) => [it.id, it] as const));
  const parentOf = new Map<number, number>();
  for (const node of profile.nodes) {
    for (const child of node.children ?? []) parentOf.set(child, node.id);
  }
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  let extension = 0;
  for (let index = 0; index < Math.min(samples.length, deltas.length); index++) {
    const id = samples[index];
    const delta = deltas[index];
    if (id === undefined || delta === undefined) continue;
    let current: number | undefined = id;
    while (current !== undefined) {
      const node = byId.get(current);
      if (node === undefined) break;
      if (node.callFrame.url.startsWith("chrome-extension://")) {
        extension += delta;
        break;
      }
      current = parentOf.get(current);
    }
  }
  return (extension / total) * 100;
}

/** Talks to the service worker through a non-flat session, which Playwright does not expose. */
function backgroundSession(devtools: Devtools, sessionId: string) {
  type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };
  let next = 1;
  const pending = new Map<number, Pending>();
  devtools.on("Target.receivedMessageFromTarget", ({ sessionId: from, message }) => {
    if (from !== sessionId) return;
    const reply = JSON.parse(message) as {
      id?: number;
      result?: unknown;
      error?: { message?: string };
    };
    if (typeof reply.id !== "number") return;
    const entry = pending.get(reply.id);
    if (entry === undefined) return;
    pending.delete(reply.id);
    if (reply.error === undefined) entry.resolve(reply.result);
    else entry.reject(new Error(reply.error.message ?? "The background answered with an error"));
  });
  const send = <T>(method: string, params: object = {}): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = next++;
      pending.set(id, { resolve: (value) => resolve(value as T), reject });
      devtools
        .send("Target.sendMessageToTarget", {
          sessionId,
          message: JSON.stringify({ id, method, params }),
        })
        .catch(reject);
    });
  return { send };
}

/** Bytes of all WebAssembly memories, which `Runtime.getHeapUsage` leaves out. */
async function moduleMemory({ send }: ReturnType<typeof backgroundSession>): Promise<number> {
  type Remote = { result: { objectId?: string; value?: unknown } };
  const { result } = await send<Remote>("Runtime.evaluate", {
    expression: "WebAssembly.Memory.prototype",
  });
  const { objects } = await send<{ objects: { objectId: string } }>("Runtime.queryObjects", {
    prototypeObjectId: result.objectId,
  });
  const sum = await send<Remote>("Runtime.callFunctionOn", {
    ...{ objectId: objects.objectId, returnByValue: true },
    functionDeclaration:
      "function () { return this.reduce((n, it) => n + it.buffer.byteLength, 0); }",
  });
  const bytes = sum.result.value;
  if (typeof bytes !== "number" || bytes === 0)
    throw new Error("Found no module in the background");
  return bytes;
}

test("mutation storm", async ({ product, page, pages, url, context }) => {
  await prepare(product);
  await product.saveLogin("Shop", `https://${HOST}`);
  pages.set(`${HOST}/`, STORM);
  await page.bringToFront();
  await page.goto(url(HOST, "/"));
  await page.waitForTimeout(700);
  // The form is in use: a real click opens the menu, and Escape closes it again.
  await page.locator("[name=user]").click();
  await menuOpened(page);
  await page.keyboard.press("Escape");
  await menuClosed(page);
  const devtools = await context.newCDPSession(page);
  await devtools.send("Profiler.enable");
  await devtools.send("Profiler.setSamplingInterval", { interval: 200 });
  const shares: number[] = [],
    longest: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    // The extension stops watching a form 30 seconds after the last key or click in it.
    await page.keyboard.press("Shift");
    await stormState(page, true);
    await devtools.send("Profiler.start");
    await page.waitForTimeout(1_000);
    const { profile } = await devtools.send("Profiler.stop");
    const storm = await stormState(page);
    // A storm that is too weak would make the share meaningless, so it is a broken sample.
    if (storm.mutations < 4_500) {
      throw new Error(`Only ${storm.mutations} mutations in second ${round}`);
    }
    const share = extensionShare(profile);
    // Then it was not watching, and the sample says nothing.
    if (share === 0) throw new Error(`The extension did nothing in second ${round}`);
    shares.push(share);
    longest.push(storm.longest);
  }
  record({
    name: "mutation storm, share of main thread",
    unit: "%",
    limit: 2,
    minSamples: ROUNDS,
    samples: shares,
  });
  record({
    name: "mutation storm, longest task",
    unit: "ms",
    limit: 50,
    minSamples: ROUNDS,
    samples: longest,
  });
});

test("heap per frame", async ({ product, pages, url, context }) => {
  // Site access is what registers the content script, so the page is measured before that as the
  // "without" case, and again after it as the "with" case.
  await product.send("session/unlock", { password: PASSWORD });
  pages.set(`${HOST}/frame`, FORM);
  pages.set(`${HOST}/`, FRAMES_PAGE);
  const without: number[] = [];
  for (let round = 0; round < HEAP_ROUNDS; round++) {
    const fresh = await openPage(context, url(HOST, "/"));
    await expect(fresh.locator("iframe")).toHaveCount(FRAMES);
    await fresh.waitForTimeout(1_000);
    if (await anyHostElement(fresh)) throw new Error("A content script ran without site access");
    const devtools = await context.newCDPSession(fresh);
    without.push(await rendererHeap(devtools));
    await devtools.detach();
    await fresh.close();
  }
  await product.allowSites();
  const withScript: number[] = [];
  for (let round = 0; round < HEAP_ROUNDS; round++) {
    const fresh = await openPage(context, url(HOST, "/"));
    await expect(fresh.locator("iframe")).toHaveCount(FRAMES);
    // The content script really runs: one of the documents prepared a menu element.
    await until(
      () => anyHostElement(fresh),
      (it) => it,
    );
    await fresh.waitForTimeout(1_000);
    const devtools = await context.newCDPSession(fresh);
    withScript.push(await rendererHeap(devtools));
    await devtools.detach();
    await fresh.close();
  }
  const samples = withScript.map(
    (it, index) => (it - (without[index] ?? Number.NaN)) / (FRAMES + 1) / (1024 * 1024),
  );
  record({ name: "heap per frame", unit: "MB", limit: 2, minSamples: HEAP_ROUNDS, samples });
});

test("heap growth after 200 openings", async ({ product, page, pages, url, context }) => {
  test.setTimeout(300_000);
  await prepare(product);
  await product.saveLogin("Shop", `https://${HOST}`);
  pages.set(`${HOST}/`, SPA);
  await page.bringToFront();
  await page.goto(url(HOST, "/"));
  const devtools = await context.newCDPSession(page);
  await devtools.send("Performance.enable");
  const listeners = async (): Promise<number> =>
    (await devtools.send("Performance.getMetrics")).metrics.find(
      (it) => it.name === "JSEventListeners",
    )?.value ?? Number.NaN;
  const cycle = async (): Promise<void> => {
    await page.evaluate(() => (globalThis as unknown as { openForm(): void }).openForm());
    await page.locator("[name=user]").click();
    await menuOpened(page);
    await page.evaluate(() => (globalThis as unknown as { closeForm(): void }).closeForm());
    await menuClosed(page);
  };
  for (let round = 0; round < 20; round++) await cycle();
  const before = await retained(devtools);
  const beforeListeners = await listeners();
  for (let round = 0; round < 200; round++) await cycle();
  const after = await retained(devtools);
  const afterListeners = await listeners();
  // Listeners that pile up would make the growth meaningless, so this is a broken sample.
  if (afterListeners - beforeListeners > 5) {
    throw new Error(`JSEventListeners grew from ${beforeListeners} to ${afterListeners}`);
  }
  record({
    name: "heap growth after 200 openings",
    unit: "KB",
    limit: 200,
    minSamples: 1,
    samples: [(after.objects - before.objects) / 1024],
    stages: { "machine code, not counted": [(after.code - before.code) / 1024] },
  });
});

/** Attaches to the background that runs now. */
async function attachBackground(devtools: Devtools) {
  const { targetInfos } = await devtools.send("Target.getTargets");
  const worker = targetInfos.find((it) => it.type === "service_worker");
  if (worker === undefined) throw new Error("The background is not running");
  const { targetId } = worker;
  const { sessionId } = await devtools.send("Target.attachToTarget", { targetId, flatten: false });
  return { targetId, session: backgroundSession(devtools, sessionId) };
}

async function recordBackground(
  name: string,
  page: Page,
  { send }: ReturnType<typeof backgroundSession>,
): Promise<void> {
  const MB = 1024 * 1024;
  const objects: number[] = [];
  const buffers: number[] = [];
  const modules: number[] = [];
  for (let round = 0; round < HEAP_ROUNDS; round++) {
    if (round > 0) await page.waitForTimeout(1_000);
    await send("HeapProfiler.collectGarbage");
    const usage = await send<{ usedSize: number; backingStorageSize?: number }>(
      "Runtime.getHeapUsage",
    );
    objects.push(usage.usedSize / MB);
    buffers.push((usage.backingStorageSize ?? 0) / MB);
    modules.push((await moduleMemory({ send })) / MB);
  }
  record({
    ...{ name, unit: "MB", limit: 60, minSamples: HEAP_ROUNDS },
    samples: objects.map((it, at) => it + (buffers[at] ?? 0) + (modules[at] ?? 0)),
    stages: { objects, buffers, "WebAssembly memory": modules },
  });
}

test("background heap with 5,000 items", async ({ product, page, context }) => {
  test.setTimeout(900_000);
  await prepare(product);
  const ITEMS = 5_000;
  const BATCH = 50;
  for (let index = 0; index < ITEMS; index += BATCH) {
    await Promise.all(
      Array.from({ length: BATCH }, (_, offset) =>
        product.saveLogin(`Login ${index + offset}`, `https://${HOST}`),
      ),
    );
  }
  // The background decrypts the whole list for a search and keeps it.
  const search = () => product.send("items/search", { query: "", offset: 0, limit: 50 });
  await search();
  const devtools = await context.newCDPSession(page);
  const first = await attachBackground(devtools);
  // Checking the master password takes 64 MB, in a copy of the module that has to be gone by now.
  await recordBackground("background heap, password just checked", page, first.session);

  // The browser suspends the background when it has nothing to do for half a minute.
  await devtools.send("Target.closeTarget", { targetId: first.targetId });
  await until(
    async () => (await devtools.send("Target.getTargets")).targetInfos,
    (all) => !all.some((it) => it.targetId === first.targetId),
  );
  expect((await search()).items.length).toBe(50);
  const second = await attachBackground(devtools);
  await recordBackground("background heap, after a restart", page, second.session);
});
