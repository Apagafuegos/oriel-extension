import { browser } from "wxt/browser";
import { startAutoLock } from "@/src/vault/auto-lock.ts";
import { wakeAt } from "@/src/vault/browser.ts";
import { createClipboard } from "@/src/vault/clipboard.ts";
import { offscreenClipboard } from "@/src/vault/clipboard-device.ts";
import { loadCore } from "@/src/vault/core.ts";
import { createKeyStore } from "@/src/vault/key-store.ts";
import { createSession } from "@/src/vault/session.ts";
import { sessionBlob } from "@/test/vitest/support/session-blob.ts";

// The session of the product with a vault key that the test chooses. A page of the extension sends
// the commands, because that wakes a suspended background like in real life.

const RECORD = ["jane", "a", "item"] as const;
let restored = 0;
let idleMs = 60_000;

const clipboard = createClipboard({
  ...{ wakeAt, area: browser.storage.session, now: () => Date.now() },
  ...{ device: offscreenClipboard(), clearAfterSeconds: async () => 2 },
  onError: (error) => console.error(error),
});
const session = createSession({
  ...{ wakeAt, area: browser.storage.session, keys: createKeyStore() },
  async loadCore() {
    const core = await loadCore();
    return {
      ...core,
      unlock_with_session_blob(...input: Parameters<typeof core.unlock_with_session_blob>) {
        restored++;
        return core.unlock_with_session_blob(...input);
      },
    };
  },
  now: () => Date.now(),
  idleMs: async () => idleMs,
  onLocked: () => clipboard.clear(),
  onUnlocked: async () => {},
});

startAutoLock(session, browser, (error) => console.error(error));

const commands = {
  setTimeout: async (milliseconds: number) => {
    idleMs = milliseconds;
  },
  unlock: (key: number[]) =>
    session.open("jane", async (core) => {
      const handle = core.unlock_with_session_blob(
        ...(["jane", sessionBlob("jane", new Uint8Array(key)), 1n] as const),
      );
      restored = 0;
      return handle;
    }),
  lock: () => session.lock(),
  isLocked: () => session.isLocked(),
  encrypt: (text: string) =>
    session.run((core, handle) => [...core.encrypt_item(handle, text, ...RECORD)]),
  decrypt: (bytes: number[]) =>
    session.run((core, handle) => core.decrypt_text(handle, new Uint8Array(bytes), ...RECORD)),
  restored: async () => restored,
  copy: (text: string) => clipboard.copy(text),
};
export type Command = keyof typeof commands;

browser.runtime.onMessage.addListener(({ command, input }, _, sendResponse) => {
  const run = commands[command as Command] as (input: unknown) => Promise<unknown>;
  void run(input).then(
    (value) => sendResponse({ value: value ?? null }),
    (error: Error) => sendResponse({ error: error.message }),
  );
  return true;
});
