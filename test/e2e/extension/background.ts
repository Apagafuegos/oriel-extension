import { browser } from "wxt/browser";
import type { FieldKind, Part } from "@/src/protocol/kinds.ts";
import type { FillOutcome, Payload, WebAuthnOutcome } from "@/src/protocol/messages.ts";
import { type ClientPort, createRouter, type Handlers } from "@/src/protocol/router.ts";
import type { ContentSender } from "@/src/protocol/sender.ts";
import { type AutofillVault, createAutofill, type NewLogin } from "@/src/vault/autofill.ts";
import { listenToBrowser, wakeAt, windowConfirmations } from "@/src/vault/browser.ts";
import { createGeneratorHistory } from "@/src/vault/generator-history.ts";
import { createPageScripts } from "@/src/vault/page-scripts.ts";
import { createSiteSettings } from "@/src/vault/site-settings.ts";
import { createItems } from "./items.ts";

// The real background with a vault that is only a table. Tests control it through
// `globalThis.harness` in the service worker.

type Ceremony = "webauthn/create" | "webauthn/get";
interface PasskeyRequest {
  readonly type: Ceremony;
  readonly origin: string;
  readonly payload: Payload<Ceremony>;
}
/** Ends the requests for passkeys that still wait, by their names. */
const passkeyAnswers = new Map<string, (outcome: WebAuthnOutcome) => void>();

interface FocusedField {
  readonly document: { readonly sender: ContentSender; readonly port: ClientPort };
  readonly fieldRef: string;
}
let focused: FocusedField | null = null;
let count = 0;
let hold: Promise<void> | null = null;
let endHold = () => {};

const ITEMS = createItems();
const PERIOD_MS = 30_000;

const harness = {
  /** What the user answers when asked about a frame of another site, and what was asked. */
  answer: true,
  questions: [] as { origin: string; topOrigin: string }[],
  /** Asks in the real window instead. */
  asksInWindow: false,
  /** Items that were decrypted. */
  revealed: [] as string[],
  /** Items whose decryption has begun. */
  asked: 0,
  /** Offers a menu for every focused field. */
  menu: false,
  accessible: false,
  continueSignIn: true,
  copyTotpAfterFill: false,
  isLocked: false,
  /** Whether the user unlocks when asked to. */
  unlocks: true,
  /** Items that somebody chose in a menu. Each one is a decision that is taken for the user's. */
  chosen: [] as string[],
  /** Menus that the page tampered with too often. */
  tampered: 0,
  /** Token that the latest menu presented. Only for tests that assume it became known. */
  token: "",
  /** Outcome of the latest fill, or `null` while it runs. */
  outcome: null as FillOutcome | null,
  /** What went into the vault. */
  saved: [] as NewLogin[],
  updated: [] as (NewLogin & { readonly itemId: string; readonly previousPassword: string })[],
  copied: [] as string[],
  /** Tabs for which the popup was opened. */
  choosers: [] as number[],
  passkeys: {
    /** Without an answer, requests wait for `answer`. */
    immediate: { outcome: "native" } as WebAuthnOutcome | null,
    /** Whether the user is asked. */
    prompts: false,
    requests: [] as PasskeyRequest[],
    cancelled: [] as string[],
  },
  /** Ends the latest request for a passkey. */
  answerPasskey(outcome: WebAuthnOutcome): void {
    const { requestId = "" } = harness.passkeys.requests.at(-1)?.payload ?? {};
    passkeyAnswers.get(requestId)?.(outcome);
  },
  generated: () => history.list(),
  /** What the browser keeps for the extension, to look for leftovers. */
  stored: async () => ({
    session: JSON.stringify(await browser.storage.session.get(null)),
    local: JSON.stringify(await browser.storage.local.get(null)),
  }),
  correct: (host: string, selector: string, kind: FieldKind | null) =>
    sites.correct(host, selector, kind),
  async lock(): Promise<void> {
    harness.isLocked = true;
    await autofill.locked();
  },
  /** The entry of the context menu, on the document whose field had the focus last. */
  async contextMenu(id: string): Promise<void> {
    if (focused === null) throw new Error("No field was focused");
    const { tabId, frameId } = focused.document.sender;
    await autofill.contextMenu(id, tabId, frameId);
  },
  /** How often a field was focused, and where last. */
  focused: () => ({ count, origin: focused?.document.sender.origin ?? null }),
  /** Fills the document whose field had the focus last. */
  start(itemId: string): void {
    if (focused === null) throw new Error("No field was focused");
    harness.outcome = null;
    const { document, fieldRef } = focused;
    void autofill.fill({ document, fieldRef, itemId, mode: "user" }).then((outcome) => {
      harness.outcome = outcome;
    });
  },
  /** Makes decryption wait, so that a test can act in between. */
  holdDecryption(): void {
    hold = new Promise((resolve) => {
      endHold = resolve;
    });
  },
  releaseDecryption(): void {
    hold = null;
    endHold();
  },
};
export type Harness = typeof harness;
(globalThis as { harness?: Harness }).harness = harness;

