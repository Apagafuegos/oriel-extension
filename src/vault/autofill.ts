import {
  chooseBest,
  isPartial,
  type Match,
  type MenuCommand,
  readMenuCommand,
} from "@/src/engine/commands.ts";
import { generatePassword, type PasswordLimits } from "@/src/engine/generate.ts";
import { type Quirk, type QuirkResult, resolveQuirks } from "@/src/engine/quirks.ts";
import { freshCode, type OneTimeCode, shouldCopyCode } from "@/src/engine/totp.ts";
import type { FieldKind, FormIntent, Part } from "@/src/protocol/kinds.ts";
import type {
  FillOutcome,
  MenuOption,
  NoticeEdit,
  NoticeView,
  Payload,
  Settings,
  SiteRules,
} from "@/src/protocol/messages.ts";
import type { ClientPort, Handlers } from "@/src/protocol/router.ts";
import type { ContentSender } from "@/src/protocol/sender.ts";
import type { CompleteCandidate } from "./candidates.ts";
import { fillOtherFrames } from "./card-frames.ts";
import { createContinuations } from "./continuation.ts";
import { createDocuments, type DocumentsOptions } from "./documents.ts";
import {
  createFills,
  type FillDocument,
  type FillOptions,
  type FillRequest,
  type FillVault,
} from "./fill.ts";
import type { GeneratorHistory } from "./generator-history.ts";
import { createMenus } from "./menu.ts";
import { createNotices, type NoticeRequest } from "./notice.ts";
import { createOpenAndFill } from "./open-and-fill.ts";
import { compareLogins, createSaveDetection, type SavedLogin } from "./save.ts";
import { siteName } from "./site-name.ts";
import type { SiteSettingsStore } from "./site-settings.ts";
import { createTabStore, type StorageArea } from "./storage.ts";
import type { TargetRequest } from "./target.ts";

// Everything that happens between a page and the vault. The parts decide for themselves. This file
// only connects them: what the user did goes in, and fills, menus and notices come out.

type Purpose = TargetRequest["purpose"];

export interface Suggestion extends Match {
  readonly name: string;
  readonly subtitle: string;
  readonly savedHost?: string;
  /** It has none of the tags of this browser, so the user has to ask for it. */
  readonly hidden?: true;
  readonly kinds: readonly Part[];
}
export interface NewLogin extends NoticeEdit {
  readonly password: string;
}
/** The unlocked vault. Everything but the first two throws while it is locked. */
export interface AutofillVault extends FillVault {
  isLocked(): Promise<boolean>;
  /** Lets the user unlock in the extension's own window. */
  unlock(): Promise<boolean>;
  /** Items for an origin, without decrypting secrets. Cards and identities fit every origin. */
  suggest(origin: string, purpose: Purpose): Promise<readonly Suggestion[]>;
  codeAt(itemId: string, time: number): Promise<OneTimeCode>;
  loginsFor(origin: string): Promise<readonly SavedLogin[]>;
  folders(): Promise<readonly { readonly id: string; readonly name: string }[]>;
  saveLogin(login: NewLogin): Promise<void>;
  /** Moves `previousPassword` to the password history of the item. */
  updateLogin(
    itemId: string,
    login: NewLogin & { readonly previousPassword: string },
  ): Promise<void>;
}

export interface AutofillOptions
  extends Pick<FillOptions, "confirm" | "verify" | "registrableDomain" | "allowedFrames">,
    DocumentsOptions {
  readonly vault: AutofillVault;
  readonly settings: () => Promise<
    Pick<Settings, "inlineMenu" | "accessibleMenu" | "continueSignIn" | "copyTotpAfterFill">
  >;
  readonly sites: SiteSettingsStore;
  readonly history: GeneratorHistory;
  readonly quirks: readonly Quirk[];
  /** `storage.session` */
  readonly session: StorageArea;
  /** Passkeys that a page wants to have offered next to its fields. */
  readonly passkeys?: {
    offersFor(sender: ContentSender): Promise<readonly MenuOption[]>;
    /** `isProven` says whether the menu could prove that the user saw it. */
    choose(sender: ContentSender, optionId: string, isProven: boolean): Promise<void>;
  };
  readonly wakeAt: (name: string, time: number | null) => void;
  /** Copies and clears again later, see the clipboard settings. */
  readonly copy: (text: string) => Promise<void>;
  /** Opens the toolbar popup, where the user chooses or unlocks. */
  readonly openChooser: (tabId: number, itemId?: string) => void;
  /** Opens an address in front of the user. */
  readonly openTab: (url: string) => Promise<number | undefined>;
}

