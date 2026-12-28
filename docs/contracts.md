# Cross-repo contracts

Interfaces that `oriel-extension` needs from other repositories: CR-1 to CR-9 of `p4-browser-extension` design.md section 12. The Backend Master agreed to all nine. None was refused, so no fallback is in use.

"Agreed" means the name, direction and semantics are fixed. "Provider state" is that of `oriel-core` v0.4.0 and `oriel-server` with the account interface, both of 2026-12-23. Neither repository has tracker issues, so rows reference OpenSpec tasks. "CWB" is the change `complete-wasm-bindings`.

| #    | Provider                              | Agreed | Provider task      | Provider state                          | Unblocks   |
| ---- | ------------------------------------- | ------ | ------------------ | --------------------------------------- | ---------- |
| CR-1 | `@oriel/core-wasm`                    | Yes    | CWB 1.3            | Released in v0.1.1                      | 2.6, 6.x   |
| CR-2 | `@oriel/core-wasm`                    | Yes    | CWB 1.2            | Released in v0.1.1                      | 2.5        |
| CR-3 | `@oriel/core-wasm`, `oriel-ipc-proto` | Yes    | CWB 1.5            | Released in v0.1.1                      | 8.2 to 8.6 |
| CR-4 | `@oriel/core-wasm`                    | Yes    | `p1` 5.1, CWB 1.5  | v2 grants in v0.10.0, see below         | 8.6        |
| CR-5 | `oriel-ipc-proto`, `p7`               | Yes    | `p1` 4.3, `p7` 5.1 | Messages in v0.1.1, not sent yet        | 8.5, 8.6   |
| CR-6 | `oriel-domain`, `@oriel/core-wasm`    | Yes    | CWB 1.4            | Released in v0.1.1                      | 7.2        |
| CR-7 | `oriel-server`                        | Yes    | `p2` 3.2           | Implemented, not mounted yet, see below | 2.7        |
| CR-8 | `@oriel/core-wasm`, `oriel-ipc-proto` | Yes    | None               | Released in v0.3.0                      | 8.4        |
| CR-9 | `@oriel/core-wasm`, `oriel-ipc-proto` | Yes    | None               | Released in v0.3.0                      | 9.4        |

## Versions

- `@oriel/core-wasm`: v0.10.0. `vendor/README.md` says where the file comes from. Its handshake does not work with v0.1.1 on the other side. The types are in `dist/oriel_wasm.d.ts` of the package; this document explains only what they do not say.
- `oriel-ipc-proto`: every message carries `v: u16`. This document describes `v = 1`. Fields are only added within a version.
- `oriel-server`: the path prefix `/api/v1` is the version.
- Binary values cross the WASM boundary as `Uint8Array`. Unix times in seconds and milliseconds cross as `bigint`. Sessions, logins, identities and connections are numeric handles that are never reused.

## CR-1 Items

```ts
encrypt_item(session, item_json, tenant_id, item_id, field_path): Uint8Array
update_item(session, previous, item_json, tenant_id, item_id, field_path): Uint8Array
decrypt_item(session, ciphertext, tenant_id, item_id, field_path): string
decrypt_item_field(session, ciphertext, tenant_id, item_id, field_path, field_name): string
decrypt_text(session, ciphertext, tenant_id, item_id, field_path): string
decrypt_item_summaries(session, records_json, ciphertexts): Promise<string>
```

- `tenant_id`, `item_id` and `field_path` are bound to the ciphertext. Reading it as any other record fails.
- `decrypt_item` returns passkeys with an empty `private_key`. Save the edited item with `update_item` and the ciphertext it came from. `encrypt_item` is for new items and refuses an empty key.
- `field_name` is `username`, `password`, `totp`, `notes`, `summary`, or a JSON pointer such as `/data/payment_card/number`. Private keys are refused.
- `decrypt_text` is for other records: folder names, settings, generator history.
- `decrypt_item_summaries` returns `{ items, failed }`. `failed` lists the IDs of damaged items. The call blocks its thread, so split a large vault into chunks.

