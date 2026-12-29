import * as v from "valibot";
import type { ErrorCode } from "./errors.ts";
import { FIELD_KINDS, type FieldKind, FORM_INTENTS, type Part, SKIP_REASONS } from "./kinds.ts";
import type { SenderClass } from "./sender.ts";

// Building blocks. Every string and array has a limit, and every object refuses extra properties.

/** `strictObject` alone also accepts arrays and maps when no property is required. */
const isPlainObject = (value: unknown): boolean => {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
const object = <const T extends v.ObjectEntries>(entries: T) =>
  v.pipe(v.custom<object>(isPlainObject), v.strictObject(entries));
const text = (maxLength: number) => v.pipe(v.string(), v.maxLength(maxLength));
const integer = (min: number, max: number) =>
  v.pipe(v.number(), v.safeInteger(), v.minValue(min), v.maxValue(max));
const list = <T extends v.GenericSchema>(item: T, maxLength: number) =>
  v.pipe(v.array(item), v.maxLength(maxLength));
const pattern = (maxLength: number, regex: RegExp) =>
  v.pipe(v.string(), v.maxLength(maxLength), v.regex(regex));

/** Identifiers that the extension makes up itself: requests, fills, menus and fields. */
const reference = pattern(64, /^[A-Za-z0-9_-]+$/);
const itemId = v.pipe(v.string(), v.maxLength(36), v.uuid());
const manyItems = list(itemId, 100_000);
/** The name of a folder or a tag. */
const label = v.pipe(v.string(), v.maxLength(10_000), v.regex(/\S/));
const labelRef = { kind: v.picklist(["folder", "tag"]), id: label } as const;
/** Only what is in a folder or has a tag. The folder `none` is for items without one. */
const within = v.exactOptional(object(labelRef));
const tabId = integer(0, 2 ** 31 - 1);
const revision = integer(0, Number.MAX_SAFE_INTEGER);
const fieldKind = v.picklist(FIELD_KINDS);
const isCustom = (value: unknown): value is Extract<Part, `custom:${string}`> =>
  typeof value === "string" && /^custom:[^\p{Cc}]{1,64}$/u.test(value);
const part = v.union([fieldKind, v.custom<Extract<Part, `custom:${string}`>>(isCustom)]);
const base64url = (maxLength: number) => pattern(maxLength, /^[A-Za-z0-9_-]+$/);
const nothing = object({});

// WebAuthn options in the JSON form of the standard. The page chooses their content. Options that
// do not fit these schemas are left to the browser's own implementation.

const credentialDescriptor = object({
  type: v.literal("public-key"),
  id: base64url(1364),
  transports: v.exactOptional(list(text(32), 8)),
});
const userVerification = v.picklist(["required", "preferred", "discouraged"]);
/** Extensions that change what the site gets, and that Oriel cannot answer. */
const NATIVE_EXTENSIONS = ["prf", "largeBlob", "hmacCreateSecret", "hmacGetSecret", "payment"];
/**
 * The standard has clients ignore extensions that they do not know. Google always sends some of its
 * own, for example. They are dropped here, so nothing behind this sees them.
 */
const extensions = v.pipe(
  v.custom<object>(
    (value) => isPlainObject(value) && !NATIVE_EXTENSIONS.some((it) => it in (value as object)),
  ),
  v.object({ credProps: v.exactOptional(v.boolean()) }),
);
const ceremony = {
  challenge: base64url(8192),
  timeout: v.exactOptional(integer(0, 2 ** 32 - 1)),
  hints: v.exactOptional(list(text(32), 8)),
  extensions: v.exactOptional(extensions),
};
const creationOptions = object({
  ...ceremony,
  rp: object({ id: v.exactOptional(text(253)), name: text(1024) }),
  user: object({ id: base64url(86), name: text(1024), displayName: text(1024) }),
  pubKeyCredParams: list(
    object({ type: v.literal("public-key"), alg: integer(-(2 ** 31), 2 ** 31 - 1) }),
    32,
  ),
  excludeCredentials: v.exactOptional(list(credentialDescriptor, 64)),
  authenticatorSelection: v.exactOptional(
    object({
      authenticatorAttachment: v.exactOptional(v.picklist(["platform", "cross-platform"])),
      residentKey: v.exactOptional(v.picklist(["required", "preferred", "discouraged"])),
      requireResidentKey: v.exactOptional(v.boolean()),
      userVerification: v.exactOptional(userVerification),
    }),
  ),
  attestation: v.exactOptional(v.picklist(["none", "indirect", "direct", "enterprise"])),
});
const requestOptions = object({
  ...ceremony,
  rpId: v.exactOptional(text(253)),
  allowCredentials: v.exactOptional(list(credentialDescriptor, 64)),
  userVerification: v.exactOptional(userVerification),
});

const settings = {
  lockAfterMinutes: v.exactOptional(integer(1, 10_080)),
  /** 0 turns clearing off. */
  clipboardClearSeconds: v.exactOptional(integer(0, 600)),
  inlineMenu: v.exactOptional(v.boolean()),
  accessibleMenu: v.exactOptional(v.boolean()),
  continueSignIn: v.exactOptional(v.boolean()),
  copyTotpAfterFill: v.exactOptional(v.boolean()),
  passkeyUpgrades: v.exactOptional(v.boolean()),
  lockWithDesktop: v.exactOptional(v.boolean()),
  /** Lets agents fill logins, see `src/agent`. */
  agentFill: v.exactOptional(v.boolean()),
};

const generatorOptions = v.variant("style", [
  v.strictObject({
    style: v.literal("password"),
    length: integer(5, 128),
    uppercase: v.boolean(),
    lowercase: v.boolean(),
    digits: v.boolean(),
    symbols: v.boolean(),
  }),
  v.strictObject({
    style: v.literal("passphrase"),
    words: integer(3, 20),
    separator: text(4),
    capitalize: v.boolean(),
  }),
]);

const skipped = list(object({ kind: part, reason: v.picklist(SKIP_REASONS) }), 64);

const message = <const From extends SenderClass, Schema extends v.GenericSchema>(
  from: readonly From[],
  payload: Schema,
) => ({ from, payload });

const CONTENT = ["content"] as const;
const VAULT_UI = ["popup", "sidepanel"] as const;
const PAGES = ["popup", "sidepanel", "options"] as const;

/**
 * Every message the background accepts, who may send it, and what it must look like. A message
 * without an entry is refused. Identity never comes from a payload: no schema has an origin, and
 * extra properties are errors.
 */
export const MESSAGES = {
  /** The first message of a document, and again after a navigation within it. */
  "page/ready": message(CONTENT, object({ path: text(2048) })),
  /** What the user can see now. Only sent after `form/expect`, at once and after every change. */
  "form/shown": message(CONTENT, object({ kinds: list(fieldKind, FIELD_KINDS.length) })),
  /** How to find the field in use again. Without a selector, nothing about it is unique. */
  "field/located": message(CONTENT, object({ selector: v.exactOptional(text(512)) })),
  "field/focused": message(
    CONTENT,
    object({
      fieldRef: reference,
      kinds: list(object({ kind: fieldKind, score: integer(0, 1000) }), 8),
      intent: v.picklist(FORM_INTENTS),
      webauthn: v.boolean(),
      /** What the page demands of a new password. */
      limits: v.exactOptional(
        object({
          rules: v.exactOptional(text(512)),
          minlength: v.exactOptional(integer(0, 2 ** 31 - 1)),
          maxlength: v.exactOptional(integer(0, 2 ** 31 - 1)),
        }),
      ),
    }),
  ),
  /** The form was abandoned. */
  "field/released": message(CONTENT, object({ fieldRef: reference })),
  "fill/ready": message(
    CONTENT,
    object({
      fillId: reference,
      fields: list(
        object({
          fieldRef: reference,
          kind: part,
          /** What the page writes at the field, for example `MM / YY`. */
          hint: v.exactOptional(text(200)),
          maxlength: v.exactOptional(integer(0, 2 ** 31 - 1)),
        }),
        64,
      ),
    }),
  ),
  "fill/result": message(
    CONTENT,
    object({ fillId: reference, filled: list(part, 64), skipped, failed: skipped }),
  ),
  /** What the user sent. The first step of a sign-in has only a user name. */
  "save/candidate": message(
    CONTENT,
    object({
      username: v.exactOptional(text(1024)),
      password: v.exactOptional(text(4096)),
      previousPassword: v.exactOptional(text(4096)),
      formIntent: v.picklist(["sign-in", "sign-up", "change-password"]),
    }),
  ),
  /** Focus stays in the page field, so the content script passes the menu keys on. */
  "menu/key": message(
    CONTENT,
    object({ token: reference, key: v.picklist(["ArrowDown", "ArrowUp", "Enter"]) }),
  ),
  "menu/filter": message(CONTENT, object({ token: reference, text: text(256) })),
  "menu/closed": message(
    CONTENT,
    object({
      token: reference,
      reason: v.picklist(["dismissed", "blurred", "out-of-view", "tampered", "removed"]),
    }),
  ),
  "webauthn/create": message(
    CONTENT,
    object({
      requestId: reference,
      hasGesture: v.boolean(),
      mediation: v.picklist(["optional", "conditional"]),
      options: creationOptions,
    }),
  ),
  "webauthn/get": message(
    CONTENT,
    object({
      requestId: reference,
      hasGesture: v.boolean(),
      mediation: v.picklist(["optional", "silent", "required", "conditional"]),
      options: requestOptions,
    }),
  ),
  "webauthn/cancel": message(CONTENT, object({ requestId: reference })),

  "menu/claim": message(["menu"], object({ token: reference })),
  "menu/activate": message(
    ["menu"],
    object({ optionId: reference, via: v.picklist(["pointer", "keyboard"]) }),
  ),
  /** The frame cannot prove that the user saw it, so the choice has to be finished in the popup. */
  "menu/handoff": message(["menu"], object({ optionId: reference })),
  "menu/dismiss": message(["menu"], nothing),
  "notice/claim": message(["notice"], object({ token: reference })),
  /** The browser says that nothing covers or hides the notice. */
  "notice/seen": message(["notice"], nothing),
  "notice/respond": message(
    ["notice"],
    object({
      action: v.picklist([
        ...(["save", "update", "never", "dismiss", "copy", "undo", "stop-agent"] as const),
      ]),
      /** What the user changed before saving. The password is not shown and cannot be changed. */
      edit: v.exactOptional(
        object({
          name: text(256),
          username: text(1024),
          uri: text(2048),
          folderId: v.exactOptional(text(64)),
        }),
      ),
      /** What to copy. */
      kind: v.exactOptional(part),
    }),
  ),

  "confirm/claim": message(["confirm"], object({ id: reference })),
  "confirm/answer": message(["confirm"], object({ id: reference, allow: v.boolean() })),
  /** The only yes to an `ItemQuestion`. */
  "confirm/prove": message(["confirm"], object({ id: reference, password: text(1024) })),

  /** Takes one of the options of a `PasskeyQuestion`. Nothing is signed or stored before it. */
  "passkey/choose": message(["confirm"], object({ id: reference, optionId: reference })),
  /** Verifies the user for this one request. */
  "passkey/verify": message(["confirm"], object({ id: reference, password: text(1024) })),
  /** "Use another device or security key" */
  "passkey/native": message(["confirm"], object({ id: reference })),
  /** The user has read that the account already has a passkey, so the site may know it too. */
  "passkey/acknowledge": message(["confirm"], object({ id: reference })),

  "session/state": message(PAGES, nothing),
  "session/unlock": message(PAGES, object({ password: text(1024) })),
  "session/lock": message(PAGES, nothing),
  "auth/sign-in": message(
    PAGES,
    object({
      ...{ serverUrl: text(2048), email: text(320), password: text(1024) },
      /** Deletes changes of the previous account that its server never got. */
      discardUnsaved: v.exactOptional(v.boolean()),
    }),
  ),
  "auth/second-factor": message(
    PAGES,
    object({ method: v.picklist(["totp", "recovery-code"]), code: text(64) }),
  ),
  /** Creates an account and signs in to it. */
  "auth/register": message(
    ["options"],
    object({ serverUrl: text(2048), email: text(320), password: text(1024) }),
  ),
  "account/change-password": message(
    ["options"],
    object({ password: text(1024), next: text(1024) }),
  ),
  "two-step/get": message(["options"], nothing),
  /** Nothing is turned on before `two-step/enable`, which proves that the user has the key. */
  "two-step/start": message(["options"], object({ password: text(1024) })),
  "two-step/enable": message(
    ["options"],
    object({ proof: text(4096), key: text(256), code: text(64) }),
  ),
  /** The previous recovery codes stop working. */
  "two-step/new-codes": message(["options"], object({ password: text(1024) })),
  "two-step/disable": message(["options"], object({ password: text(1024) })),
  "devices/list": message(["options"], nothing),
  "devices/sign-out": message(["options"], object({ deviceId: itemId })),
  /** Clears it again later, like everything that is copied from the vault. */
  "clipboard/copy": message(["options"], object({ text: text(4096) })),
  "settings/get": message(PAGES, nothing),
  "settings/update": message(["options"], object(settings)),
  "account/get": message(PAGES, nothing),
  "desktop/state": message(PAGES, nothing),
  /** The user has to allow `nativeMessaging` first, which only a page of the extension can ask for. */
  "desktop/pair": message(["options"], nothing),
  /** The user says that both applications show the same words. */
  "desktop/confirm": message(["options"], nothing),
  "desktop/connect": message(PAGES, nothing),
  /** Also ends a pairing. */
  "desktop/disconnect": message(["options"], nothing),
  "desktop/unpair": message(["options"], nothing),
  "desktop/unlock": message(PAGES, nothing),
  "sites/list": message(["options"], nothing),
  "sites/set": message(
    ["options"],
    object({
      host: text(253),
      suggestionsOff: v.exactOptional(v.boolean()),
      neverSave: v.exactOptional(v.boolean()),
    }),
  ),
  /** Takes back what the user said about one field of a site. */
  "sites/forget-field": message(["options"], object({ host: text(253), selector: text(512) })),
  "sites/reset": message(["options"], object({ host: text(253) })),

  "tag-filter/get": message(PAGES, nothing),
  /** The tags whose items this browser suggests. Without any, it suggests everything. */
  "tag-filter/set": message(PAGES, object({ tags: list(label, 1000) })),

  "items/suggest": message(VAULT_UI, object({ tabId })),
  "items/search": message(
    VAULT_UI,
    object({
      ...{ query: text(256), offset: integer(0, 1_000_000), limit: integer(1, 200), within },
      /** Also what the tags of this browser leave out. */
      all: v.exactOptional(v.boolean()),
    }),
  ),
  "items/get": message(VAULT_UI, object({ itemId })),
  "items/reveal": message(VAULT_UI, object({ itemId, field: text(256) })),
  "items/copy": message(VAULT_UI, object({ itemId, field: text(256) })),
  /** What a form can change, see `src/vault/item-draft.ts`. Items with `reprompt` need `items/confirm`. */
  "items/edit": message(VAULT_UI, object({ itemId })),
  /** Opens the secrets of an item with `reprompt` for a while, see `src/vault/reprompt.ts`. */
  "items/confirm": message(VAULT_UI, object({ itemId, password: text(1024) })),
  "items/folders": message(VAULT_UI, nothing),
  /** `item` is the JSON that `items/edit` gave, or a new one. `oriel-domain` validates it. */
  "items/save": message(
    VAULT_UI,
    object({
      itemId: v.exactOptional(itemId),
      expectedRevision: v.exactOptional(revision),
      item: text(200_000),
    }),
  ),
  "items/delete": message(VAULT_UI, object({ itemId, expectedRevision: revision })),
  /** All that a search finds, with how they are sorted. */
  "items/labels": message(VAULT_UI, object({ query: text(256), within })),
  /** Sorts many items at once. A property that is missing stays as it is. */
  "items/arrange": message(
    VAULT_UI,
    object({
      itemIds: manyItems,
      addTags: list(label, 1000),
      removeTags: list(label, 1000),
      /** `none` takes them out of their folders. */
      folderId: v.exactOptional(v.union([itemId, v.literal("none")])),
      /** Used instead of `folderId`. */
      newFolder: v.exactOptional(label),
      favorite: v.exactOptional(v.boolean()),
    }),
  ),
  "items/delete-many": message(VAULT_UI, object({ itemIds: manyItems })),
  /** Folders and tags, each with how many items it has. */
  "labels/list": message(VAULT_UI, nothing),
  "labels/add-folder": message(VAULT_UI, object({ name: label })),
  /** A tag has no ID. If there is another one with that name, the two become one. */
  "labels/rename": message(VAULT_UI, object({ ...labelRef, name: label })),
  "labels/delete": message(VAULT_UI, object(labelRef)),
  "fill/request": message(VAULT_UI, object({ tabId, itemId })),
  /** Leaves no trace. A password that is really used has to be kept first. */
  "generator/generate": message(VAULT_UI, object({ options: generatorOptions })),
  /** Stores a password in the history, before it is saved anywhere else. */
  "generator/keep": message(
    VAULT_UI,
    object({ value: v.pipe(text(256), v.minLength(1)), copy: v.boolean() }),
  ),
  "generator/history": message(VAULT_UI, nothing),
  "generator/clear-history": message(VAULT_UI, nothing),
} as const;

export type MessageType = keyof typeof MESSAGES;
export type Payload<T extends MessageType> = v.InferOutput<(typeof MESSAGES)[T]["payload"]>;
export type SendersOf<T extends MessageType> = (typeof MESSAGES)[T]["from"][number];

export const PROTOCOL_VERSION = 1;

export const envelopeSchema = object({
  v: v.literal(PROTOCOL_VERSION),
  id: reference,
  type: text(64),
  payload: v.unknown(),
});

export interface Envelope<T extends string, P> {
  readonly v: 1;
  readonly id: string;
  readonly type: T;
  readonly payload: P;
}
/** `id` is empty when the request had no usable one. */
export type Reply<P> =
  | { readonly v: 1; readonly id: string; readonly ok: true; readonly payload: P }
  | { readonly v: 1; readonly id: string; readonly ok: false; readonly code: ErrorCode };

export interface SessionState {
  readonly status: "signed-out" | "locked" | "unlocked";
  readonly mode: "full" | "minimal";
  readonly offline: boolean;
  /** The server no longer accepts this device, so nothing is synced. */
  readonly signInNeeded: boolean;
  /** After several wrong passwords, the next one is accepted from this time on. */
  readonly retryAt: number | null;
}
export type DesktopProblem =
  /** The browser finds no native host, so there is no desktop app. */
  | "not-installed"
  | "not-running"
  /** The browser does not let the extension use native hosts. */
  | "not-allowed"
  /** Another desktop app answers than the paired one. */
  | "identity-changed"
  /** The other side broke the rules, or did not answer. */
  | "failed"
  | "closed";
export type DesktopState =
  | { readonly status: "off"; readonly problem: DesktopProblem | null }
  | { readonly status: "connecting" }
  /** Both applications show these words, and the user has to say in both that they are the same. */
  | { readonly status: "comparing"; readonly words: string; readonly isConfirmed: boolean }
  | { readonly status: "connected" };
export interface DesktopView {
  readonly isPaired: boolean;
  readonly state: DesktopState;
}
/** `denied` if the user said no there, or did not answer. */
export type DesktopUnlock = "unlocked" | "denied" | "other-account" | "failed" | "unavailable";
export type Settings = Required<Payload<"settings/update">>;
/** Never holds a secret. */
export interface ItemSummary {
  readonly itemId: string;
  readonly itemType: "login" | "apiKey" | "paymentCard" | "identity" | "secureNote" | "sshKey";
  readonly name: string;
  readonly subtitle: string;
  /** Set when the item matches only by registrable domain. */
  readonly savedHost?: string;
  /** Only for suggestions: it has none of the tags of this browser. Shown when the user asks. */
  readonly hidden?: true;
}
export interface TagFilter {
  /** All tags of the vault. */
  readonly known: readonly string[];
  /** Those of them whose items this browser suggests. */
  readonly chosen: readonly string[];
  /** Chosen once, but no item has them any more. */
  readonly missing: readonly string[];
}
/**
 * `field` is the place in the item as a JSON pointer. `label` is the name that the user gave to a
 * custom field, or the last part of the pointer. A secret has no value here. It takes
 * `items/reveal`.
 */
export type ItemField =
  | { readonly field: string; readonly label: string; readonly secret: true }
  | {
      readonly field: string;
      readonly label: string;
      readonly secret: false;
      readonly value: string;
    };
/** Two numbers that a frame can count down with, without knowing the code. */
export interface Countdown {
  /** Milliseconds since 1970. */
  readonly validUntil: number;
  readonly periodSeconds: number;
}
/** How an item is sorted. */
export interface ItemLabels {
  readonly itemId: string;
  readonly name: string;
  readonly folderId: string | null;
  readonly tags: readonly string[];
  readonly favorite: boolean;
}
/** A folder or a tag. The ID of a tag is its name. */
export interface Label {
  readonly id: string;
  readonly name: string;
  readonly count: number;
}
export interface MenuOption {
  readonly optionId: string;
  readonly kind: "login" | "passkey" | "card" | "identity" | "totp" | "generated";
  readonly title: string;
  readonly subtitle: string;
  readonly savedHost?: string;
  /** See `ItemSummary`. */
  readonly hidden?: true;
  /** Only for one-time codes. */
  readonly countdown?: Countdown;
}
export interface MenuView {
  readonly state: "ready" | "locked" | "empty";
  readonly options: readonly MenuOption[];
  /** The user moves the focus into the menu, for example with a screen reader. */
  readonly accessible: boolean;
}
type Skipped = Payload<"fill/result">["skipped"];
export type NoticeEdit = NonNullable<Payload<"notice/respond">["edit"]>;
/** What the notice says. Never holds a password, a code or a card number. */
export type NoticeView =
  | ({
      readonly type: "save";
      readonly mode: "save" | "update";
      /** Saving unlocks first. */
      readonly locked: boolean;
      /** The page did not make clear whether the password was accepted. */
      readonly uncertain: boolean;
      readonly folders: readonly { readonly id: string; readonly name: string }[];
    } & NoticeEdit)
  | { readonly type: "saved"; readonly mode: "save" | "update"; readonly name: string }
  /** The next step of a sign-in was filled without another choice. */
  | { readonly type: "continued"; readonly name: string; readonly username: string }
  | {
      readonly type: "result";
      readonly outcome: FillOutcome;
      /** Missing parts that the user may copy. */
      readonly copyable: readonly Part[];
      /** The one-time code went to the clipboard. */
      readonly isCodeCopied: boolean;
    }
  | { readonly type: "code-copied" }
  /** An agent is about to fill a login. `agent` is its name in the grant. */
  | { readonly type: "agent"; readonly agent: string }
  /** A site got a passkey right after a sign-in with a password, see `passkeyUpgrades`. */
  | { readonly type: "passkey-added"; readonly name: string; readonly username: string }
  | {
      readonly type: "message";
      readonly text:
        | "not-located"
        | "field-corrected"
        | "field-reset"
        | "passkey-removed"
        | "agent-stopped";
    };

/** Why a document got nothing at all. */
export type RefusalCode =
  | "OpaqueOrigin"
  /** A frame whose origin or surrounding page the browser does not tell. */
  | "UnknownOrigin"
  | "InsecurePage"
  | "OriginMismatch";
export type FillOutcome =
  | {
      readonly status: "done";
      readonly filled: readonly Part[];
      readonly skipped: Skipped;
      readonly failed: Skipped;
    }
  | {
      readonly status: "cancelled";
      readonly code: RefusalCode | "TargetChanged" | "NotConfirmed" | "NotFound" | "NoResponse";
    };
/** What the extension window asks before it fills a frame of another site or an insecure page. */
export interface ConfirmQuestion {
  readonly reasons: readonly ("insecure" | "cross-site")[];
  readonly origin: string;
  readonly topOrigin: string;
}

/** What it asks before it fills the secrets of an item with `reprompt`. */
export interface ItemQuestion {
  /** Its name. */
  readonly item: string;
}
/** What it asks before a site gets a passkey. */
export interface PasskeyQuestion {
  /** `exists`: the site excludes an account that the vault has a passkey for. */
  readonly passkey: "create" | "get" | "exists";
  /** The relying party that the passkey belongs to. */
  readonly site: string;
  readonly origin: string;
  /** Set if the request comes from a frame of another site. */
  readonly topOrigin?: string;
  /** What the site calls the account. Only when creating one. */
  readonly account?: { readonly name: string; readonly displayName: string };
  /** Passkeys to sign in with, or logins to store a new one in. */
  readonly options: readonly PasskeyOption[];
  /** The option that fits best. */
  readonly suggested?: string;
  /** The user has proved who they are for this request. */
  readonly isVerified: boolean;
}
export interface PasskeyOption {
  readonly optionId: string;
  readonly kind: "passkey" | "login" | "new-login";
  /** Of the item. */
  readonly name: string;
  readonly username: string;
  /** `passkey/choose` is refused before `passkey/verify`. */
  readonly needsVerification: boolean;
  /** See `ItemSummary`. */
  readonly hidden?: true;
}
export type Question = ConfirmQuestion | ItemQuestion | PasskeyQuestion;
export interface Proof {
  readonly isConfirmed: boolean;
  /** After several wrong passwords, the next one is accepted from this time on. */
  readonly retryAt: number | null;
}

/** `native` tells the page script to call the browser's own implementation. */
export type WebAuthnOutcome =
  /** The user said no, which is the name of the error that the page gets. */
  | { readonly outcome: "denied"; readonly error: "NotAllowedError" | "InvalidStateError" }
  | { readonly outcome: "native" }
  | { readonly outcome: "credential"; readonly credential: Readonly<Record<string, unknown>> };

/** What the user has decided for one site. */
export interface TwoStep {
  readonly isOn: boolean;
  readonly codesLeft: number;
}
/** The page keeps this until the user has typed a code, because the background may be suspended. */
export interface TwoStepSetup {
  readonly key: string;
  /** The key as an authenticator app reads it from a QR code. */
  readonly uri: string;
  /** Says that the password was right. The server accepts it for a few minutes. */
  readonly proof: string;
}
export interface RecoveryCodes {
  readonly codes: readonly string[];
}
export interface Device {
  readonly id: string;
  readonly name: string;
  /** Milliseconds since 1970. */
  readonly lastSeenAt: number;
  readonly isCurrent: boolean;
}

export interface SiteEntry {
  readonly host: string;
  readonly suggestionsOff: boolean;
  readonly neverSave: boolean;
  readonly corrections: SiteRules["fields"];
}

interface ReplyPayloads {
  "webauthn/create": WebAuthnOutcome;
  "webauthn/get": WebAuthnOutcome;
  "menu/claim": MenuView;
  "notice/claim": NoticeView;
  "confirm/claim": Question;
  "confirm/prove": Proof;
  "passkey/verify": Proof;
  "items/confirm": Proof;
  "session/state": SessionState;
  "session/unlock": SessionState;
  "auth/sign-in": { readonly next: "second-factor" | "done" };
  "two-step/get": TwoStep;
  "two-step/start": TwoStepSetup;
  "two-step/enable": RecoveryCodes;
  "two-step/new-codes": RecoveryCodes;
  "devices/list": readonly Device[];
  "settings/get": Settings;
  "items/suggest": readonly ItemSummary[];
  "items/search": {
    readonly total: number;
    readonly items: readonly ItemSummary[];
    /** How many more there are without the tags of this browser. */
    readonly hidden?: number;
  };
  "tag-filter/get": TagFilter;
  "items/get": {
    readonly item: ItemSummary;
    readonly revision: number;
    readonly fields: readonly ItemField[];
    /** Its secrets need `items/confirm` first. */
    readonly needsConfirmation?: true;
  };
  /** A one-time code comes with the time that it is valid for. */
  "items/reveal": { readonly value: string; readonly countdown?: Countdown };
  "items/save": {
    readonly itemId: string;
    readonly revision: number;
    /** Somebody else had changed the item. The edit is in this new item instead. */
    readonly conflictCopyId?: string;
  };
  "items/edit": { readonly revision: number; readonly item: string };
  "items/folders": readonly { readonly id: string; readonly name: string }[];
  "items/labels": readonly ItemLabels[];
  /** How many there were to change. */
  "items/arrange": number;
  "items/delete-many": number;
  "labels/list": { readonly folders: readonly Label[]; readonly tags: readonly Label[] };
  /** `bits` tells how hard it is to guess, for somebody who knows the options. */
  "generator/generate": { readonly value: string; readonly bits: number };
  /** Newest first. `site` is an origin, or empty for passwords from the generator view. */
  "generator/history": readonly {
    readonly password: string;
    readonly site: string;
    readonly createdAt: number;
  }[];
  /** Also after signing out. `null` before the first sign-in. */
  "account/get": { readonly server: string; readonly email: string } | null;
  "desktop/state": DesktopView;
  "desktop/unlock": DesktopUnlock;
  "sites/list": readonly SiteEntry[];
  "fill/request": FillOutcome;
}
/** Messages without an entry are answered with `null`. */
export type ReplyPayload<T extends MessageType> = T extends keyof ReplyPayloads
  ? ReplyPayloads[T]
  : null;

/** Corrections for one site, from the bundled quirks and from the user. Data only. */
export interface SiteRules {
  /** The first selector that matches a field decides. `null` keeps the field empty. */
  readonly fields: readonly { readonly selector: string; readonly kind: FieldKind | null }[];
  readonly strategy?: "native" | "insertText" | "keystroke";
  readonly events?: readonly ("focus" | "keydown" | "keyup" | "input" | "change" | "blur")[];
  /** Another element that sends the form. */
  readonly submit?: string;
}

/** Background to content script, over the document's own port. */
export type ContentEvent =
  | Envelope<"page/rules", SiteRules>
  /** A step may follow, so the document reports what it shows for a while. */
  | Envelope<"form/expect", Readonly<Record<string, never>>>
  | Envelope<"field/locate", Readonly<Record<string, never>>>
  | Envelope<
      "notice/open",
      {
        readonly token: string;
        readonly size: { readonly width: number; readonly height: number };
      }
    >
  | Envelope<"notice/close", { readonly token: string }>
  | Envelope<
      "menu/open",
      {
        readonly fieldRef: string;
        readonly token: string;
        /** The same for every menu, because the page can measure it. */
        readonly size: { readonly width: number; readonly height: number };
        readonly accessible: boolean;
      }
    >
  | Envelope<"menu/close", { readonly token: string }>
  /** The user is asked about a passkey, which can take any time. Before that, it has 3 seconds. */
  | Envelope<"webauthn/prompt", { readonly requestId: string }>
  /** Carries no values. The background decrypts only after `fill/ready`. */
  | Envelope<
      "fill/prepare",
      {
        readonly fillId: string;
        readonly itemKinds: readonly Part[];
        readonly mode: "user" | "continuation" | "agent";
        /** The field whose menu was used. Without it, the document chooses the form. */
        readonly fieldRef?: string;
      }
    >
  | Envelope<
      "fill/values",
      {
        readonly fillId: string;
        readonly values: readonly {
          readonly fieldRef: string;
          readonly kind: Part;
          readonly value: string;
        }[];
        readonly submit: boolean;
      }
    >;

/** Background to menu frame, over the port that claimed the token. */
export type MenuEvent =
  | Envelope<"menu/view", MenuView>
  | Envelope<"menu/key", { readonly key: Payload<"menu/key">["key"] }>
  | Envelope<"menu/filter", { readonly text: string }>;

/** Background to notice frame, over the port that claimed the token. */
export type NoticeEvent = Envelope<"notice/view", NoticeView>;

/** Background to all extension views. */
export type BroadcastEvent =
  Envelope<"session/changed", SessionState> | Envelope<"desktop/changed", DesktopView>;
