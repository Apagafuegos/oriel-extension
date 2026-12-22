import type { MessageType, Payload } from "../../../src/protocol/messages.ts";

const ITEM = "0b8f5f0e-7c1d-4c53-9d51-3a1f0c2b9e77";
const CREDENTIAL = { type: "public-key", id: "Y3JlZA" } as const;

/** One valid payload per message, without optional properties. Removing any property breaks it. */
export const MINIMAL: { readonly [T in MessageType]: Payload<T> } = {
  "page/ready": { path: "/login" },
  "form/shown": { kinds: ["currentPassword"] },
  "field/located": {},
  "field/focused": {
    fieldRef: "f1",
    kinds: [{ kind: "username", score: 100 }],
    intent: "sign-in",
    webauthn: true,
  },
  "field/released": { fieldRef: "f1" },
  "fill/ready": { fillId: "x1", fields: [{ fieldRef: "f1", kind: "username" }] },
  "fill/result": {
    fillId: "x1",
    filled: ["username"],
    skipped: [{ kind: "currentPassword", reason: "NotVisible" }],
    failed: [{ kind: "totp", reason: "ValueRejected" }],
  },
  "save/candidate": { formIntent: "sign-in" },
  "menu/key": { token: "t1", key: "ArrowDown" },
  "menu/filter": { token: "t1", text: "ali" },
  "menu/closed": { token: "t1", reason: "blurred" },
  "webauthn/create": {
    requestId: "w1",
    mediation: "optional",
    options: {
      challenge: "Y2hhbGxlbmdl",
      rp: { name: "Example" },
      user: { id: "dXNlcg", name: "ana", displayName: "Ana" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
    },
  },
  "webauthn/get": {
    requestId: "w1",
    mediation: "conditional",
    options: { challenge: "Y2hhbGxlbmdl" },
  },
  "webauthn/cancel": { requestId: "w1" },
  "menu/claim": { token: "t1" },
  "menu/activate": { optionId: "o1", via: "pointer" },
  "menu/handoff": { optionId: "o1" },
  "menu/dismiss": {},
  "notice/claim": { token: "t1" },
  "notice/respond": { action: "save" },
  "confirm/claim": { id: "c1" },
  "confirm/answer": { id: "c1", allow: true },
  "session/state": {},
  "session/unlock": { password: "correct horse" },
  "session/lock": {},
  "auth/sign-in": {
    serverUrl: "https://vault.example",
    email: "ana@example.com",
    password: "correct horse",
  },
  "auth/second-factor": { method: "totp", code: "123456" },
  "settings/get": {},
  "settings/update": {},
  "items/suggest": { tabId: 7 },
  "items/search": { query: "git", offset: 0, limit: 50 },
  "items/get": { itemId: ITEM },
  "items/reveal": { itemId: ITEM, field: "password" },
  "items/copy": { itemId: ITEM, field: "password" },
  "items/save": { item: '{"name":"Example"}' },
  "items/delete": { itemId: ITEM, expectedRevision: 3 },
  "fill/request": { tabId: 7, itemId: ITEM },
  "generator/generate": {
    options: { style: "passphrase", words: 5, separator: "-", capitalize: false },
  },
};

/** The same with every optional property, for messages that have some. */
export const FULL: { readonly [T in MessageType]?: Payload<T> } = {
  "field/located": { selector: "input[name=user]" },
  "field/focused": {
    fieldRef: "f1",
    kinds: [{ kind: "newPassword", score: 100 }],
    intent: "sign-up",
    webauthn: false,
    limits: { rules: "minlength: 12;", minlength: 8, maxlength: 64 },
  },
  "fill/ready": {
    fillId: "x1",
    fields: [
      { fieldRef: "f1", kind: "cardExpCombined", hint: "MM / YY", maxlength: 7 },
      { fieldRef: "f2", kind: "custom:tenant" },
    ],
  },
  "notice/respond": {
    action: "copy",
    edit: { name: "Shop", username: "ana", uri: "https://shop.example", folderId: "d1" },
    kind: "currentPassword",
  },
  "save/candidate": {
    username: "ana",
    password: "hunter2",
    previousPassword: "hunter1",
    formIntent: "change-password",
  },
  "webauthn/create": {
    requestId: "w1",
    mediation: "optional",
    options: {
      challenge: "Y2hhbGxlbmdl",
      timeout: 60_000,
      hints: ["client-device"],
      extensions: { credProps: true },
      rp: { id: "example.com", name: "Example" },
      user: { id: "dXNlcg", name: "ana", displayName: "Ana" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      excludeCredentials: [{ ...CREDENTIAL, transports: ["internal"] }],
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        residentKey: "required",
        requireResidentKey: true,
        userVerification: "required",
      },
      attestation: "none",
    },
  },
  "webauthn/get": {
    requestId: "w1",
    mediation: "optional",
    options: {
      challenge: "Y2hhbGxlbmdl",
      timeout: 60_000,
      hints: ["client-device"],
      extensions: { credProps: true },
      rpId: "example.com",
      allowCredentials: [{ ...CREDENTIAL, transports: ["internal"] }],
      userVerification: "preferred",
    },
  },
  "settings/update": {
    lockAfterMinutes: 15,
    clipboardClearSeconds: 30,
    inlineMenu: true,
    accessibleMenu: false,
    continueSignIn: true,
    copyTotpAfterFill: false,
    passkeyUpgrades: false,
    lockWithDesktop: true,
  },
  "auth/sign-in": {
    ...{ serverUrl: "https://vault.example", email: "ana@example.com", password: "hunter2" },
    discardUnsaved: true,
  },
  "items/save": { itemId: ITEM, expectedRevision: 3, item: '{"name":"Example"}' },
};
