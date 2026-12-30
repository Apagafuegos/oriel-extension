import lexicon from "@oriel/autofill-lexicon/lexicon.json" with { type: "json" };
import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { createAudit } from "@/src/agent/audit.ts";
import { createAgentFill } from "@/src/agent/fill.ts";
import { createGrantUses } from "@/src/agent/grant.ts";
import { createAgentPage } from "@/src/agent/page.ts";
import { createDesktop } from "@/src/bridge/desktop.ts";
import { createPairingStore } from "@/src/bridge/identity.ts";
import { connectNative } from "@/src/bridge/port.ts";
import { createRestart } from "@/src/bridge/restart.ts";
import type { Quirk } from "@/src/engine/quirks.ts";
import { agentRecords, canReach, canUseNative } from "@/src/permissions.ts";
import { ProtocolError } from "@/src/protocol/errors.ts";
import type { BroadcastEvent, SessionState } from "@/src/protocol/messages.ts";
import { createRouter } from "@/src/protocol/router.ts";
import { createAccount } from "@/src/vault/account.ts";
import { startAutoLock } from "@/src/vault/auto-lock.ts";
import { createAutofill } from "@/src/vault/autofill.ts";
import { createBadge } from "@/src/vault/badge.ts";
import { badgeTexts } from "@/src/vault/badge-texts.ts";
import {
  createUnlockWindow,
  listenToBrowser,
  openPopup,
  openTab,
  wakeAt,
  windowConfirmations,
} from "@/src/vault/browser.ts";
import { createCache } from "@/src/vault/cache.ts";
import { createClipboard } from "@/src/vault/clipboard.ts";
import { offscreenClipboard, pageClipboard } from "@/src/vault/clipboard-device.ts";
import { type Core, loadCore, loadPasswordCore } from "@/src/vault/core.ts";
import { deviceName } from "@/src/vault/device-name.ts";
import { generate } from "@/src/vault/generator.ts";
import { createGeneratorHistory, GENERATOR_HISTORY } from "@/src/vault/generator-history.ts";
import { createItems } from "@/src/vault/items.ts";
import { createKeyStore } from "@/src/vault/key-store.ts";
import { createMutations } from "@/src/vault/mutations.ts";
import { createOrganizer } from "@/src/vault/organizer.ts";
import { createPageScripts } from "@/src/vault/page-scripts.ts";
import { createPasskeys } from "@/src/vault/passkeys.ts";
import { createReprompt } from "@/src/vault/reprompt.ts";
import { createSealer } from "@/src/vault/sealer.ts";
import { createSession } from "@/src/vault/session.ts";
import { createSettings } from "@/src/vault/settings.ts";
import { createSiteSettings, SITE_SETTINGS } from "@/src/vault/site-settings.ts";
import { createSync } from "@/src/vault/sync.ts";
import { createTagFilter, TAG_FILTER } from "@/src/vault/tag-filter.ts";
import { createLive } from "@/src/vault/ws.ts";

/**
 * The browser may suspend the background although its socket is open. Nothing keeps it awake, so
 * this alarm looks for changes from then on.
 */
const SYNC_ALARM = "sync";
const SYNC_MINUTES = 5;
/** Looks whether the desktop app runs again. Nothing tells the extension when it starts. */
const DESKTOP_ALARM = "desktop";