const hostOf = (origin: string) => new URL(origin).hostname;
const whileUnlocked = () => {
  if (harness.isLocked) throw new Error("Locked");
};
const vault: AutofillVault = {
  isLocked: async () => harness.isLocked,
  async unlock() {
    if (harness.unlocks) harness.isLocked = false;
    return harness.unlocks;
  },
  async describe(itemId) {
    whileUnlocked();
    const item = ITEMS[itemId];
    if (item === undefined) return null;
    const { purpose, values, hasCode, guarded = [] } = item;
    const kinds = [...(Object.keys(values) as Part[]), ...(hasCode ? (["totp"] as const) : [])];
    return { purpose, kinds, guarded };
  },
  async match(itemId, origin) {
    whileUnlocked();
    const { hosts } = ITEMS[itemId] ?? {};
    return hosts === undefined
      ? null
      : { matches: hosts.includes(hostOf(origin)), schemeDowngrade: false };
  },
  async reveal(itemId, kinds) {
    whileUnlocked();
    harness.asked++;
    await hold;
    harness.revealed.push(itemId);
    const values = ITEMS[itemId]?.values ?? {};
    return new Map(kinds.map((kind) => [kind, values[kind] ?? ""]));
  },
  async suggest(origin, purpose) {
    whileUnlocked();
    return Object.entries(ITEMS).flatMap(([itemId, item]) => {
      const { hosts, values, hasCode, name } = item;
      if (item.purpose !== purpose) return [];
      if (hosts !== undefined && !hosts.includes(hostOf(origin))) return [];
      const kinds = [...(Object.keys(values) as Part[]), ...(hasCode ? (["totp"] as const) : [])];
      return [{ itemId, exactHost: true, name, subtitle: values.username ?? "", kinds }];
    });
  },
  async codeAt(_, time) {
    const counter = Math.floor(time / PERIOD_MS);
    return { code: "123456", validUntil: (counter + 1) * PERIOD_MS, periodSeconds: 30 };
  },
  async loginsFor(origin) {
    whileUnlocked();
    return Object.entries(ITEMS).flatMap(([itemId, { hosts, name, values }]) =>
      hosts?.includes(hostOf(origin))
        ? [
            {
              ...{ itemId, name, username: values.username ?? "" },
              password: values.currentPassword ?? "",
            },
          ]
        : [],
    );
  },
  folders: async () => [{ id: "work", name: "Work" }],
  async saveLogin(login) {
    whileUnlocked();
    harness.saved.push(login);
    ITEMS[`saved${harness.saved.length}`] = {
      ...{ name: login.name, purpose: "login", hosts: [hostOf(login.uri)] },
      values: { username: login.username, currentPassword: login.password },
    };
  },
  async updateLogin(itemId, login) {
    whileUnlocked();
    harness.updated.push({ ...login, itemId });
    const item = ITEMS[itemId];
    if (item === undefined) throw new Error("No such item");
    const values = { ...item.values, username: login.username, currentPassword: login.password };
    ITEMS[itemId] = { ...item, values };
  },
};

