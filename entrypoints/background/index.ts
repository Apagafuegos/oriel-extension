import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { canReach } from "@/src/permissions.ts";
import { ProtocolError } from "@/src/protocol/errors.ts";
import type { BroadcastEvent, SessionState } from "@/src/protocol/messages.ts";
import { createRouter } from "@/src/protocol/router.ts";
import { createAccount } from "@/src/vault/account.ts";
import { startAutoLock } from "@/src/vault/auto-lock.ts";
import { wakeAt } from "@/src/vault/browser.ts";
import { createCache } from "@/src/vault/cache.ts";
import { loadCore } from "@/src/vault/core.ts";
import { GENERATOR_HISTORY } from "@/src/vault/generator-history.ts";
import { createKeyStore } from "@/src/vault/key-store.ts";
import { createMutations } from "@/src/vault/mutations.ts";
import { createPageScripts } from "@/src/vault/page-scripts.ts";
import { createSession } from "@/src/vault/session.ts";
import { SITE_SETTINGS } from "@/src/vault/site-settings.ts";

const IDLE_MS = 15 * 60 * 1000;

export default defineBackground(() => {
  const { alarms, idle, runtime, storage } = browser;
  // The default, but the session depends on it. Not every browser has the function.
  void storage.session.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });
  const onError = (error: unknown) => console.error("The background failed", error);
  const cache = createCache();
  const session = createSession({
    ...{ loadCore, wakeAt, area: storage.session, keys: createKeyStore() },
    now: () => Date.now(),
    idleMs: async () => IDLE_MS,
    async onLocked() {
      account.cancel();
      void announce().catch(onError);
    },
    onUnlocked: async () => void announce().catch(onError),
  });
  const account = createAccount({
    ...{ loadCore, session, area: storage.local, now: () => Date.now() },
    canReach,
    device: { name: "Browser extension", platform: import.meta.env.BROWSER },
    async onReplaced(discardUnsaved) {
      if (!discardUnsaved && (await cache.queue()).length > 0) {
        throw new ProtocolError("UnsavedChanges");
      }
      await cache.clear();
      // Encrypted with the previous vault, so nobody can read it any more.
      await Promise.all([GENERATOR_HISTORY, SITE_SETTINGS].map((key) => storage.local.remove(key)));
    },
  });
  const mutations = createMutations({
    ...{ session, cache, request: account.request, now: () => Date.now() },
  });
  const scripts = createPageScripts({
    ...{ browser, target: import.meta.env.BROWSER, onError },
    onChanged: () => void announce().catch(onError),
  });
  scripts.listen();
  const state = async (): Promise<SessionState> => {
    const { isSignedOut, ...rest } = await account.state();
    const [isLocked, isFull] = await Promise.all([session.isLocked(), scripts.isFull()]);
    return {
      ...{ ...rest, mode: isFull ? "full" : "minimal" },
      status: isSignedOut ? "signed-out" : isLocked ? "locked" : "unlocked",
    };
  };
  /** Tells the open pages of the extension. Without any, nobody listens, which is no error. */
  async function announce(): Promise<void> {
    const event: BroadcastEvent = {
      ...{ v: 1, id: crypto.randomUUID(), type: "session/changed", payload: await state() },
    };
    await runtime.sendMessage(event).catch(() => {});
  }
  const canReportLock = import.meta.env.BROWSER === "chrome";
  startAutoLock(session, { alarms, runtime, ...(canReportLock ? { idle } : {}) }, onError);
  const router = createRouter({
    extension: { id: runtime.id, baseUrl: runtime.getURL("/") },
    handlers: {
      "session/state": state,
      "session/unlock": async ({ password }) => {
        await account.unlock(password);
        return state();
      },
      "auth/sign-in": async (payload) => ({ next: await account.signIn(payload) }),
      "auth/second-factor": async (payload) => {
        await account.secondFactor(payload);
        return null;
      },
      "items/save": (payload) => mutations.save(payload),
      "items/delete": async ({ itemId, expectedRevision }) => {
        await mutations.remove(itemId, expectedRevision);
        return null;
      },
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
