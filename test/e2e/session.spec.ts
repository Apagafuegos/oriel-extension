import type { BrowserContext } from "@playwright/test";
import type { Command } from "./extension/session/background.ts";
import { test as base, expect } from "./support/test.ts";

const KEY = Array.from({ length: 32 }, (_, at) => at + 100);

interface Extension {
  /** Everything that the browser keeps for the extension. Reading it wakes nobody. */
  stored(): Promise<{ readonly session: object; readonly local: object }>;
  send(command: Command, input?: unknown): Promise<unknown>;
  /** What the user would paste now. */
  paste(): Promise<string>;
  /** Ends the background like the browser does when it was idle. */
  suspend(): Promise<void>;
}
type Runtime = { runtime: { sendMessage(message: unknown): Promise<{ value: unknown }> } };

const test = base.extend<{ extensionPage: Extension }>({
  extensionPage: async ({ context }, use) => use(await connect(context)),
});
test.use({ variant: "session" });

async function readStorage() {
  const { chrome } = globalThis as unknown as {
    chrome: { storage: Record<"session" | "local", { get(key: null): Promise<object> }> };
  };
  const { session, local } = chrome.storage;
  return { session: await session.get(null), local: await local.get(null) };
}

async function connect(context: BrowserContext): Promise<Extension> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const page = await context.newPage();
  await page.goto(new URL("/menu.html", worker.url()).href);
  const devtools = await context.newCDPSession(page);
  return {
    stored: () => page.evaluate(readStorage),
    async send(command, input) {
      const reply = await page.evaluate(
        (message) =>
          (globalThis as unknown as { chrome: Runtime }).chrome.runtime.sendMessage(message),
        { command, input },
      );
      if (!("value" in reply)) throw new Error(JSON.stringify(reply));
      return reply.value;
    },
    async paste() {
      await page.evaluate(() => {
        document.querySelector("#paste")?.remove();
        const field = document.createElement("textarea");
        field.id = "paste";
        document.body.append(field);
      });
      await page.focus("#paste");
      await page.keyboard.press("ControlOrMeta+V");
      return page.inputValue("#paste");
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

test.describe("clipboard", () => {
  test("gets a secret, and loses it after a while", async ({ extensionPage }) => {
    const { send, paste } = extensionPage;
    await send("copy", "secret ✓\nline 2");
    expect(await paste()).toBe("secret ✓\nline 2");
    await expect.poll(paste, { timeout: 5_000 }).toBe(" ");
  });

  test("loses the secret when the vault locks", async ({ extensionPage: { send, paste } }) => {
    await send("unlock", KEY);
    await send("copy", "secret");
    expect(await paste()).toBe("secret");
    await send("lock");
    expect(await paste()).toBe(" ");
  });

  test("keeps what the user has copied since", async ({ extensionPage: { send, paste }, page }) => {
    await send("unlock", KEY);
    await send("copy", "secret");
    await page.setContent("<input value='their own'>");
    await page.focus("input");
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("ControlOrMeta+C");
    await send("lock");
    expect(await paste()).toBe("their own");
  });
});

test.describe("session", () => {
  test("survives a suspended background", async ({ extensionPage: { send, suspend } }) => {
    expect(await send("isLocked")).toBe(true);
    await send("unlock", KEY);
    const ciphertext = await send("encrypt", "text");
    await suspend();
    expect(await send("decrypt", ciphertext)).toBe("text");
    expect(await send("restored")).toBe(1);
  });

  test("is restored once for several requests, and fast @alone", async ({ extensionPage }) => {
    const { send, suspend } = extensionPage;
    await send("unlock", KEY);
    const times: number[] = [];
    for (let round = 0; round < 50; round++) {
      await suspend();
      const start = performance.now();
      const answers = await Promise.all([1, 2, 3, 4].map(() => send("isLocked")));
      times.push(performance.now() - start);
      expect(answers).toEqual([false, false, false, false]);
      expect(await send("restored")).toBe(1);
    }
    times.sort((a, b) => a - b);
    console.log(`restore: median ${times[25]?.toFixed()} ms, p95 ${times[47]?.toFixed()} ms`);
    expect(times[47]).toBeLessThan(250);
  });

  test("ends for good when it is locked", async ({ extensionPage: { send, suspend } }) => {
    await send("unlock", KEY);
    await send("lock");
    expect(await send("isLocked")).toBe(true);
    await suspend();
    expect(await send("isLocked")).toBe(true);
    await expect(send("encrypt", "text")).rejects.toThrow("VaultLocked");
  });

  test("ends when the computer is locked", async ({ context, extensionPage: { send } }) => {
    await send("unlock", KEY);
    // What the browser does, which a test cannot cause.
    const report = (state: string) =>
      context.serviceWorkers()[0]?.evaluate((it) => {
        const { chrome } = globalThis as unknown as {
          chrome: { idle: { onStateChanged: { dispatch(state: string): void } } };
        };
        chrome.idle.onStateChanged.dispatch(it);
      }, state);
    await report("idle");
    expect(await send("isLocked")).toBe(false);
    await report("locked");
    expect(await send("isLocked")).toBe(true);
  });

  test("ends on time while the background is suspended", async ({ extensionPage }) => {
    const { send, suspend, stored } = extensionPage;
    await send("setTimeout", 4_000);
    await send("unlock", KEY);
    await suspend();
    expect((await stored()).session).toHaveProperty("session");
    // Nothing here wakes the background, so only the alarm can.
    await expect.poll(async () => (await stored()).session, { timeout: 15_000 }).toEqual({});
  });

  test("leaves no key in the storage", async ({ extensionPage: { send, stored } }) => {
    await send("unlock", KEY);
    const { session, local } = await stored();
    expect(local).toEqual({});
    const blob = Buffer.from((session as { session: { blob: string } }).session.blob, "base64");
    expect(blob.length).toBeGreaterThan(KEY.length);
    expect(blob.includes(Buffer.from(KEY.slice(0, 8)))).toBe(false);
  });
});