interface Focus {
  readonly fieldRef: string;
  readonly kind: FieldKind;
  readonly intent: FormIntent;
  readonly limits: PasswordLimits;
  /** The page wants passkeys to be offered here. */
  readonly webauthn: boolean;
}
/** A password that was filled a short time ago. */
interface FilledLogin {
  readonly itemId: string;
  readonly origin: string;
  readonly expiresAt: number;
}

const RECENT_MS = 5 * 60_000;
const GENERATED = "generated";
const NEW_PASSWORDS = ["newPassword", "confirmPassword"] as const;
const IDENTIFIERS: readonly FieldKind[] = ["username", "email", "phone"];
/** What a step of a quirk leaves of an item. */
const STEP_PARTS: Readonly<Record<NonNullable<QuirkResult["step"]>, readonly Part[]>> = {
  ...{ identifier: IDENTIFIERS, password: ["currentPassword"], totp: ["totp"] },
};
const isNewPassword = (kind: FieldKind) => (NEW_PASSWORDS as readonly FieldKind[]).includes(kind);
const LOGIN_FIELDS: readonly FieldKind[] = [
  ...[...IDENTIFIERS, ...NEW_PASSWORDS],
  ...(["currentPassword", "totp", "apiKey", "apiSecret"] as const),
];
const hostOf = (origin: string) => new URL(origin).hostname;

function purposeOf(focus: Focus | undefined): Purpose {
  if (focus?.intent === "payment") return "card";
  if (focus?.intent === "identity" || focus?.intent === "sign-up") return "identity";
  return "login";
}

/**
 * Whether the user should learn that there is nothing to choose, because the vault is locked or has
 * no item. In an address or a card, that would only cover the form, field after field.
 */
const isWorthTelling = (focus: Focus) =>
  isNewPassword(focus.kind) || (purposeOf(focus) === "login" && LOGIN_FIELDS.includes(focus.kind));

