import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Core } from "../../src/vault/core.ts";
import type { KeyStore } from "../../src/vault/key-store.ts";
import { createSession } from "../../src/vault/session.ts";
import { memoryArea } from "./support/background.ts";
import { loadCore } from "./support/core.ts";
import { sessionBlob } from "./support/session-blob.ts";

const KEY = new Uint8Array(32).fill(7);
const MINUTE = 60_000;
const IDLE = 15 * MINUTE;
const RECORD = ["jane", "a", "item"] as const;

function memoryKeys() {
  const keys = new Map<string, CryptoKey>();
  return {
    keys,
    broken: false as boolean,
    async get(name) {
      if (this.broken) throw new Error("No database");
      return keys.get(name);
    },
    async set(name, key) {
      if (this.broken) throw new Error("No database");
      keys.set(name, key);
    },
    async delete(name) {
      if (this.broken) throw new Error("No database");
      keys.delete(name);
    },
  } satisfies KeyStore & { keys: Map<string, CryptoKey>; broken: boolean };
}

let core: Core;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T12:00:00Z") });
  core = await loadCore();
});
afterEach(() => vi.useRealTimers());

/** A browser that can suspend the background, which only leaves what was stored. */
function createBrowser() {
  const area = memoryArea();
  const keys = memoryKeys();
  const alarms = new Map<string, number>();
  const state = { idle: IDLE, locked: 0, unlocked: 0, loads: 0, restores: 0 };
  const counting: Core = {
    ...core,
    unlock_with_session_blob(...input) {
      state.restores++;
      return core.unlock_with_session_blob(...input);
    },
  };
  const wake = () =>
    createSession<Core>({
      ...{ area, keys, now: () => Date.now(), idleMs: async () => state.idle },
      async loadCore() {
        state.loads++;
        return counting;
      },
      wakeAt: (name, time) => (time === null ? alarms.delete(name) : alarms.set(name, time)),
      onLocked: async () => void state.locked++,
      onUnlocked: async () => void state.unlocked++,
    });
  return { area, keys, alarms, state, wake };
}
type TestSession = ReturnType<ReturnType<typeof createBrowser>["wake"]>;

const open = (session: TestSession, account = "jane") =>
  session.open(account, async () =>
    core.unlock_with_session_blob(account, sessionBlob(account, KEY), 1n),
  );
const encrypt = (session: TestSession) =>
  session.run((it, handle) => it.encrypt_item(handle, "text", ...RECORD));
const decrypt = (session: TestSession, ciphertext: Uint8Array) =>
  session.run((it, handle) => it.decrypt_text(handle, ciphertext, ...RECORD));
const locked = { code: "VaultLocked" };

describe("suspension", () => {
  it("does not end the session", async () => {
    const browser = createBrowser();
    const session = browser.wake();
    expect(await session.isLocked()).toBe(true);
    await open(session);
    expect(browser.state).toMatchObject({ unlocked: 1, locked: 0 });
    const ciphertext = await encrypt(session);
    expect(await decrypt(browser.wake(), ciphertext)).toBe("text");
    expect(browser.state).toMatchObject({ unlocked: 1, locked: 0 });
  });

  it("restores once for several requests", async () => {
    const browser = createBrowser();
    await open(browser.wake());
    const session = browser.wake();
    await Promise.all([encrypt(session), encrypt(session), session.isLocked(), encrypt(session)]);
    expect(browser.state.restores).toBe(1);
    await encrypt(session);
    expect(browser.state.restores).toBe(1);
  });

  it("keeps the session when the module cannot be loaded once", async () => {
    const browser = createBrowser();
    await open(browser.wake());
    const session = createSession<Core>({
      ...{ area: browser.area, keys: browser.keys, now: () => Date.now() },
      ...{ idleMs: async () => IDLE, wakeAt: () => {} },
      ...{ onLocked: async () => {}, onUnlocked: async () => {} },
      loadCore: vi.fn(async () => core).mockRejectedValueOnce(new Error("Out of memory")),
    });
    await expect(session.isLocked()).rejects.toThrow("Out of memory");
    expect(await session.isLocked()).toBe(false);
  });
});