export default defineBackground(() => {
  const { alarms, idle, runtime, storage } = browser;
  // The default, but the session depends on it. Not every browser has the function.
  void storage.session.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });
  const onError = (error: unknown) => console.error("The background failed", error);
  const settings = createSettings(storage.local);
  const cache = createCache(undefined, () => {
    items.changed();
    badge.refreshSoon();
  });
  const clipboard = createClipboard({
    ...{ wakeAt, onError, area: storage.session, now: () => Date.now() },
    device: import.meta.env.BROWSER === "chrome" ? offscreenClipboard() : pageClipboard(),
    clearAfterSeconds: async () => (await settings.get()).clipboardClearSeconds,
  });
  const keys = createKeyStore();
  const session = createSession({
    ...{ loadCore, wakeAt, keys, area: storage.session },
    now: () => Date.now(),
    idleMs: async () => (await settings.get()).lockAfterMinutes * 60_000,
    async onLocked() {
      items.clear();
      reprompt.clear();
      confirmations.closeAll();
      live.stop();
      void alarms.clear(SYNC_ALARM);
      account.cancel();
      void announce().catch(onError);
      void desktop.locked("extension").catch(onError);
      // Locking does not wait for this. If it fails, the clipboard tries again later.
      void clipboard.clear().catch(onError);
      await autofill.locked();
    },
    async onUnlocked() {
      // Whoever signed in may be somebody else.
      items.changed();
      reprompt.clear();
      goLive();
      unlockWindow.unlocked();
      void announce().catch(onError);
      void autofill.unlocked().catch(onError);
      void desktop.open().catch(onError);
      void audit.flush().catch(onError);
    },
  });
  const restart = createRestart({
    ...{ area: storage.local, now: () => Date.now(), reload: () => runtime.reload() },
  });
  const desktop = createDesktop({
    ...{ loadCore, session, isAllowed: canUseNative, now: () => Date.now(), onError },
    pairings: createPairingStore({ keys, area: storage.local }),
    connect: connectNative(runtime),
    canConnect: () => typeof runtime.connectNative === "function",
    async restart(isPairing) {
      // The browser forgets the open vault, and with it what has to leave the clipboard.
      await session.lock();
      await clipboard.clear();
      await restart.start(isPairing);
    },
    version: runtime.getManifest().version,
    accountId: async () => (await account.read())?.userId ?? null,
    locksTogether: async () => (await settings.get()).lockWithDesktop,
    onOpen: (it) => autofill.openAndFill(it),
    onAgentFill: (request, peer) => agents.fill(request, peer),
    onView: (view) => broadcast({ type: "desktop/changed", payload: view }),
    onAway: (isAway) =>
      void (isAway
        ? alarms.create(DESKTOP_ALARM, { periodInMinutes: 1 })
        : alarms.clear(DESKTOP_ALARM)),
  });
  /** Without any open page of the extension, nobody listens, which is no error. */
  const broadcast = (event: Pick<BroadcastEvent, "type" | "payload">) =>
    void runtime.sendMessage({ v: 1, id: crypto.randomUUID(), ...event }).catch(() => {});
  const account = createAccount({
    ...{ loadPasswordCore, session, area: storage.local, now: () => Date.now() },
    canReach,
    onConnection: () => void announce().catch(onError),
    device: deviceName,
    stayAwake: () => void runtime.getPlatformInfo(),
    async onSignedOut() {
      // Unsent changes stay, encrypted, for the next time that this account signs in here.
      if (await cache.isSent()) await cache.clear();
      await announce();
    },
    async onReplaced(discardUnsaved) {
      if (!discardUnsaved && !(await cache.isSent())) {
        throw new ProtocolError("UnsavedChanges");
      }
      await cache.clear();
      // Encrypted with the previous vault, so nobody can read it any more.
      const sealed = [GENERATOR_HISTORY, SITE_SETTINGS, TAG_FILTER];
      await Promise.all(sealed.map((key) => storage.local.remove(key)));
    },
  });
  const mutations = createMutations({
    ...{ session, cache, request: account.request, now: () => Date.now() },
  });
  const unlockWindow = createUnlockWindow(session.isLocked);
  const tagFilter = createTagFilter({ ...createSealer(session, "tags"), area: storage.local });
  const items = createItems({
    ...{ session, cache, mutations, unlock: unlockWindow.ask, now: () => Date.now() },
    isConfirmed: (itemId) => reprompt.isConfirmed(itemId),
    chosenTags: tagFilter.get,
  });
  const organizer = createOrganizer({ items, mutations, now: () => Date.now() });
  const sync = createSync({
    ...{ cache, request: account.request, flush: mutations.flush },
    onChanged: () => {},
  });
  const live = createLive({
    ...{ request: account.request, socket: account.socket, sync: sync.run, onError },
  });
  /** Also after signing in with another account, which needs another socket. */
  function goLive(): void {
    live.stop();
    live.start();
    void alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_MINUTES });
  }
  alarms.onAlarm.addListener(({ name }) => {
    if (name === clipboard.sweep.name) void clipboard.sweep.run().catch(onError);
    if (name === DESKTOP_ALARM) void desktop.open().catch(onError);
    // Locked, offline and signed out are no errors here. The next time may be better.
    if (name === SYNC_ALARM) {
      sync.run().catch((error) => {
        if (!(error instanceof ProtocolError)) onError(error);
      });
    }
  });
  const scripts = createPageScripts({
    ...{ browser, target: import.meta.env.BROWSER, onError },
    onChanged: () => void announce().catch(onError),
  });
  scripts.listen();

  /** Loaded early, because some answers cannot wait for it. Until then, every host is its own site. */
  let core: Core | null = null;
  void loadCore()
    .then((loaded) => {
      core = loaded;
    })
    .catch(onError);
  const confirmations = windowConfirmations((password) => reprompt.prove(password));
  const reprompt = createReprompt({
    ...{ check: account.check, now: () => Date.now() },
    retryAt: async () => (await account.state()).retryAt,
    ask: async (itemId) => confirmations.ask({ item: (await items.get(itemId)).item.name }),
  });
  const sites = createSiteSettings({ ...createSealer(session, "sites"), area: storage.local });
  const history = createGeneratorHistory({
    ...{ ...createSealer(session, "generated"), area: storage.local, now: () => Date.now() },
  });
  const registrableDomain = (host: string) => core?.registrable_domain(host) ?? null;
  const autofill = createAutofill({
    ...{ settings: settings.get, wakeAt, wake: scripts.wake, session: storage.session },
    ...{
      vault: items.vault,
      copy: clipboard.copy,
      confirm: confirmations.ask,
      verify: reprompt.verify,
    },
    ...{ sites, history },
    // `oriel-design` checks them against the schema that `Quirk` follows.
    quirks: lexicon.quirks as readonly Quirk[],
    registrableDomain,
    openChooser: (tabId) => void openPopup(tabId).catch(onError),
    openTab,
    passkeys: {
      offersFor: (sender) => passkeys.offersFor(sender),
      choose: (sender, optionId, isProven) =>
        passkeys.choose(sender, optionId, isProven).catch(onError),
    },
  });
  const audit = createAudit({ area: storage.local, request: account.request });
  const agents = createAgentFill({
    ...{ loadCore, audit, onError, now: () => Date.now(), tabs: browser.tabs },
    isEnabled: async () => (await settings.get()).agentFill && (await agentRecords.isAllowed()),
    disable: () => settings.update({ agentFill: false }),
    vault: { isLocked: session.isLocked, unlock: unlockWindow.ask },
    autofill: autofill.forAgents,
    page: createAgentPage(browser.scripting),
    uses: createGrantUses({ area: storage.local, now: () => Date.now() }),
    onFilled: (tabId) => badge.markAgent(tabId),
  });
  const passkeys = createPasskeys({
    ...{ loadCore, items, mutations, confirmations, isLocked: session.isLocked },
    isSignedOut: async () => (await account.state()).isSignedOut,
    ...{ unlock: unlockWindow.ask, prove: reprompt.prove, now: () => Date.now() },
    registrableDomain,
    onOffers: autofill.offersChanged,
    async upgradable(sender) {
      const { passkeyUpgrades } = await settings.get();
      return passkeyUpgrades ? autofill.recentlyFilled(sender) : null;
    },
    onUpgraded({ tabId, name, username, undo }) {
      const view = { type: "passkey-added", name, username } as const;
      const request = {
        ...{ tabId, view, follows: true },
        async onResponse() {
          await undo();
          return { type: "message", text: "passkey-removed" } as const;
        },
      };
      void autofill.notify(request).catch(onError);
    },
  });
  listenToBrowser(autofill);
  /** The browser tells the address only of tabs that the user has given access to. */
  const originOf = async (tabId: number): Promise<string | null> => {
    const { url } = await browser.tabs.get(tabId).catch(() => ({ url: undefined }));
    if (url === undefined || !URL.canParse(url)) return null;
    const { origin, protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:" ? origin : null;
  };
  const state = async (): Promise<SessionState> => {
    const { isSignedOut, ...rest } = await account.state();
    const [isLocked, isFull] = await Promise.all([session.isLocked(), scripts.isFull()]);
    return {
      ...{ ...rest, mode: isFull ? "full" : "minimal" },
      status: isSignedOut ? "signed-out" : isLocked ? "locked" : "unlocked",
    };
  };
  const badge = createBadge({
    ...{ action: browser.action, tabs: browser.tabs, state, onError },
    texts: badgeTexts(browser.i18n.getUILanguage()),
    async count(tabId) {
      const origin = await originOf(tabId);
      if (origin === null) return null;
      return (await items.suggest(origin)).filter(({ hidden }) => !hidden).length;
    },
  });
  browser.tabs.onActivated.addListener(({ tabId }) => badge.update(tabId));
  browser.tabs.onUpdated.addListener((tabId, { status, url }, { active }) => {
    // The browser forgets the badge of a tab that goes to another page.
    if (active && (status === "complete" || url !== undefined)) badge.update(tabId);
  });
  browser.tabs.onRemoved.addListener(badge.closed);
  // It also forgets everything when it is closed, or when the extension is updated.
  runtime.onStartup.addListener(badge.refresh);
  runtime.onInstalled.addListener(badge.refresh);
  /** Tells the open pages of the extension. */
  async function announce(): Promise<void> {
    badge.refresh();
    broadcast({ type: "session/changed", payload: await state() });
  }
  const canReportLock = import.meta.env.BROWSER === "chrome";
  startAutoLock(session, { alarms, runtime, ...(canReportLock ? { idle } : {}) }, onError);
  // The vault may still be open from before the browser suspended the background.
  void session
    .isLocked()
    .then((isLocked) => {
      if (!isLocked) goLive();
    })
    .catch(onError);
  void restart
    .resume()
    .then(async (before) => {
      // The browser has closed the settings.
      if (before) await browser.tabs.create({ url: runtime.getURL("/options.html#desktop") });
      await (before?.isPairing ? desktop.pair() : desktop.open());
    })
    .catch(onError);
  const router = createRouter({
    extension: { id: runtime.id, baseUrl: runtime.getURL("/") },
    handlers: {
      ...autofill.handlers,
      ...confirmations.handlers,
      ...passkeys.handlers,
      ...desktop.handlers,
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
      "auth/register": async (payload) => {
        await account.register(payload);
        return null;
      },
      "account/change-password": async (payload) => {
        await account.changePassword(payload);
        return null;
      },
      "two-step/get": account.twoStep,
      "two-step/start": ({ password }) => account.startTwoStep(password),
      "two-step/enable": account.enableTwoStep,
      "two-step/new-codes": ({ password }) => account.newRecoveryCodes(password),
      "two-step/disable": async ({ password }) => {
        await account.disableTwoStep(password);
        return null;
      },
      "devices/list": account.devices,
      "devices/sign-out": async ({ deviceId }) => {
        await account.signOutDevice(deviceId);
        return null;
      },
      "clipboard/copy": async ({ text }) => {
        await clipboard.copy(text);
        return null;
      },
      "settings/get": settings.get,
      "settings/update": async (change) => {
        await settings.update(change);
        // The new timeout counts from now on.
        await session.touch();
        return null;
      },
      "account/get": async () => {
        const it = await account.remembered();
        return it && { server: it.server, email: it.email };
      },
      "sites/list": async () => {
        // Without any entry, nothing has to be decrypted, and the locked vault would look empty.
        await session.run(() => {});
        return Object.entries(await sites.list()).map(([host, it]) => ({
          ...{ host, suggestionsOff: it.suggestionsOff ?? false, neverSave: it.neverSave ?? false },
          corrections: it.corrections ?? [],
        }));
      },
      "sites/set": async ({ host, ...change }) => {
        await sites.set(host, change);
        return null;
      },
      "sites/forget-field": async ({ host, selector }) => {
        await sites.correct(host, selector, undefined);
        return null;
      },
      "sites/reset": async ({ host }) => {
        await sites.reset(host);
        return null;
      },
      "generator/generate": ({ options }) => session.run((core) => generate(core, options)),
      "generator/keep": async ({ value, copy }) => {
        await history.add(value, "");
        if (copy) await clipboard.copy(value);
        return null;
      },
      "generator/history": async () => {
        await session.run(() => {});
        return history.list();
      },
      "generator/clear-history": async () => {
        await session.run(() => {});
        await history.clear();
        return null;
      },
      "tag-filter/get": items.tagFilter,
      "tag-filter/set": async ({ tags }) => {
        await tagFilter.set(tags);
        // The badge and every open view show something else now.
        await announce();
        return null;
      },
      "items/suggest": async ({ tabId }) => {
        const origin = await originOf(tabId);
        if (origin !== null) return items.suggest(origin);
        await session.run(() => {});
        return [];
      },
      "items/search": ({ query, offset, limit, ...scope }) =>
        items.search(query, offset, limit, scope),
      "items/get": ({ itemId }) => items.get(itemId),
      "items/reveal": ({ itemId, field }) => items.reveal(itemId, field),
      "items/copy": async ({ itemId, field }) => {
        await clipboard.copy((await items.reveal(itemId, field)).value);
        return null;
      },
      "items/edit": ({ itemId }) => items.edit(itemId),
      "items/confirm": ({ itemId, password }) => reprompt.confirm(itemId, password),
      "items/folders": () => items.vault.folders(),
      "items/save": (payload) => items.save(payload),
      "items/delete": async ({ itemId, expectedRevision }) => {
        await mutations.remove(itemId, expectedRevision);
        return null;
      },
      "items/labels": async ({ query, within }) => (await items.sorting(query, within)).items,
      "items/arrange": (payload) => organizer.arrange(payload),
      "items/delete-many": ({ itemIds }) => mutations.removeAll(itemIds),
      "labels/list": () => organizer.list(),
      "labels/add-folder": async ({ name }) => {
        await organizer.addFolder(name);
        return null;
      },
      "labels/rename": async ({ kind, id, name }) => {
        const renamed = await organizer.rename(kind, id, name);
        if (kind === "tag") await tagFilter.renamed(id, renamed);
        return null;
      },
      "labels/delete": async ({ kind, id }) => {
        await organizer.remove(kind, id);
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