/** Stands for the keys of the vault. Enough to show what would be readable without them. */
const sealer = {
  async seal(text: string) {
    whileUnlocked();
    return btoa(encodeURIComponent(text));
  },
  async open(sealed: string) {
    whileUnlocked();
    return decodeURIComponent(atob(sealed));
  },
};
const { local, session } = browser.storage;
const history = createGeneratorHistory({ ...sealer, area: local, now: () => Date.now() });
const sites = createSiteSettings({ ...sealer, area: local });
const confirmations = windowConfirmations(async () => ({ isConfirmed: false, retryAt: null }));

const scripts = createPageScripts({
  ...{ browser, target: "chrome", onChanged: () => {} },
  onError: (error) => console.error(error),
});
// The other tests have the content script in their manifest. Firefox says null when there is none.
if (!browser.runtime.getManifest().content_scripts) scripts.listen();

const autofill = createAutofill({
  ...{ vault, sites, history, session, wakeAt, wake: scripts.wake },
  settings: async () => ({
    ...{ inlineMenu: harness.menu, accessibleMenu: harness.accessible },
    ...{ continueSignIn: harness.continueSignIn, copyTotpAfterFill: harness.copyTotpAfterFill },
  }),
  quirks: [
    {
      ...{ id: "quirk", site: "quirk.pk.test", fixture: "", issue: "" },
      fields: [{ selector: "#odd", kind: "username" }],
      ignore: ["#trap"],
    },
  ],
  copy: async (text) => {
    harness.copied.push(text);
  },
  openChooser: (tabId) => harness.choosers.push(tabId),
  openTab: async () => undefined,
  // Treats `pk.test` like a public suffix, so that its hosts are different sites.
  registrableDomain: (host) => host.split(".").slice(-3).join("."),
  confirm: async (question) => {
    const { origin, topOrigin } = question;
    harness.questions.push({ origin, topOrigin });
    return harness.asksInWindow ? confirmations.ask(question) : harness.answer;
  },
});

const passkeyHandler =
  <T extends Ceremony>(type: T) =>
  (
    payload: Payload<T>,
    { sender, port }: { readonly sender: ContentSender; readonly port: ClientPort },
  ): WebAuthnOutcome | Promise<WebAuthnOutcome> => {
    const { passkeys } = harness;
    const { requestId } = payload;
    passkeys.requests.push({ type, origin: sender.origin ?? "", payload });
    if (passkeys.prompts) {
      port.postMessage({ v: 1, id: "", type: "webauthn/prompt", payload: { requestId } });
    }
    return passkeys.immediate ?? new Promise((resolve) => passkeyAnswers.set(requestId, resolve));
  };

const router = createRouter({
  extension: { id: browser.runtime.id, baseUrl: browser.runtime.getURL("/") },
  handlers: {
    ...autofill.handlers,
    ...confirmations.handlers,
    "webauthn/create": passkeyHandler("webauthn/create"),
    "webauthn/get": passkeyHandler("webauthn/get"),
    "webauthn/cancel": ({ requestId }) => {
      harness.passkeys.cancelled.push(requestId);
      return null;
    },
    "menu/claim": (payload, context) => {
      const view = autofill.handlers["menu/claim"](payload, context);
      harness.token = payload.token;
      return view;
    },
    "menu/activate": (payload, context) => {
      const reply = autofill.handlers["menu/activate"](payload, context);
      harness.chosen.push(payload.optionId);
      return reply;
    },
    "menu/closed": (payload, context) => {
      if (payload.reason === "tampered") harness.tampered++;
      return autofill.handlers["menu/closed"](payload, context);
    },
    "field/focused": (payload, document) => {
      focused = { document, fieldRef: payload.fieldRef };
      count++;
      return autofill.handlers["field/focused"](payload, document);
    },
  } satisfies Handlers,
  onRejected: (rejection) => console.error("Message rejected", rejection),
});
browser.runtime.onConnect.addListener(router.onConnect);
browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void router.onMessage(message, sender).then(sendResponse);
  return true;
});
listenToBrowser(autofill);