describe("what is stored", () => {
  it("contains no key, and the key around it cannot be read", async () => {
    const browser = createBrowser();
    await open(browser.wake());
    const { blob } = JSON.parse(browser.area.text())[0][1];
    const stored = Buffer.from(blob, "base64");
    expect(stored.includes(Buffer.from(KEY.subarray(0, 8)))).toBe(false);
    const key = browser.keys.keys.get("session") as CryptoKey;
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", key)).rejects.toThrow();
  });

  it("gets a new key with every unlock", async () => {
    const browser = createBrowser();
    await open(browser.wake());
    const old = browser.keys.keys.get("session");
    const before = await browser.area.get("session");
    const session = browser.wake();
    await session.lock();
    expect([browser.area.text(), browser.keys.keys.size]).toEqual(["[]", 0]);
    await open(session);
    expect(browser.keys.keys.get("session")).not.toBe(old);
    // Somebody kept the stored session from before.
    await browser.area.set(before);
    expect(await browser.wake().isLocked()).toBe(true);
  });

  it.each<[string, (stored: Record<string, unknown>) => unknown]>([
    ["an altered blob", (it) => ({ ...it, blob: `AAAA${String(it["blob"]).slice(4)}` })],
    ["another account", (it) => ({ ...it, accountId: "john" })],
    ["a missing deadline", ({ idleDeadline: _, ...it }) => it],
    ["a deadline that is no number", (it) => ({ ...it, idleDeadline: "never" })],
    ["an unknown version", (it) => ({ ...it, v: 2 })],
    ["bad base64", (it) => ({ ...it, iv: "*" })],
    ["something else", () => "text"],
  ])("locks and deletes the session after a change: %s", async (_, change) => {
    const browser = createBrowser();
    await open(browser.wake());
    const { session: stored } = await browser.area.get("session");
    await browser.area.set({ session: change(stored as Record<string, unknown>) });
    const session = browser.wake();
    await expect(encrypt(session)).rejects.toMatchObject(locked);
    expect([browser.area.text(), browser.keys.keys.size]).toEqual(["[]", 0]);
    expect(browser.state.locked).toBe(1);
    // Nothing is left to try again.
    expect(await session.isLocked()).toBe(true);
    expect(browser.state.locked).toBe(1);
  });

  it("locks when the wrapping key is missing", async () => {
    const browser = createBrowser();
    await open(browser.wake());
    browser.keys.keys.clear();
    expect(await browser.wake().isLocked()).toBe(true);
    expect(browser.area.text()).toBe("[]");
  });

  it("is nothing at all when keys cannot be kept", async () => {
    const browser = createBrowser();
    await open(browser.wake());
    browser.keys.broken = true;
    const session = browser.wake();
    await open(session);
    expect(browser.area.text()).toBe("[]");
    // It works until the browser suspends the background.
    expect(await session.isLocked()).toBe(false);
    expect(await browser.wake().isLocked()).toBe(true);
  });
});

describe("deadlines", () => {
  it("lock while the background is awake, without any alarm", async () => {
    const browser = createBrowser();
    const session = browser.wake();
    await open(session);
    vi.setSystemTime(Date.now() + IDLE - 1);
    expect(await session.isLocked()).toBe(false);
    vi.setSystemTime(Date.now() + 1);
    await expect(encrypt(session)).rejects.toMatchObject(locked);
    expect(browser.state.locked).toBe(1);
    expect(browser.area.text()).toBe("[]");
  });

  it("are checked before anything is decrypted after a suspension", async () => {
    const browser = createBrowser();
    await open(browser.wake());
    const { loads } = browser.state;
    vi.setSystemTime(Date.now() + IDLE);
    const get = vi.spyOn(browser.keys, "get");
    expect(await browser.wake().isLocked()).toBe(true);
    expect(browser.state).toMatchObject({ loads, restores: 0, locked: 1 });
    expect(get).not.toHaveBeenCalled();
  });

  it("move with activity, also when that wakes the background", async () => {
    const browser = createBrowser();
    const session = browser.wake();
    await open(session);
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    await session.touch();
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    await browser.wake().touch();
    expect(browser.alarms.get("session")).toBe(Date.now() + IDLE);
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    expect(await browser.wake().isLocked()).toBe(false);
    vi.setSystemTime(Date.now() + 5 * MINUTE);
    expect(await browser.wake().isLocked()).toBe(true);
  });

  it("do not come back to life", async () => {
    const browser = createBrowser();
    const session = browser.wake();
    await open(session);
    vi.setSystemTime(Date.now() + IDLE);
    await browser.wake().touch();
    expect(await browser.wake().isLocked()).toBe(true);
    await session.touch();
    expect(await session.isLocked()).toBe(true);
  });

  it("follow a shorter timeout at once", async () => {
    const browser = createBrowser();
    const session = browser.wake();
    await open(session);
    browser.state.idle = MINUTE;
    await session.touch();
    vi.setSystemTime(Date.now() + MINUTE);
    expect(await browser.wake().isLocked()).toBe(true);
  });

  it("end a session after a week in any case", async () => {
    const browser = createBrowser();
    browser.state.idle = 7 * 24 * 60 * MINUTE;
    const session = browser.wake();
    await open(session);
    for (let day = 1; day < 7; day++) {
      vi.setSystemTime(Date.now() + 24 * 60 * MINUTE);
      await session.touch();
    }
    expect(await browser.wake().isLocked()).toBe(false);
    vi.setSystemTime(Date.now() + 24 * 60 * MINUTE);
    expect(await session.isLocked()).toBe(true);
    expect(await browser.wake().isLocked()).toBe(true);
  });

  it("have an alarm that locks a suspended session", async () => {
    const browser = createBrowser();
    await open(browser.wake());
    const { sweep } = browser.wake();
    await sweep.run();
    expect(browser.state.locked).toBe(0);
    vi.setSystemTime(browser.alarms.get(sweep.name) as number);
    await sweep.run();
    expect(browser.state).toMatchObject({ locked: 1, restores: 0 });
    expect([browser.area.text(), browser.alarms.size]).toEqual(["[]", 0]);
    await sweep.run();
    expect(browser.state.locked).toBe(1);
  });
});

