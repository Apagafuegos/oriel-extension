import * as v from "valibot";

// What the desktop app may send. The names of the fields are those of `oriel-ipc-proto`, which has
// checked the types already. What only an extension may send is an error here.

const text = v.string();
const time = v.pipe(v.number(), v.safeInteger());
const bytes = v.array(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(255)));
const FIELD_KINDS = ["username", "password", "totp", "api_key", "custom_field"] as const;

const incoming = {
  "bridge/hello": v.strictObject({ client_name: text, client_version: text }),
  "unlock/response": v.strictObject({
    request_id: text,
    /** Of the session. Missing if the user said no. Only the seal proves it. */
    account_id: v.nullable(text),
    /** Sealed to the key of the request. Missing if the user said no. */
    sealed_session_blob: v.nullable(bytes),
  }),
  "lock/broadcast": v.strictObject({ reason: text }),
  "vault/changed": v.strictObject({ revision_id: time }),
  "fill/open": v.strictObject({ request_id: text, item_id: text, uri: text, expires_at: time }),
  "agent/fill": v.strictObject({
    ...{ request_id: text, pk_ref: text, item_id: text },
    fields: v.array(v.picklist(FIELD_KINDS)),
    target_tab_selector: v.union([
      v.literal("active"),
      v.strictObject({ origin: text }),
      v.strictObject({ tab_id: time }),
    ]),
    policy: v.picklist(["fill-only", "fill-and-submit"]),
    ...{ grant_cbor: bytes, grant_signature: bytes },
  }),
};
type Incoming = { [K in keyof typeof incoming]: v.InferOutput<(typeof incoming)[K]> };
/** The name of a message and its content. */
export type FromDesktop = {
  [K in keyof Incoming]: readonly [type: K, body: Incoming[K]];
}[keyof Incoming];

export type AgentFillCode =
  | ("OriginMismatch" | "PolicyDenied" | "VaultLocked" | "TargetNotFound" | "TargetAmbiguous")
  | ("GrantExpired" | "UntrustedPeer" | "NoticeBlocked" | "AutomationControlled")
  | "FieldsNotFound";
export type AgentFillResult =
  | {
      readonly Ok: {
        readonly origin: string;
        readonly title: string | null;
        readonly filled_field_kinds: readonly (typeof FIELD_KINDS)[number][];
        readonly submitted: boolean;
        readonly exposure: "dom-readable";
      };
    }
  | { readonly Err: { readonly code: AgentFillCode } };

/** What the extension sends, as the module takes it. */
export type ToDesktop =
  | { "bridge/hello": { client_name: string; client_version: string } }
  | {
      "unlock/request": {
        request_id: string;
        reason: string;
        /** A public key that is new for every request. The session comes back sealed to it. */
        response_key: readonly number[];
      };
    }
  | { "lock/broadcast": { reason: string } }
  | { "agent/fill-result": AgentFillResult };

/** Throws if the desktop app may not send this. */
export function readMessage(json: string): FromDesktop {
  const entries = Object.entries(v.parse(v.record(text, v.unknown()), JSON.parse(json)));
  const [type, body] = entries[0] ?? [""];
  if (entries.length !== 1 || !Object.hasOwn(incoming, type)) throw new Error("Unexpected message");
  const name = type as keyof typeof incoming;
  return [name, v.parse(incoming[name], body)] as FromDesktop;
}
