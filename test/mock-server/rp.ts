import { randomBytes } from "node:crypto";
import type { CredentialJson } from "../../src/webauthn/channel.ts";
import { type Expected, verifyCreation, verifySignIn } from "../browser/support/relying-party.ts";

// A site that uses passkeys. The page only passes messages on. What counts is decided here, outside
// of the browser, like on a real server.

export type RpMessage =
  | { readonly type: "begin" }
  | { readonly type: "create" | "get"; readonly credential: CredentialJson };

/** Functions of the page. It expects a global `rp`, which sends a message to `answer` below. */
export const PAGE_SCRIPT = `
  const bytes = (text) => Uint8Array.from(
    atob(text.replaceAll("-", "+").replaceAll("_", "/")), (it) => it.charCodeAt(0));
  const text = (it) => new TextEncoder().encode(it);
  const registered = [];
  const register = async (options, rest) => {
    const challenge = bytes(await rp({ type: "begin" }));
    const it = await navigator.credentials.create({ publicKey: {
      challenge, rp: { name: "Shop" },
      user: { id: text("user-jane"), name: "jane", displayName: "Jane" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { residentKey: "required" }, ...options,
    }, ...rest });
    if (it === null) return null;
    registered.push(it.id);
    return rp({ type: "create", credential: it.toJSON() });
  };
  const signIn = async (options, rest) => {
    const challenge = bytes(await rp({ type: "begin" }));
    const it = await navigator.credentials.get({ publicKey: { challenge, ...options }, ...rest });
    return it === null ? null : rp({ type: "get", credential: it.toJSON() });
  };
  const credential = (id) => ({ type: "public-key", id: bytes(id) });
`;

export function createRelyingParty(expected: Omit<Expected, "challenge">) {
  const keys = new Map<string, CryptoKey>();
  /** Every challenge counts once. */
  let challenge: string | null = null;

  return {
    /**
     * Returns the challenge, or the ID of a passkey. `isForeign` tells which passkeys the browser
     * made. Its own answers are not under test, so they only have to answer the challenge.
     */
    async answer(message: RpMessage, isForeign: (id: string) => Promise<boolean>): Promise<string> {
      if (message.type === "begin") {
        challenge = randomBytes(32).toString("base64url");
        return challenge;
      }
      const { type, credential } = message;
      if (challenge === null) throw new Error("There is no challenge");
      const it = { ...expected, challenge };
      challenge = null;
      if (await isForeign(credential.id)) {
        const data = Buffer.from(credential.response.clientDataJSON, "base64url").toString();
        if (JSON.parse(data).challenge !== it.challenge) throw new Error("Another challenge");
        return credential.id;
      }
      if (type === "create") {
        keys.set(credential.id, (await verifyCreation(credential, it)).publicKey);
      } else {
        const publicKey = keys.get(credential.id);
        if (publicKey === undefined) throw new Error("Unknown passkey");
        await verifySignIn(credential, { ...it, publicKey });
      }
      return credential.id;
    },
  };
}
