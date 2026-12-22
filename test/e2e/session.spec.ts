import type { BrowserContext, Page } from "@playwright/test";
import type { Command } from "./extension/session/background.ts";
import { test as base, expect } from "./support/test.ts";

const KEY = Array.from({ length: 32 }, (_, at) => at + 100);

interface Extension {
  readonly page: Page;
  send(command: Command, input?: unknown): Promise<unknown>;
  /** Ends the background like the browser does when it was idle. */
  suspend(): Promise<void>;
}
type Runtime = { runtime: { sendMessage(message: unknown): Promise<{ value: unknown }> } };

const test = base.extend<{ extensionPage: Extension }>({
  extensionPage: async ({ context }, use) => use(await connect(context)),
});
test.use({ variant: "session" });

async function connect(context: BrowserContext): Promise<Extension> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const page = await context.newPage();
  await page.goto(new URL("/menu.html", worker.url()).href);
  const devtools = await context.newCDPSession(page);
  return {
    page,
    async send(command, input) {
      const reply = await page.evaluate(
        (message) =>
          (globalThis as unknown as { chrome: Runtime }).chrome.runtime.sendMessage(message),
        { command, input },
      );
      if (!("value" in reply)) throw new Error(JSON.stringify(reply));
      return reply.value;
    },
    async suspend() {
      const { targetInfos } = await devtools.send("Target.getTargets");
      const target = targetInfos.find(({ type }) => type === "service_worker");
      if (target === undefined) throw new Error("The background is not running");
      await devtools.send("Target.closeTarget", { targetId: target.targetId });
      await expect
        .poll(async () => {
          const { targetInfos: left } = await devtools.send("Target.getTargets");
          return left.some(({ targetId }) => targetId === target.targetId);
        })
        .toBe(false);
    },
  };
}

test.describe("session", () => {
  test("survives a suspended background", async ({ extensionPage: { send, suspend } }) => {
    expect(await send("isLocked")).toBe(true);
    await send("unlock", KEY);
    const ciphertext = await send("encrypt", "text");
    await suspend();
    expect(await send("decrypt", ciphertext)).toBe("text");
    expect(await send("restored")).toBe(1);
  });

  test("is restored once for several requests, and fast", async ({ extensionPage }) => {
    const { send, suspend } = extensionPage;
    await send("unlock", KEY);
    const times: number[] = [];
    for (let round = 0; round < 20; round++) {
      await suspend();
      const start = performance.now();
      const answers = await Promise.all([1, 2, 3, 4].map(() => send("isLocked")));
      times.push(performance.now() - start);
      expect(answers).toEqual([false, false, false, false]);
      expect(await send("restored")).toBe(1);
    }
    times.sort((a, b) => a - b);
    console.log(`restore: median ${times[10]?.toFixed()} ms, p95 ${times[18]?.toFixed()} ms`);
    expect(times[18]).toBeLessThan(250);
  });

  test("ends for good when it is locked", async ({ extensionPage: { send, suspend } }) => {
    await send("unlock", KEY);
    await send("lock");
    expect(await send("isLocked")).toBe(true);
    await suspend();
    expect(await send("isLocked")).toBe(true);
    await expect(send("encrypt", "text")).rejects.toThrow("VaultLocked");
  });

  test("leaves no key in the storage", async ({ extensionPage: { page, send } }) => {
    await send("unlock", KEY);
    const stored = await page.evaluate(async () => {
      const { chrome } = globalThis as unknown as {
        chrome: { storage: Record<"session" | "local", { get(key: null): Promise<unknown> }> };
      };
      const [session, local] = await Promise.all([
        chrome.storage.session.get(null),
        chrome.storage.local.get(null),
      ]);
      return { session: session as { session: { blob: string } }, local };
    });
    expect(stored.local).toEqual({});
    const blob = Buffer.from(stored.session.session.blob, "base64");
    expect(blob.length).toBeGreaterThan(KEY.length);
    expect(blob.includes(Buffer.from(KEY.slice(0, 8)))).toBe(false);
  });
});
