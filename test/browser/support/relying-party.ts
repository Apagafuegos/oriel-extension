import type { CredentialJson } from "../../../src/webauthn/channel.ts";

// What a website does with the answers, written from the WebAuthn standard and with WebCrypto. It
// uses nothing of `oriel-core`, so that a mistake there cannot hide itself. Throws if a check fails.

export const toBase64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
export const fromBase64url = (text: string): Uint8Array<ArrayBuffer> => {
  if (!/^[\w-]*$/.test(text)) throw new Error("Not base64url without padding");
  const plain = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(plain, (it) => it.charCodeAt(0));
};

type Cbor = number | string | Uint8Array<ArrayBuffer> | Map<Cbor, Cbor>;
/** Enough of CBOR for an attestation object and a COSE key. Returns the value and where it ends. */
function decode(bytes: Uint8Array<ArrayBuffer>, start = 0): [Cbor, number] {
  const head = bytes[start];
  if (head === undefined) throw new Error("Unexpected end");
  const info = head & 31;
  const size = info < 24 ? 0 : 2 ** (info - 24);
  if (size > 4) throw new Error("Unexpected length");
  let at = start + 1 + size;
  const length =
    size === 0 ? info : bytes.slice(start + 1, at).reduce((all, byte) => all * 256 + byte, 0);
  const major = head >> 5;
  if (major === 0) return [length, at];
  if (major === 1) return [-1 - length, at];
  if (major === 2 || major === 3) {
    const content = bytes.slice(at, at + length);
    if (content.length !== length) throw new Error("Unexpected end");
    return [major === 2 ? content : new TextDecoder().decode(content), at + length];
  }
  if (major !== 5) throw new Error("Unexpected type");
  const map = new Map<Cbor, Cbor>();
  for (let count = 0; count < length; count++) {
    const [key, valueAt] = decode(bytes, at);
    const [value, end] = decode(bytes, valueAt);
    map.set(key, value);
    at = end;
  }
  return [map, at];
}

export interface Expected {
  readonly challenge: string;
  readonly origin: string;
  readonly rpId: string;
  /** Set if the site expects to be in a frame of another site. */
  readonly topOrigin?: string;
}
const check = (isTrue: boolean, what: string) => {
  if (!isTrue) throw new Error(`The site refuses: ${what}`);
};
const isSame = (a: Uint8Array, b: Uint8Array) => toBase64url(a) === toBase64url(b);

function checkClientData(text: string, type: string, expected: Expected): void {
  const data = JSON.parse(new TextDecoder().decode(fromBase64url(text)));
  check(data.type === type, "type");
  check(data.challenge === expected.challenge, "challenge");
  check(data.origin === expected.origin, "origin");
  check(data.crossOrigin === (expected.topOrigin !== undefined), "crossOrigin");
  check(data.topOrigin === expected.topOrigin, "topOrigin");
}
async function checkAuthenticatorData(data: Uint8Array<ArrayBuffer>, { rpId }: Expected) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rpId));
  check(isSame(data.slice(0, 32), new Uint8Array(hash)), "rpIdHash");
  const flags = data[32] ?? 0;
  const has = (bit: number) => (flags & bit) !== 0;
  check(has(1), "user presence");
  check(isSame(data.slice(33, 37), new Uint8Array(4)), "signature counter");
  return { up: has(1), uv: has(4), be: has(8), bs: has(16) };
}

export async function verifyCreation({ id, rawId, type, response }: CredentialJson, it: Expected) {
  check(type === "public-key" && id === rawId, "ID");
  checkClientData(response.clientDataJSON, "webauthn.create", it);
  const bytes = fromBase64url(response.attestationObject ?? "");
  const [attestation, end] = decode(bytes);
  check(attestation instanceof Map && end === bytes.length, "attestation object");
  const map = attestation as Map<Cbor, Cbor>;
  check(map.get("fmt") === "none", "attestation format");
  check((map.get("attStmt") as Map<Cbor, Cbor>).size === 0, "attestation statement");
  const data = map.get("authData") as Uint8Array<ArrayBuffer>;
  check(isSame(data, fromBase64url(response.authenticatorData)), "authenticator data");
  const flags = await checkAuthenticatorData(data, it);
  check(((data[32] ?? 0) & 64) !== 0, "attested credential");
  const idEnd = 55 + (data[53] ?? 0) * 256 + (data[54] ?? 0);
  check(isSame(data.slice(55, idEnd), fromBase64url(id)), "credential ID");
  const [key, keyEnd] = decode(data, idEnd);
  check(keyEnd === data.length, "end of the authenticator data");

  // The site may use the key in either form, so both have to be the same.
  const cose = key as Map<Cbor, Cbor>;
  const algorithm = cose.get(3) as number;
  check(algorithm === response.publicKeyAlgorithm, "algorithm");
  const x = cose.get(-2) as Uint8Array<ArrayBuffer>;
  const y = cose.get(-3) as Uint8Array<ArrayBuffer> | undefined;
  const raw = y === undefined ? x : new Uint8Array([4, ...x, ...y]);
  const publicKey = await importKey("spki", fromBase64url(response.publicKey ?? ""), algorithm);
  check(isSame(new Uint8Array(await crypto.subtle.exportKey("raw", publicKey)), raw), "public key");
  return { publicKey, algorithm, flags };
}

const importKey = (format: "spki" | "raw", key: Uint8Array<ArrayBuffer>, algorithm: number) =>
  crypto.subtle.importKey(
    ...([format, key] as const),
    algorithm === -7 ? { name: "ECDSA", namedCurve: "P-256" } : { name: "Ed25519" },
    ...([true, ["verify"]] as const),
  );

/** WebCrypto wants both numbers of an ECDSA signature with 32 bytes, and WebAuthn sends DER. */
function fromDer(der: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const read = (at: number): [Uint8Array, number] => {
    check(der[at] === 2, "signature encoding");
    const end = at + 2 + (der[at + 1] ?? 0);
    const number = der.slice(at + 2, end);
    return [number.length > 32 ? number.slice(number.length - 32) : number, end];
  };
  check(der[0] === 48 && der[1] === der.length - 2, "signature encoding");
  const [r, next] = read(2);
  const [s, end] = read(next);
  check(end === der.length, "signature encoding");
  const raw = new Uint8Array(64);
  raw.set(r, 32 - r.length);
  raw.set(s, 64 - s.length);
  return raw;
}

export async function verifySignIn(
  { id, rawId, response }: CredentialJson,
  { publicKey, ...expected }: Expected & { readonly publicKey: CryptoKey },
) {
  check(id === rawId, "ID");
  checkClientData(response.clientDataJSON, "webauthn.get", expected);
  const data = fromBase64url(response.authenticatorData);
  check(data.length === 37, "authenticator data");
  const flags = await checkAuthenticatorData(data, expected);
  const client = fromBase64url(response.clientDataJSON);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", client));
  const signature = fromBase64url(response.signature ?? "");
  const isEcdsa = publicKey.algorithm.name === "ECDSA";
  const isValid = await crypto.subtle.verify(
    isEcdsa ? { name: "ECDSA", hash: "SHA-256" } : { name: "Ed25519" },
    ...([publicKey, isEcdsa ? fromDer(signature) : signature] as const),
    new Uint8Array([...data, ...hash]),
  );
  check(isValid, "signature");
  return flags;
}