export function createAutofill(options: AutofillOptions) {
  const { vault, settings, sites, history, quirks, copy, openChooser, registrableDomain } = options;
  const now = () => Date.now();
  const background = { area: options.session, now, wakeAt: options.wakeAt };

  const documents = createDocuments(options);
  const notices = createNotices(documents);
  const menus = createMenus();
  const recent = createTabStore<FilledLogin>({ ...background, key: "filled" });
  const focuses = new Map<ClientPort, Focus>();
  const steps = new WeakMap<ClientPort, QuirkResult["step"]>();
  const expect = (document: FillDocument) =>
    void documents.post(document, { type: "form/expect", payload: {} });

  /** The vault with codes that are still valid when they arrive. */
  const source: FillVault = {
    describe: (itemId) => vault.describe(itemId),
    match: (itemId, origin) => vault.match(itemId, origin),
    async reveal(itemId, parts) {
      const saved = parts.filter((part) => part !== "totp");
      const values = new Map(saved.length === 0 ? [] : await vault.reveal(itemId, saved));
      if (saved.length < parts.length) {
        const { code } = await freshCode((time) => vault.codeAt(itemId, time));
        values.set("totp", code);
      }
      return values;
    },
  };
  const fills = createFills({ ...options, vault: source });

  const continuations = createContinuations({
    ...background,
    fill: fills.fill,
    async matches(itemId, { sender }) {
      if (sender.origin === null) return false;
      const match = await vault.match(itemId, sender.origin).catch(() => null);
      return match?.matches === true && !match.schemeDowngrade;
    },
    expect,
    async onContinued({ sender }, itemId) {
      const [login] = await suggestionFor(sender.origin, itemId);
      if (login === undefined) return;
      const { name, subtitle: username } = login;
      await notices.show({ tabId: sender.tabId, view: { type: "continued", name, username } });
    },
  });
  const opened = createOpenAndFill({
    ...{ ...background, vault, documents, expect, openTab: options.openTab, fill },
    async onRefused(tabId, code) {
      const outcome = { status: "cancelled", code } as const;
      const view = { type: "result", outcome, copyable: [], isCodeCopied: false } as const;
      await notices.show({ tabId, view });
    },
  });
  const suggestionFor = async (origin: string | null, itemId: string) =>
    origin === null
      ? []
      : (await vault.suggest(origin, "login")).filter((it) => it.itemId === itemId);

  const site = (origin: string) => {
    const { protocol, hostname } = new URL(origin);
    return `${protocol}//${registrableDomain(hostname) ?? hostname}`;
  };
  const saves = createSaveDetection({
    ...background,
    isSameSite: (a, b) => site(a) === site(b),
    // Not known while the vault is locked. Then the offer decides after unlocking.
    isWanted: async (origin) => !(await sites.get(hostOf(origin))).neverSave,
    documentsIn: documents.inTab,
    ...{ expect, wake: options.wake },
    onAccepted: (tabId, candidate, isUnclear) => void offerToSave(tabId, candidate, isUnclear),
    onDropped: notices.closeOffer,
  });

  documents.onReady(async (document) => {
    await sendRules(document);
    const { tabId } = document.sender;
    // All have to be asked, because each may end something that was meant for another site.
    const isExpected = [
      ...[await continuations.isWaiting(document), await saves.isWaiting(tabId)],
      await opened.isWaiting(document),
    ];
    if (isExpected.includes(true)) expect(document);
  });
  documents.onGone((document) => {
    focuses.delete(document.port);
    void saves.gone(document);
  });

  // Rules for single sites

  const hasRules = new WeakSet<ClientPort>();
  async function sendRules(document: FillDocument): Promise<void> {
    const { port, sender } = document;
    if (sender.origin === null) return;
    const host = hostOf(sender.origin);
    const { rules, step } = resolveQuirks(quirks, host, documents.pathOf(document));
    steps.set(port, step);
    const { corrections = [] } = await sites.get(host);
    // The user knows better than we do.
    const payload: SiteRules = { ...rules, fields: [...corrections, ...rules.fields] };
    const { fields, strategy, events, submit } = payload;
    const isEmpty = fields.length === 0 && !strategy && !events && !submit;
    if (isEmpty && !hasRules.has(port)) return;
    hasRules.add(port);
    documents.post(document, { type: "page/rules", payload });
  }

  /** Corrections that wait for the document to say which field is meant. */
  const corrections = new WeakMap<ClientPort, { readonly kind: FieldKind | null | undefined }>();
  async function correct(document: FillDocument, selector: string | undefined): Promise<void> {
    const { port, sender } = document;
    const correction = corrections.get(port);
    corrections.delete(port);
    if (correction === undefined || sender.origin === null) return;
    const { tabId } = sender;
    if (selector === undefined) {
      await notices.show({ tabId, view: { type: "message", text: "not-located" } });
      return;
    }
    const { kind } = correction;
    await sites.correct(hostOf(sender.origin), selector, kind);
    await sendRules(document);
    const text = kind === undefined ? "field-reset" : "field-corrected";
    await notices.show({ tabId, view: { type: "message", text } });
  }

  // Filling

  /**
   * Fills because the user asked for it just now, and tells them if something is missing. With
   * `isRetried`, the caller may keep that from them because it tries again.
   */
  async function fill(
    request: FillRequest,
    isRetried?: (outcome: FillOutcome) => boolean,
  ): Promise<FillOutcome> {
    const { document, itemId } = request;
    const { tabId } = document.sender;
    // The user did not wait for the login that the launcher has opened this tab for.
    if (isRetried === undefined) await opened.end(tabId);
    const step = steps.get(document.port);
    const narrowed =
      request.kinds === undefined && step !== undefined
        ? { ...request, kinds: STEP_PARTS[step] }
        : request;
    const item = await (request.source ?? vault).describe(itemId);
    let outcome = await fills.fill(narrowed);
    if (item?.purpose === "card") {
      outcome = await fillOtherFrames(narrowed, outcome, item.kinds, {
        ...{ fill: fills.fill, documents },
      });
    }
    if (isRetried?.(outcome) === true) return outcome;
    const { origin } = document.sender;
    const hasPassword = outcome.status === "done" && outcome.filled.includes("currentPassword");
    if (hasPassword && origin !== null && request.source === undefined) {
      await recent.set(tabId, { itemId, origin, expiresAt: now() + RECENT_MS });
    }
    let isCodeCopied = false;
    if (item?.purpose === "login" && request.source === undefined) {
      const { continueSignIn, copyTotpAfterFill } = await settings();
      if (continueSignIn) await continuations.begin(request, outcome, item.kinds);
      if (shouldCopyCode(outcome, item.kinds.includes("totp"), copyTotpAfterFill)) {
        await copy((await freshCode((time) => vault.codeAt(itemId, time))).code);
        isCodeCopied = true;
      }
    }
    if (request.fromPopup !== true) await report(request, outcome, isCodeCopied);
    else if (isCodeCopied) await notices.show({ tabId, view: { type: "code-copied" } });
    return outcome;
  }

  async function report(
    { document, itemId, source: other }: FillRequest,
    outcome: FillOutcome,
    isCodeCopied: boolean,
  ): Promise<void> {
    const { tabId } = document.sender;
    const isComplete =
      outcome.status === "done" && !isPartial(outcome) && outcome.filled.length > 0;
    if (isComplete) {
      if (isCodeCopied) await notices.show({ tabId, view: { type: "code-copied" } });
      return;
    }
    // The user said no, or has left the page.
    if (outcome.status === "cancelled" && /^(?:NotConfirmed|TargetChanged)$/.test(outcome.code)) {
      return;
    }
    const missing = outcome.status === "done" ? [...outcome.skipped, ...outcome.failed] : [];
    const item = other === undefined ? await vault.describe(itemId) : null;
    const copyable = missing
      .map(({ kind }) => kind)
      .filter((kind) => item?.kinds.includes(kind) && !item.guarded?.includes(kind));
    const view: NoticeView = { type: "result", outcome, copyable, isCodeCopied };
    await notices.show({
      ...{ tabId, view },
      async onResponse({ action, kind }) {
        if (action !== "copy" || kind === undefined || !copyable.includes(kind)) return undefined;
        const value = (await source.reveal(itemId, [kind])).get(kind);
        if (value !== undefined) await copy(value);
        return view;
      },
    });
  }

  function generate(document: FillDocument, focus: Focus | undefined): Promise<FillOutcome> {
    const { origin } = document.sender;
    return fill({
      ...{ document, itemId: GENERATED, mode: "user" },
      ...(focus !== undefined && isNewPassword(focus.kind) ? { fieldRef: focus.fieldRef } : {}),
      source: {
        describe: async () => ({ purpose: "login", kinds: NEW_PASSWORDS }),
        // Belongs to no item, so it fits the page that it is made for.
        match: async () => ({ matches: true, schemeDowngrade: false }),
        async reveal(_, parts) {
          const password = generatePassword(focus?.limits ?? {});
          if (password === null || origin === null) return new Map();
          // First the history, then the page. A crash in between loses nothing.
          await history.add(password, origin);
          return new Map(parts.map((part) => [part, password]));
        },
      },
    });
  }

  // The inline menu

  async function optionsFor(document: FillDocument, focus: Focus): Promise<MenuOption[]> {
    const { kind, limits } = focus;
    const { origin } = document.sender;
    if (origin === null) return [];
    if (isNewPassword(kind)) {
      if (generatePassword(limits) === null) return [];
      const subtitle = "Stored in your generator history";
      return [{ optionId: GENERATED, kind: "generated", title: "Generate a password", subtitle }];
    }
    const purpose = purposeOf(focus);
    const isWanted = ({ kinds }: Suggestion) =>
      kinds.includes(kind) || (IDENTIFIERS.includes(kind) && kinds.includes("username"));
    const found = (await vault.suggest(origin, purpose)).filter(isWanted);
    const options = await Promise.all(
      found.map(async ({ itemId, name, subtitle, savedHost, hidden }): Promise<MenuOption[]> => {
        const request = { document, itemId, mode: "user" } as const;
        if (!(await fills.isAllowed(request, purpose))) return [];
        const option = {
          ...{ optionId: itemId, title: name, subtitle },
          ...(savedHost === undefined ? {} : { savedHost }),
          ...(hidden === undefined ? {} : { hidden }),
        };
        if (kind !== "totp") return [{ ...option, kind: purpose }];
        // The frame learns how long the code lasts, and not the code.
        const { validUntil, periodSeconds } = await vault.codeAt(itemId, now());
        return [{ ...option, kind, countdown: { validUntil, periodSeconds } }];
      }),
    );
    return options.flat();
  }

  async function offerMenu(document: FillDocument, focus: Focus): Promise<void> {
    const { port, sender } = document;
    if (sender.origin === null) return;
    const { inlineMenu, accessibleMenu: accessible } = await settings();
    if (!inlineMenu || (await sites.get(hostOf(sender.origin))).suggestionsOff) return;
    const isLocked = await vault.isLocked();
    const offered =
      (isLocked || !focus.webauthn ? [] : await options.passkeys?.offersFor(sender)) ?? [];
    const found = isLocked ? [] : [...offered, ...(await optionsFor(document, focus))];
    const isPasskey = (id: string) => offered.some(({ optionId }) => optionId === id);
    // The user may be somewhere else by now.
    if (focuses.get(port) !== focus) return;
    if (found.every(({ hidden }) => hidden) && !isWorthTelling(focus)) {
      // An earlier menu of this field may offer a passkey that the page no longer wants.
      menus.close(document);
      return;
    }
    menus.open({
      ...{ document, fieldRef: focus.fieldRef },
      view: {
        state: isLocked ? "locked" : found.length === 0 ? "empty" : "ready",
        ...{ options: found, accessible },
      },
      onChosen(itemId) {
        if (isPasskey(itemId)) void options.passkeys?.choose(sender, itemId, true);
        else if (itemId === GENERATED) void generate(document, focus);
        else void fill({ document, itemId, fieldRef: focus.fieldRef, mode: "user" });
      },
      onHandoff(itemId) {
        if (isPasskey(itemId)) void options.passkeys?.choose(sender, itemId, false);
        else openChooser(sender.tabId, itemId);
      },
    });
  }

  // Saving

  async function offerToSave(
    tabId: number,
    { origin, username = "" }: CompleteCandidate,
    uncertain: boolean,
  ): Promise<void> {
    const host = hostOf(origin);
    // Only once the core is there, which knows the domains. An open vault has loaded it.
    const newName = () => siteName(host, registrableDomain);

    /** What to offer for the current candidate, or nothing if it needs no saving. */
    async function look(): Promise<
      { view: NoticeView & { type: "save" }; login: SavedLogin | null } | undefined
    > {
      const candidate = await saves.candidateIn(tabId);
      if (candidate?.password === undefined) return undefined;
      const base = { type: "save", uncertain, username, uri: origin } as const;
      if (await vault.isLocked()) {
        const view = { ...base, mode: "save", locked: true, name: newName(), folders: [] } as const;
        return { view, login: null };
      }
      if ((await sites.get(host)).neverSave) return undefined;
      const complete = { ...candidate, password: candidate.password };
      const found = compareLogins(complete, await vault.loginsFor(origin));
      if (found.result === "known") return undefined;
      const folders = await vault.folders();
      const login = found.result === "changed" ? found.login : null;
      const about =
        login === null ? { name: newName() } : { name: login.name, username: login.username };
      const mode = login === null ? "save" : "update";
      return { view: { ...base, folders, locked: false, mode, ...about }, login };
    }

    let offer = await look();
    if (offer === undefined) return saves.drop(tabId);
    await notices.show({
      ...{ tabId, view: offer.view, follows: true },
      async onResponse({ action, edit }) {
        const current = offer;
        if (current === undefined || action === "dismiss") {
          await saves.drop(tabId);
          return undefined;
        }
        if (current.view.locked && !(await vault.unlock())) return current.view;
        if (action === "never") {
          await sites.set(host, { neverSave: true });
          await saves.drop(tabId);
          return undefined;
        }
        if (current.view.locked) {
          offer = await look();
          // The vault knows more now. Changing an item was not what the user agreed to.
          if (offer?.view.mode === "update") return offer.view;
        }
        const candidate = await saves.candidateIn(tabId);
        if (offer === undefined || candidate?.password === undefined) {
          await saves.drop(tabId);
          return undefined;
        }
        const { name, username: user, uri, folderId } = { ...offer.view, ...edit };
        const login: NewLogin = {
          ...{ name, username: user, password: candidate.password },
          uri: /^https?:\/\//.test(uri) && URL.canParse(uri) ? uri : origin,
          ...(folderId === undefined ? {} : { folderId }),
        };
        const { login: saved } = offer;
        const mode = action === "update" && saved !== null ? "update" : "save";
        if (mode === "update" && saved !== null) {
          await vault.updateLogin(saved.itemId, { ...login, previousPassword: saved.password });
        } else await vault.saveLogin(login);
        await saves.drop(tabId);
        return { type: "saved", mode, name };
      },
    });
  }

  // Commands

  /** The document that the user is in. Without one, the page itself. */
  async function currentDocument(tabId: number, frameId?: number): Promise<FillDocument | null> {
    if (frameId !== undefined && frameId !== 0) return documents.frame(tabId, frameId);
    const inTab = documents.inTab(tabId);
    const focused = [...focuses.keys()].findLast((port) => inTab.some((it) => it.port === port));
    const inUse = frameId === undefined && inTab.find(({ port }) => port === focused);
    return inUse || documents.top(tabId, 2_000);
  }

  /** Fills the clear best match into the page, or lets the user choose. */
  async function fillBest(tabId: number, frameId?: number): Promise<void> {
    if (await vault.isLocked()) return openChooser(tabId);
    const document = await currentDocument(tabId, frameId);
    const origin = document?.sender.origin ?? null;
    if (document === null || origin === null) return openChooser(tabId);
    const focus = focuses.get(document.port);
    const found = await vault.suggest(origin, purposeOf(focus));
    const best = chooseBest(found.filter(({ hidden }) => !hidden));
    // The popup can also show what the tags of this browser leave out.
    const isLeftOut = best.choice === "nothing" && found.length > 0;
    if (best.choice === "ask" || isLeftOut) return openChooser(tabId);
    // Without the field, so that nothing uncertain is filled.
    if (best.choice === "fill") {
      await fill({ document, itemId: best.itemId, mode: "user" });
      return;
    }
    const outcome = { status: "cancelled", code: "NotFound" } as const;
    const view = { type: "result", outcome, copyable: [], isCodeCopied: false } as const;
    await notices.show({ tabId, view });
  }

  async function runMenuCommand(it: MenuCommand, tabId: number, frameId: number): Promise<void> {
    if (it.command === "fill") return fillBest(tabId, frameId);
    const document = await currentDocument(tabId, frameId);
    const origin = document?.sender.origin ?? null;
    if (document === null || origin === null) return;
    // Everything else is written to encrypted storage.
    if ((await vault.isLocked()) && !(await vault.unlock())) return;
    if (it.command === "generate") {
      await generate(document, focuses.get(document.port));
    } else if (it.command === "correct") {
      corrections.set(document.port, { kind: it.kind });
      documents.post(document, { type: "field/locate", payload: {} });
    } else {
      const { suggestionsOff = false } = await sites.get(hostOf(origin));
      await sites.set(hostOf(origin), { suggestionsOff: !suggestionsOff });
      if (!suggestionsOff) menus.closeAll();
    }
  }

  const handlers = {
    ...fills.handlers,
    ...menus.handlers,
    ...notices.handlers,
    "page/ready": ({ path }, document) => {
      documents.ready(document, path);
      return null;
    },
    "field/focused": ({ fieldRef, kinds, intent, webauthn, limits = {} }, document) => {
      documents.seen(document);
      const [first] = kinds;
      if (first === undefined) return null;
      const focus = { fieldRef, kind: first.kind, intent, limits, webauthn };
      // The latest one is the last in the map.
      focuses.delete(document.port);
      focuses.set(document.port, focus);
      void offerMenu(document, focus);
      return null;
    },
    "field/released": (_, { port }) => {
      focuses.delete(port);
      return null;
    },
    "field/located": async ({ selector }, document) => {
      await correct(document, selector);
      return null;
    },
    "form/shown": async ({ kinds }, document) => {
      documents.seen(document);
      await Promise.all([
        ...[continuations.shown(document, kinds), saves.shown(document, kinds)],
        opened.shown(document, kinds),
      ]);
      return null;
    },
    "save/candidate": async (captured: Payload<"save/candidate">, document) => {
      documents.seen(document);
      if (!agentFills.has(document.port)) await saves.submitted(document, captured);
      return null;
    },
    "menu/closed": (payload, document) => {
      notices.lost(document, payload.token);
      return menus.handlers["menu/closed"](payload, document);
    },
    /** From the popup, which shows the result itself. */
    "fill/request": async ({ tabId, itemId }) => {
      const document = await currentDocument(tabId);
      return document === null
        ? { status: "cancelled", code: "NoResponse" }
        : fill({ document, itemId, mode: "user", fromPopup: true });
    },
  } satisfies Handlers;

  /** Documents that are being filled for an agent. What they submit is saved already. */
  const agentFills = new WeakSet<ClientPort>();
  /** What `src/agent` needs. An agent gets no menu, no next step and no notice of a result. */
  const forAgents = {
    ...{ documents, notices, vault: source, fill: fills.fill },
    /** While `run` goes on, nothing that the document submits is offered for saving. */
    async withoutSaving<T>({ port }: FillDocument, run: () => Promise<T>): Promise<T> {
      agentFills.add(port);
      return run().finally(() => agentFills.delete(port));
    },
    /** The button that the reviewed rules for this page name. */
    submitOf(document: FillDocument): string | null {
      const { origin } = document.sender;
      if (origin === null) return null;
      const { rules } = resolveQuirks(quirks, hostOf(origin), documents.pathOf(document));
      return rules.submit ?? null;
    },
  };

  return {
    handlers,
    forAgents,
    fill,
    fillBest,
    /** For the launcher of the desktop app. */
    openAndFill: opened.open,
    documents,
    notify: (request: NoticeRequest) => notices.show(request),
    /** The login whose password was filled in this tab and for this origin a short time ago. */
    async recentlyFilled({ tabId, origin }: ContentSender): Promise<string | null> {
      const it = await recent.get(tabId);
      return it !== undefined && it.origin === origin ? it.itemId : null;
    },
    /** A page has begun or stopped to wait for a passkey. */
    offersChanged({ tabId, frameId, origin }: ContentSender, isMore: boolean): void {
      for (const document of documents.inTab(tabId)) {
        const { sender, port } = document;
        const focus = focuses.get(port);
        if (sender.frameId !== frameId || sender.origin !== origin || !focus?.webauthn) continue;
        // Without a menu, nothing has to disappear.
        if (isMore || menus.isOpen(document)) void offerMenu(document, focus);
      }
    },
    async contextMenu(id: string | number, tabId: number, frameId: number): Promise<void> {
      const command = readMenuCommand(id);
      if (command !== null) await runMenuCommand(command, tabId, frameId);
    },
    /** A page has loaded. It may be the next step, but have no reason to connect by itself. */
    async tabLoaded(tabId: number): Promise<void> {
      const isExpected = await Promise.all([
        ...[saves.isWaiting(tabId), continuations.isWaitingIn(tabId), opened.isWaitingIn(tabId)],
      ]);
      if (isExpected.includes(true)) await documents.top(tabId);
    },
    async tabClosed(tabId: number): Promise<void> {
      notices.close(tabId);
      await Promise.all([
        ...[saves.drop(tabId), continuations.end(tabId), recent.delete(tabId)],
        opened.end(tabId),
      ]);
    },
    /** The vault was locked. Nothing that came from it or was meant for it may stay. */
    async locked(): Promise<void> {
      menus.closeAll();
      notices.closeAll();
      await Promise.all([saves.clear(), continuations.clear(), recent.clear(), opened.clear()]);
    },
    async unlocked(): Promise<void> {
      await Promise.all(documents.all().map(sendRules));
    },
    /** An alarm that `wakeAt` has asked for. */
    async alarm(name: string): Promise<void> {
      for (const sweep of [saves.sweep, continuations.sweep, opened.sweep]) {
        if (sweep.name === name) await sweep.run();
      }
      if (recent.name === name) await recent.sweep();
    },
  };
}
export type Autofill = ReturnType<typeof createAutofill>;
export type ForAgents = Autofill["forAgents"];