**Names of records.** All clients have to use the same three values, or they cannot read each other's records:

| Record              | `tenant_id` | `item_id` | `field_path`         |
| ------------------- | ----------- | --------- | -------------------- |
| Item                | `user_id`   | Its ID    | `item`               |
| Folder name         | `user_id`   | Its ID    | `folder`             |
| Data of a device    | `user_id`   | `device`  | `sites`, `generated` |
| Only this extension | `user_id`   | `account` | Its purpose          |

## CR-2 Account and unlocking

```ts
opaque_register_start(account_id, password, kdf_params): Promise<Step>
opaque_register_finish(step, message2): Promise<Registration>
opaque_login_start(account_id, password, kdf_params): Promise<Step>
opaque_login_finish(step, message2): Promise<Step>
opaque_login_confirm(step, message4): Promise<number>              // login handle
unlock_with_account_wrap(login, account_wrap): Promise<number>     // session handle
create_unlock_record(session, account_id, device_id, password, kdf_params): Promise<Uint8Array>
unlock_with_password(account_id, device_id, password, record): Promise<number>
opaque_password_change_finish(step, message2, session): Promise<PasswordChange>
strength(password, user_inputs_json): string                       // { score: 0 to 4, … }
```

- Get `kdf_params` from `POST /api/v1/auth/kdf-params` before every online login, and never assume `default_kdf_params`, which is for registration. The server also answers for unknown accounts, with made-up parameters, and refuses a login that uses others.
- `Step` is `{ handle, message }`. Send `message` and pass `handle` to the next function. Each handle works once, also if the call fails. `opaque_cancel` drops one that is not needed any more.
- The login handle can wait for a second factor, because the server sends the account wrap only after that.
- Store the result of `create_unlock_record` after the first login. `unlock_with_password` opens the vault with it while the server is unreachable.
- A wrong password and an unknown account both fail with `authentication failed`.
- The account ID of the module is the email address, trimmed and with ASCII letters in lower case, as the server does it. Records of the vault are bound to the `user_id` of the server instead, see below.
- The server accepts each refresh token once and ends the session of the device when it sees one again. If the answer to a refresh is lost, the user has to sign in again. A short period in which `oriel-server` repeats its last answer would avoid that.
- `POST /api/v1/auth/register/finish` takes everything of `Registration` except `session`, also `wrapped_keypair`. Lock `session` and sign in normally afterwards.
- A password change starts with `opaque_register_start` for the new password. `opaque_password_change_finish` wraps the vault key of `session` for it, and the key itself stays the same.

**Account interface of `oriel-server`**, below `/api/v1/account`, with an access token:

| Request                               | Body                               | Answer                                          |
| ------------------------------------- | ---------------------------------- | ----------------------------------------------- |
| `GET /`                               |                                    | `kdf_params`, `two_step` (`null` or codes left) |
| `POST /reauth/start`                  | `message`                          | `login_id`, `message`                           |
| `POST /reauth/finish`                 | `login_id`, `message`              | `confirmed_message`, `proof`                    |
| `POST /password/start`                | `message`                          | `message`                                       |
| `POST /password/finish`               | `proof`, `message`, `account_wrap` | New tokens. All other devices are signed out    |
| `POST /mfa/totp/setup`                | `proof`                            | `secret`, `uri`. Nothing is stored yet          |
| `POST /mfa/totp/enable`               | `proof`, `secret`, `code`          | `recovery_codes`                                |
| `POST /mfa/recovery-codes`            | `proof`                            | `recovery_codes`                                |
| `POST /mfa/disable`                   | `proof`                            | `{}`                                            |
| `GET /devices`, `DELETE /devices/:id` |                                    | `devices`, `{}`                                 |

