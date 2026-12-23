import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { concatBytes, randomBytes } from "@noble/hashes/utils.js";
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js";
import { type Cbor, encode } from "./grant.ts";
import { subkey } from "./responder.ts";

// The answer to `unlock/request` as the desktop app seals it, written from the description of
// `oriel-core` like `responder.ts`.

/** Version 1, XChaCha20-Poly1305, no password. */
const HEADER = [1, 1, 0] as const;

/** Seals what `export_session_blob` returns to the key of a request. */
export function sealSession(
  responseKey: readonly number[],
  accountId: string,
  session: Uint8Array,
): number[] {
  const publicKey = Uint8Array.from(responseKey);
  const { cipherText, sharedSecret } = xwing.encapsulate(publicKey);
  const key = subkey(
    ...([sharedSecret, "pk-unlock-response-v1", publicKey, cipherText] as const),
    "pk-xwing-wrap-v1",
  );
  const [contentKey, keyNonce, nonce] = [randomBytes(32), randomBytes(24), randomBytes(24)];
  const bind = (domain: string) =>
    bytes([domain, ...HEADER, accountId, "session-blob-v1", "session-blob"]);
  const envelope = bytes([
    ...[...HEADER, keyNonce, nonce],
    xchacha20poly1305(key, keyNonce, bind("pk-env-dek-v1")).encrypt(contentKey),
    xchacha20poly1305(contentKey, nonce, bind("pk-env-payload-v1")).encrypt(session),
  ]);
  return [...concatBytes(cipherText, bytes([1, envelope]))];
}
const bytes = (value: Cbor) => Uint8Array.from(encode(value));
