import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { createRouter } from "@/src/protocol/router.ts";
import { startAutoLock } from "@/src/vault/auto-lock.ts";
import { wakeAt } from "@/src/vault/browser.ts";
import { loadCore } from "@/src/vault/core.ts";
import { createKeyStore } from "@/src/vault/key-store.ts";
import { createSession } from "@/src/vault/session.ts";

const IDLE_MS = 15 * 60 * 1000;

export default defineBackground(() => {
  const { alarms, idle, runtime, storage } = browser;
  // The default, but the session depends on it. Not every browser has the function.
  void storage.session.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });
  const session = createSession({
    ...{ loadCore, wakeAt, area: storage.session, keys: createKeyStore() },
    now: () => Date.now(),
    idleMs: async () => IDLE_MS,
    onLocked: async () => {},
    onUnlocked: async () => {},
  });
  const onError = (error: unknown) => console.error("The session failed", error);
  const canReportLock = import.meta.env.BROWSER === "chrome";
  startAutoLock(session, { alarms, runtime, ...(canReportLock ? { idle } : {}) }, onError);
  const router = createRouter({
    extension: { id: runtime.id, baseUrl: runtime.getURL("/") },
    handlers: {
      "session/lock": async () => {
        await session.lock();
        return null;
      },
    },
    onRejected: (rejection) => console.warn("Message rejected", rejection),
  });
  // Messages from other extensions and web pages arrive on `onMessageExternal` and
  // `onConnectExternal`, which have no listener.
  runtime.onConnect.addListener(router.onConnect);
  runtime.onMessage.addListener((message, sender, sendResponse) => {
    void router.onMessage(message, sender).then((reply) => {
      sendResponse(reply);
      // Only the user opens and uses these pages.
      if (reply.ok) session.touch().catch(onError);
    });
    return true;
  });
});