- `proof` is valid for 5 minutes. After that, the server refuses it with the reason `proof_expired`.
- `error.details.reason` tells why something was refused: `wrong_password`, `wrong_code`, `proof_expired`, `account_already_exists`, `registration_closed`, `two_step_already_on`, `two_step_already_off`. A refresh with the reason `device_revoked` means that this device was signed out.

## CR-3, CR-8 and CR-9 Desktop bridge endpoint

```ts
bridge_identity_create(): number
bridge_identity_export(identity): Uint8Array                       // secret
bridge_identity_import(seeds): number
bridge_handshake_start(identity): Step
bridge_handshake_finish(state, identity, message2, pinned_peer?): Step
bridge_fingerprint(connection): string
bridge_peer_identity(connection): Uint8Array
bridge_seal(connection, bytes): Uint8Array      bridge_open(connection, bytes): Uint8Array
bridge_encode(message_json): Uint8Array         bridge_decode(bytes): string
bridge_unlock_start(): Step                                        // message: response_key
bridge_unlock_finish(key, account_id, sealed, now_unix): number    // session handle
bridge_close(handle): boolean
```

- Handshake: Noise-XX combined with X-Wing (`X25519 + ML-KEM-768`), end to end between extension and desktop. `oriel-nm-host` relays ciphertext only.
- Wrap the exported identity with a non-extractable WebCrypto key before storing it, like the session blob.
- Leave out `pinned_peer` only while pairing. Afterwards pass what `bridge_peer_identity` returned then. Another desktop fails with `untrusted peer`.
- `bridge_fingerprint` returns the five words that both applications show, joined with hyphens.
- Pass the same identity to both steps of a handshake. The first message commits to it and to a random nonce, and the third one opens the commitment. The words depend on nothing that either side can still choose afterwards.
- **Both sides allow only one handshake per pairing.** If it fails, only the user may start another. Every handshake gives an attacker in the middle one more guess at the words, which are only 30 bits.
- Transport: native host `com.oriel.bridge`. It lets in `pk-extension@password-keeper` in Firefox and `pilokmibkhjmbnfkjclejjdndjmepccg` in Chromium, an ID that comes from `key` in the manifest. Each native message is `{ "v": 1, "data": "<base64>" }` with one handshake message or one sealed frame of at most 1 MB. Browsers accept at most 1 MB of JSON from a host, so a frame to the extension has to stay below about 780 KB. The host itself may only send `{ "v": 1, "error": "desktop-not-running" }`, which nobody has signed and which therefore only ends a connection.
- Order: message 1 from the extension, message 2 from the desktop, message 3 from the extension, then sealed frames. While pairing, each side sends `bridge/hello` when its user has confirmed the words. Between paired sides, each sends it right after the handshake. Any other message before the hello, a second hello, or a message that only the extension may send closes the channel.
- `unlock/request` carries `response_key`, the message of `bridge_unlock_start`, which is new for every request. `unlock/response` carries the session that the desktop has sealed to it with `seal_unlock_session` of `oriel-ipc-proto`, or `null` if the user said no. `account_id` names the account of that session, or is `null` too. It is the `user_id` of the server, and lets the extension say that the desktop app has another account. Only the seal proves the account, so opening checks it again. The key works once, also if opening fails.
- Messages: `bridge/hello`, `unlock/request`, `unlock/response`, `lock/broadcast`, `vault/changed`, `fill/open`, `agent/fill`, `agent/fill-result`. In JSON, the name is the only key of the object: `{ "lock/broadcast": { "reason": "idle" } }`.

## CR-4 Agent grant verification

```ts
verify_agent_grant(
  grant, signature, verifying_key, now_unix, op_json, item_id, item_tags, target_host, prior_uses,
): string   // the grant as JSON, or an error
```

Grants are signed with Ed25519 and ML-DSA-65. **The paired desktop app signs them** with the signing key that it proves in the handshake, which is the last 1985 bytes of `bridge_peer_identity`. So the extension needs no other key, and a grant from anybody else is refused. `p1` calls the argument the key of the principal, so the Backend Master still has to confirm this.

