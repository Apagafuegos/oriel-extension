import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { concatBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

// The desktop's end of the encrypted channel, written from the description of the protocol with
// other libraries than `oriel-core` uses, so that a mistake there cannot hide itself. For tests only:
// it takes no care of its keys.

const CONTEXT = "pk-noise-xx-hybrid-v2";
const SUITE = Uint8Array.of(1);
const SIZES = {
  ...{ xwingKey: 1216, xwingText: 1120, commitment: 32, nonce: 32 },
  ...{ verifyingKey: 1 + 32 + 1952, signature: 1 + 64 + 3309 },
} as const;
const WORDS = (
  "acorn amber anchor apple aspen atlas badge basil beacon birch bison bloom breeze brook canyon " +
  "cedar chalk cider cliff cloud clover cobalt comet coral crane creek crown cypress delta dune " +
  "eagle ember falcon fern finch fjord flint forest frost garden glacier granite harbor hazel " +
  "heron horizon ivory jasper juniper kestrel lagoon lantern laurel linen lotus maple marble " +
  "meadow meteor nebula nectar oak obsidian olive"
).split(" ");

const hash = (...parts: (string | Uint8Array)[]) =>
  sha512(concatBytes(...parts.map((it) => (typeof it === "string" ? utf8ToBytes(it) : it))));
const isSame = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;

/** Byte strings of `postcard`: the length in groups of 7 bits, then the content. */
function writeBytes(content: Uint8Array): Uint8Array {
  const head: number[] = [];
  let rest = content.length;
  for (; rest > 127; rest >>= 7) head.push((rest & 127) | 128);
  return concatBytes(Uint8Array.of(...head, rest), content);
}
/** Reads byte strings of known lengths, the last one up to the end. */
function readBytes(message: Uint8Array, sizes: readonly number[]): Uint8Array[] {
  let at = 0;
  const parts = sizes.map((size) => {
    const start = at + writeBytes(new Uint8Array(size)).length - size;
    const part = message.slice(start, start + size);
    if (!isSame(writeBytes(part), message.slice(at, start + size))) throw new Error("Bad message");
    at = start + size;
    return part;
  });
  if (at !== message.length) throw new Error("Bad message");
  return parts as Uint8Array[];
}

/** What both halves of a signature sign. */
const representative = (key: Uint8Array, message: Uint8Array, context = CONTEXT) =>
  concatBytes(
    ...[utf8ToBytes("pk-hybrid-sig-ed25519-mldsa65-v1"), SUITE, hash(key)],
    ...[Uint8Array.of(context.length), utf8ToBytes(context), hash(message)],
  );
const mldsaOptions = { context: utf8ToBytes("pk-hybrid-sig-v1") };
function isSigned(key: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  const signed = representative(key, message);
  return (
    signature[0] === 1 &&
    ed25519.verify(signature.slice(1, 65), signed, key.slice(1, 33)) &&
    ml_dsa65.verify(signature.slice(65), signed, key.slice(33), mldsaOptions)
  );
}

/** A key from a shared secret, bound to the public key and the ciphertext that it came from. */
export function subkey(
  secret: Uint8Array,
  purpose: string,
  key: Uint8Array,
  text: Uint8Array,
  domain = "pk-xwing-key-v1",
) {
  const salt = hash("pk-xwing-hkdf-salt-v1", SUITE, key, text);
  const info = concatBytes(
    ...[utf8ToBytes(domain), SUITE, Uint8Array.of(purpose.length)],
    ...[utf8ToBytes(purpose), Uint8Array.of(0, 32)],
  );
  return hkdf(sha512, secret, salt, info, 32);
}

export interface Transport {
  /** The five words that the desktop shows. */
  readonly fingerprint: string;
  /** Public keys that the extension has proved to own. */
  readonly peer: Uint8Array;
  seal(plain: Uint8Array): Uint8Array;
  /** Throws if the frame is not the next one of this channel. */
  open(sealed: Uint8Array): Uint8Array;
}
export interface Answer {
  readonly message: Uint8Array;
  /** Takes the third message. `pinned` is missing only while pairing. */
  finish(message: Uint8Array, pinned?: Uint8Array): Transport;
}
export interface Identity {
  readonly publicKeys: Uint8Array;
  /** Signs what `grant.ts` has written. */
  signGrant(grant: Uint8Array): Uint8Array;
  /** Takes the first message of a handshake. */
  answer(message: Uint8Array): Answer;
}

export function createIdentity(): Identity {
  const kem = xwing.keygen();
  const [edSeed, mldsa] = [randomBytes(32), ml_dsa65.keygen(randomBytes(32))];
  const verifyingKey = concatBytes(SUITE, ed25519.getPublicKey(edSeed), mldsa.publicKey);
  const sign = (message: Uint8Array, context?: string) => {
    const signed = representative(verifyingKey, message, context);
    const [first, second] = [
      ed25519.sign(signed, edSeed),
      ml_dsa65.sign(signed, mldsa.secretKey, mldsaOptions),
    ];
    return concatBytes(SUITE, first, second);
  };
  const publicKeys = concatBytes(writeBytes(kem.publicKey), writeBytes(verifyingKey));

  const answer = (first: Uint8Array): Answer => {
    // The commitment has a fixed length and therefore no length in front of it.
    const [theirKey] = readBytes(first.slice(0, -SIZES.commitment), [SIZES.xwingKey]) as [
      Uint8Array,
    ];
    const commitment = first.slice(-SIZES.commitment);
    const toThem = xwing.encapsulate(theirKey);
    const ephemeral = xwing.keygen();
    const second = hash(
      ...["pk-noise-xx-hybrid-transcript-v2", ":m2:"],
      new Uint8Array(new BigUint64Array([BigInt(first.length)]).buffer).reverse(),
      ...[first, toThem.cipherText, ephemeral.publicKey, kem.publicKey, verifyingKey],
    );
    const message = concatBytes(
      ...[writeBytes(toThem.cipherText), writeBytes(ephemeral.publicKey), publicKeys],
      writeBytes(sign(second)),
    );

    const finish = (third: Uint8Array, pinned?: Uint8Array): Transport => {
      // The nonce has no length in front of it either, and comes before the signature.
      const end = third.length - writeBytes(new Uint8Array(SIZES.signature)).length;
      const nonce = third.slice(end - SIZES.nonce, end);
      const [signature] = readBytes(third.slice(end), [SIZES.signature]) as [Uint8Array];
      const [text, staticText, peerKem, peerKey] = readBytes(third.slice(0, end - SIZES.nonce), [
        ...[SIZES.xwingText, SIZES.xwingText, SIZES.xwingKey, SIZES.verifyingKey],
      ]) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
      const peer = concatBytes(writeBytes(peerKem), writeBytes(peerKey));
      if (pinned !== undefined && !isSame(pinned, peer)) throw new Error("Unknown extension");
      const opened = hash("pk-bridge-commitment-v2:", nonce, peerKem, peerKey);
      if (!isSame(opened.slice(0, SIZES.commitment), commitment)) throw new Error("Other keys");
      const transcript = hash(
        ...["pk-noise-xx-hybrid-transcript-v2", ":m3:"],
        ...[second, text, staticText, peerKem, peerKey, nonce],
      );
      if (!isSigned(peerKey, transcript, signature)) throw new Error("Bad signature");
      const secrets = concatBytes(
        subkey(toThem.sharedSecret, "pk-noise-e", theirKey, toThem.cipherText),
        subkey(
          ...([xwing.decapsulate(text, ephemeral.secretKey), "pk-noise-r"] as const),
          ...([ephemeral.publicKey, text] as const),
        ),
        subkey(
          ...([xwing.decapsulate(staticText, kem.secretKey), "pk-noise-s"] as const),
          ...([kem.publicKey, staticText] as const),
        ),
      );
      const derive = (label: string) =>
        hkdf(sha512, secrets, transcript, utf8ToBytes(`pk-noise-${label}-v1`), 32);
      // Nothing that the extension can still choose in its third message goes into the words.
      const digest = hash("pk-bridge-fingerprint-v2:", second, nonce);
      const words = [...digest.slice(0, 5)].map((it) => WORDS[it % WORDS.length]).join("-");
      return createTransport(derive("r2i"), derive("i2r"), derive("hhash"), peer, words);
    };
    return { message, finish };
  };
  return { publicKeys, answer, signGrant: (grant) => sign(grant, "pk-agent-grant-v1") };
}

function createTransport(
  sendKey: Uint8Array,
  receiveKey: Uint8Array,
  channel: Uint8Array,
  peer: Uint8Array,
  fingerprint: string,
): Transport {
  let [sent, received] = [0, 0];
  const cipher = (key: Uint8Array, count: number) => {
    const nonce = new Uint8Array(24);
    new DataView(nonce.buffer).setBigUint64(16, BigInt(count));
    return xchacha20poly1305(key, nonce, channel);
  };
  return {
    fingerprint,
    peer,
    seal: (plain) => cipher(sendKey, sent++).encrypt(plain),
    open: (sealed) => {
      const plain = cipher(receiveKey, received).decrypt(sealed);
      received += 1;
      return plain;
    },
  };
}