describe("locking", () => {
  it("makes the handle useless and tells the rest at once", async () => {
    const browser = createBrowser();
    const session = browser.wake();
    await open(session);
    const handle = await session.run((_, it) => it);
    // A storage that never answers.
    browser.area.remove = () => new Promise(() => {});
    void session.lock();
    expect(browser.state.locked).toBe(1);
    expect(() => core.encrypt_item(handle, "text", ...RECORD)).toThrow("vault locked");
  });

  it("wins against an unlock that is under way", async () => {
    const browser = createBrowser();
    const session = browser.wake();
    let handle = 0;
    const opening = session.open("jane", async () => {
      await session.lock();
      handle = core.unlock_with_session_blob("jane", sessionBlob("jane", KEY), 1n);
      return handle;
    });
    await expect(opening).rejects.toMatchObject(locked);
    expect(core.lock(handle)).toBe(false);
    expect(await session.isLocked()).toBe(true);
    expect(browser.area.text()).toBe("[]");
  });

  it("wins against storing and restoring at every step", async () => {
    // Each round locks one step later than the one before.
    for (let steps = 0; steps < 40; steps++) {
      const browser = createBrowser();
      const later = async (session: TestSession) => {
        for (let step = 0; step < steps; step++) await Promise.resolve();
        if (steps % 2 === 1) await new Promise((resolve) => setTimeout(resolve, steps / 10));
        await session.lock();
      };
      const first = browser.wake();
      await Promise.allSettled([open(first), later(first)]);
      expect(await first.isLocked(), `open, ${steps}`).toBe(true);
      expect([browser.area.text(), browser.keys.keys.size]).toEqual(["[]", 0]);

      await open(browser.wake());
      const second = browser.wake();
      await Promise.allSettled([encrypt(second), later(second)]);
      expect(await second.isLocked(), `restore, ${steps}`).toBe(true);
      expect([browser.area.text(), browser.keys.keys.size]).toEqual(["[]", 0]);
    }
  });

  it("fails loudly when the stored session cannot be deleted", async () => {
    const browser = createBrowser();
    const session = browser.wake();
    await open(session);
    const fail = async () => {
      throw new Error("No storage");
    };
    browser.area.remove = fail;
    browser.keys.delete = fail;
    await expect(session.lock()).rejects.toThrow("could not be deleted");
    expect(browser.area.text()).toContain("blob");
    expect(browser.state.locked).toBe(1);
    expect(await session.isLocked()).toBe(true);
  });
});

it("replaces the session when somebody else signs in", async () => {
  const browser = createBrowser();
  const session = browser.wake();
  await open(session);
  const old = await session.run((_, handle) => handle);
  await open(session, "john");
  expect(core.lock(old)).toBe(false);
  expect(await browser.wake().run((_, __, account) => account)).toBe("john");
});