The extension calls this itself, whatever the desktop has approved. It has to count `prior_uses` by `grant_id`. Checks on tab, frame and visibility stay in the extension.

The extension reports an expired grant (`agent grant expired`) in `agent/fill` results as `GrantExpired`, a host outside the grant (`domain not allowed by grant`) as `OriginMismatch`, and any other refusal as `PolicyDenied`.

Since v0.10.0, only grants of format 2 are valid. They add two fields:

- `access_level`: `"read"` or `"read_write"`. **A fill needs `"read_write"`**, because whoever is signed in can also change things. The module does not check this for a fill, so the extension does, and answers `PolicyDenied`.
- `secret_place`: where an HTTP request may carry the secret. It has no meaning for a fill, and the extension ignores it.

What a grant cannot say yet, and what the extension does until it can:

| Missing                                   | Until then                                                      |
| ----------------------------------------- | --------------------------------------------------------------- |
| Whether `fill-only` is allowed            | Always `PolicyDenied`                                           |
| Whether a browser under automation is not | Never `AutomationControlled`. `forbid_automation: true` is read |

## CR-5 Launcher and agent fill messages

The JSON forms that `bridge_decode` returns and `bridge_encode` takes:

```ts
type FillOpen = {
  "fill/open": { request_id: string; item_id: string; uri: string; expires_at: number };
};

type AgentFillRequest = {
  "agent/fill": {
    request_id: string;
    pk_ref: string;
    item_id: string;
    fields: FieldKind[];
    target_tab_selector: "active" | { origin: string } | { tab_id: number };
    policy: "fill-and-submit" | "fill-only";
    grant_cbor: number[]; // principal, item scope, hosts, operations, expiry, max_uses
    grant_signature: number[];
  };
};

type AgentFillResult = {
  "agent/fill-result":
    | {
        Ok: {
          origin: string;
          title: string | null;
          filled_field_kinds: FieldKind[];
          submitted: boolean;
          exposure: string; // always "dom-readable"
        };
      }
    | {
        Err: {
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
      };
};
```

`agent/fill-result` does not name its request. The extension answers one request after the other, in their order, so the desktop app must not reorder them. There is also no message for "the user has stopped all agents": the desktop app learns it from `PolicyDenied` for the next request.

`fill/open` carries no secret. `expires_at` is in Unix seconds, and the extension never waits longer than a minute. It opens `uri` in a new tab, takes only HTTP and HTTPS, and fills once, on a site that the item was saved for. Without access to all sites, the page opens but the user has to fill it from the toolbar button. No answer is sent.

`filled_field_kinds` is the canonical name. The `blind-exec-and-browser-fill` spec in `p7` still calls it `filled` and omits `exposure`, and needs a correction there.

## CR-6 Passkeys

```ts
webauthn_validate_rp_id(origin, rp_id?): string
webauthn_create(session, tenant_id, item_id, field_path, ciphertext, new_item_json, request_json, now_ms): CreatedPasskey
webauthn_get(session, ciphertext, tenant_id, item_id, field_path, credential_id, request_json): string
webauthn_list(session, ciphertext, tenant_id, item_id, field_path): string
```

- `CreatedPasskey` is `{ ciphertext, response_json }`. Store `ciphertext` before the page gets the response. Pass either `ciphertext` of an existing login or `new_item_json`, not both.
- Both requests take an explicit `user_verified: bool` that alone controls the `UV` bit. The background passes `true` only if the user was verified for that same request. `UP`, `BE` and `BS` are always set and `signCount` is 0.
- `origin` in a request is the one that the browser reports, never one that the page names.
- Binary members are unpadded base64url.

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

**Provider state.** Both endpoints are implemented and tested together (`src/ws/`, `src/vault/mod.rs`, `tests/vault_sync.rs`). A running server issues tickets since oriel-server #3, which mounts `vault_router` in `src/app.rs`.
