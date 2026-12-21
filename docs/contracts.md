# Cross-repo contracts

Interfaces that `pk-extension` needs from other repositories: CR-1 to CR-7 of `p4-browser-extension` design.md section 12. The Backend Master agreed to all seven. None was refused, so no fallback is in use.

"Agreed" means the name, direction and semantics are fixed. "Provider state" is what the provider repository contained on 2026-12-21, at `pk-core` `4659694` and `pk-server` `f5754d8`. Neither repository has tracker issues, so rows reference OpenSpec tasks.

| #    | Provider                        | Agreed | Provider task      | Provider state                           | Unblocks   |
| ---- | ------------------------------- | ------ | ------------------ | ---------------------------------------- | ---------- |
| CR-1 | `@pk/core-wasm`                 | Yes    | `p1` 5.1           | Not started, `pk-wasm` is an empty crate | 2.6, 6.x   |
| CR-2 | `@pk/core-wasm`                 | Yes    | `p1` 5.1           | Not started                              | 2.5        |
| CR-3 | `@pk/core-wasm`, `pk-ipc-proto` | Yes    | `p1` 4.3, 5.1      | Not started                              | 8.2 to 8.6 |
| CR-4 | `@pk/core-wasm`                 | Yes    | `p1` 5.1           | Not started                              | 8.6        |
| CR-5 | `pk-ipc-proto`, `p7`            | Yes    | `p1` 4.3, `p7` 4.2 | Not started                              | 8.5, 8.6   |
| CR-6 | `pk-domain`, `@pk/core-wasm`    | Yes    | `p1` 3.4, 5.1      | Not started                              | 7.2        |
| CR-7 | `pk-server`                     | Yes    | `p2` 3.2           | Implemented, not mounted yet, see below  | 2.7        |

## Versions

- `@pk/core-wasm`: no release yet. The first release that contains CR-1 to CR-4 and CR-6 is pinned exactly, by version and SHA-256.
- `pk-ipc-proto`: every message carries `v: u16`. This document describes `v = 1`. Fields are only added within a version.
- `pk-server`: the path prefix `/api/v1` is the version.
- Binary values cross the WASM boundary as `Uint8Array`. A session is an opaque `SessionHandle(u32)`.

## CR-1 Item encryption

```ts
encrypt_item(handle: number, item_json: string, ctx): Uint8Array   // synchronous
```

Returns a `CipherEnvelope`. `ctx` is the `EnvelopeContext` (`tenant_id`, `item_id`, `field_path`), which is bound as associated data. Used for save, update, passkeys and generator history.

## CR-2 OPAQUE client

```text
opaque_register_start   opaque_register_finish
opaque_login_start      opaque_login_finish      // all asynchronous
```

The names and the asynchronous form are fixed. Parameter and result types are not written down in `p1` yet. The extension reaches them only through `src/vault`, so they can be settled when `p1` 5.1 lands.

## CR-3 Desktop bridge endpoint

```text
bridge_identity_create   bridge_handshake_step
bridge_seal              bridge_open              bridge_fingerprint      // all synchronous
```

- Handshake: Noise-XX combined with X-Wing (`X25519 + ML-KEM-768`), end to end between extension and desktop. `pk-nm-host` relays ciphertext only.
- `bridge_fingerprint` yields the five words that both applications show.
- Transport: native host `com.pk.bridge`, frames of at most 1 MB as base64 in JSON.
- Messages in `pk-ipc-proto`: `bridge/hello`, `unlock/request`, `lock/broadcast`, `vault/changed`, `fill/open`, `agent/fill`.
- As with CR-2, `p1` does not define parameter types yet.

## CR-4 Agent grant verification

```ts
verify_agent_grant(grant, principal_keys, now, target): Result<GrantScope, PolicyError>   // synchronous
```

Grants are signed with Ed25519 and ML-DSA-65. The extension calls this itself, whatever the desktop has approved. Checks on tab, frame and visibility stay in the extension.

`p1` names the errors `GrantExpired` and `DomainNotAllowed`. The extension reports them in `agent/fill` results as `GrantExpired` and `OriginMismatch`, and any other `PolicyError` as `PolicyDenied`.

## CR-5 Launcher and agent fill messages

```ts
type FillOpen = { v: 1; request_id: string; item_id: string; uri: string; expires_at: number };

type AgentFillRequest = {
  v: 1;
  request_id: string;
  pk_ref: string;
  item_id: string;
  fields: FieldKind[];
  target_tab_selector: { active: true } | { origin: string } | { tab_id: number };
  policy: "fill-and-submit" | "fill-only";
  grant: SignedAgentGrant; // principal, item scope, allowed_etld1, ops, expiry, max_uses
};
type AgentFillResult =
  | {
      ok: true;
      origin: string;
      title?: string;
      filled_field_kinds: FieldKind[];
      submitted: boolean;
      exposure: "dom-readable";
    }
  | {
      ok: false;
      code:
        | "OriginMismatch"
        | "PolicyDenied"
        | "VaultLocked"
        | "TargetNotFound"
        | "TargetAmbiguous"
        | "GrantExpired"
        | "UntrustedPeer"
        | "NoticeBlocked"
        | "AutomationControlled"
        | "FieldsNotFound";
    };
```

`fill/open` carries no secret. `filled_field_kinds` is the canonical name. The `blind-exec-and-browser-fill` spec in `p7` still calls it `filled` and omits `exposure`, and needs a correction there.

## CR-6 User verification in WebAuthn

`webauthn_create` and `webauthn_get` take an explicit `user_verified: bool` that alone controls the `UV` bit. The background passes `true` only if the user was verified for that same request. `UP`, `BE` and `BS` are always set and `signCount` is 0.

## CR-7 WebSocket ticket

```text
POST /api/v1/sync/ws-ticket            Authorization: Bearer <token>
  200 { "ticket": string, "expires_in_secs": 30 }
GET  /api/v1/sync/ws?ticket=<opaque>   upgrades without custom headers
```

- Ticket: 32 random bytes as unpadded base64url (43 characters), single use, valid for 30 seconds, bound to user and device. A used, expired or unknown ticket gets `401` before the upgrade.
- Server frames are JSON text of at most 4 KiB:
  - `{ "type": "vault_changed", "revision_id": number }`
  - `{ "type": "agent_revoked", "seq": number }`
- Client frames carry no meaning. The server closes the socket when the device is revoked.

**Provider state.** Both endpoints are implemented and tested together (`src/ws/`, `src/vault/mod.rs`, `tests/vault_sync.rs`). `vault_router`, which holds the ticket route, is so far mounted only in tests, not in the application router in `src/app.rs`. Task 2.7 can build on the interface, but a running server does not issue tickets yet.
