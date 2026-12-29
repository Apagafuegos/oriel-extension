import { defineUnlistedScript } from "wxt/utils/define-unlisted-script";
import {
  type Ceremony,
  type CredentialJson,
  HANDSHAKE,
  type PageAnswer,
  type PageRequest,
} from "@/src/webauthn/channel.ts";

// Offers the passkeys of the vault to `navigator.credentials`. This runs in the world of the page, so
// it has no secrets and decides nothing. Whatever it cannot handle goes to the browser as it came.

/** How long the extension may take before the user sees a question. */
const PATIENCE_MS = 3_000;

const PLAIN = 0;
const BYTES = 1;
/** Members of the options that are read. The browser ignores unknown ones, and so do we. */
type Shape = typeof PLAIN | typeof BYTES | readonly [Shape] | { readonly [key: string]: Shape };
const DESCRIPTORS = [{ type: PLAIN, id: BYTES, transports: PLAIN }] as const;
/** The background decides which extensions only the browser can answer, so all are passed on. */
const COMMON = { challenge: BYTES, timeout: PLAIN, hints: PLAIN, extensions: PLAIN } as const;
const SHAPES: Readonly<Record<Ceremony, Shape>> = {
  create: {
    ...COMMON,
    rp: { id: PLAIN, name: PLAIN },
    user: { id: BYTES, name: PLAIN, displayName: PLAIN },
    pubKeyCredParams: [{ type: PLAIN, alg: PLAIN }],
    excludeCredentials: DESCRIPTORS,
    authenticatorSelection: {
      ...{ authenticatorAttachment: PLAIN, residentKey: PLAIN, requireResidentKey: PLAIN },
      userVerification: PLAIN,
    },
    attestation: PLAIN,
  },
  get: { ...COMMON, rpId: PLAIN, allowCredentials: DESCRIPTORS, userVerification: PLAIN },
};
/** The page takes any of these, so the browser has to offer them all together. */
const OTHER_TYPES = ["password", "federated", "identity", "otp", "digital"];

type Options = CredentialCreationOptions & CredentialRequestOptions;
type Native = (...input: unknown[]) => Promise<Credential | null>;

/** Safari has no such script: its OS provider handles passkeys. */
export default defineUnlistedScript({
  exclude: ["safari"],
  main() {
    // Taken now, because scripts of the page may replace them later.
    const { AbortController, AbortSignal, MessageChannel, Promise: BrowserPromise } = globalThis;
    const { DOMException } = globalThis;
    const { AuthenticatorAssertionResponse, AuthenticatorAttestationResponse } = globalThis;
    const { postMessage } = globalThis;
    const { CredentialsContainer, PublicKeyCredential } = globalThis;
    // Missing on insecure pages, and where an administrator has turned them off.
    if (!CredentialsContainer || !PublicKeyCredential) return;
    const methods = CredentialsContainer.prototype as unknown as Record<Ceremony, Native>;
    const { create, get } = methods;
    const native = { create, get };
    const { credentials } = navigator;

    const waiting = new Map<number, (answer: PageAnswer) => void>();
    let count = 0;
    let port: MessagePort | undefined;

    function send(request: PageRequest): void {
      const text = JSON.stringify(request);
      if (port === undefined) {
        const { port1, port2 } = new MessageChannel();
        port = port1;
        port1.onmessage = ({ data }) => {
          const answer = JSON.parse(data) as PageAnswer;
          waiting.get(answer.id)?.(answer);
        };
        postMessage(HANDSHAKE, "*", [port2]);
      }
      port.postMessage(text);
    }

    function encode(value: unknown): string {
      const isView = ArrayBuffer.isView(value);
      // Buffers may also come from another frame.
      if (!isView && Object.prototype.toString.call(value) !== "[object ArrayBuffer]") {
        throw new TypeError();
      }
      const bytes = isView
        ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        : new Uint8Array(value as ArrayBuffer);
      return btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=/g, "");
    }
    const decode = (text: string) =>
      Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (it) => it.charCodeAt(0))
        .buffer;

    /** The JSON form of `value`. Throws if the browser would not accept it either. */
    function read(value: unknown, shape: Shape): unknown {
      if (value === undefined || shape === PLAIN) return value;
      if (shape === BYTES) return encode(value);
      if (0 in shape) return [...(value as Iterable<unknown>)].map((it) => read(it, shape[0]));
      return Object.fromEntries(
        Object.entries(shape).map(([key, it]) => [
          key,
          read((value as Record<string, unknown>)[key], it),
        ]),
      );
    }

    /** An object that looks like one from the browser. */
    const imitate = (prototype: object, members: object) =>
      Object.create(
        prototype,
        Object.fromEntries(Object.entries(members).map(([key, value]) => [key, { value }])),
      );
    function toCredential(json: CredentialJson): Credential {
      const { id, rawId, type, response, authenticatorAttachment = null } = json;
      const { authenticatorData, attestationObject, publicKey, signature, userHandle } = response;
      const clientDataJSON = decode(response.clientDataJSON);
      const copy = (value: unknown) => JSON.parse(JSON.stringify(value));
      return imitate(PublicKeyCredential.prototype, {
        ...{ id, type, authenticatorAttachment, rawId: decode(rawId) },
        response:
          attestationObject === undefined
            ? imitate(AuthenticatorAssertionResponse.prototype, {
                ...{ clientDataJSON, authenticatorData: decode(authenticatorData) },
                signature: decode(signature as string),
                userHandle: userHandle === undefined ? null : decode(userHandle),
              })
            : imitate(AuthenticatorAttestationResponse.prototype, {
                ...{ clientDataJSON, attestationObject: decode(attestationObject) },
                getAuthenticatorData: () => decode(authenticatorData),
                getPublicKey: () => (publicKey === undefined ? null : decode(publicKey)),
                getPublicKeyAlgorithm: () => response.publicKeyAlgorithm,
                getTransports: () => copy(response.transports ?? []),
              }),
        getClientExtensionResults: () => copy(json.clientExtensionResults),
        toJSON: () => copy(json),
      });
    }

    /** Asks the extension. Resolves to `null` if the browser has to handle the request. */
    const ask = (
      type: Ceremony,
      { mediation, options }: { readonly mediation: unknown; readonly options: unknown },
      signal: AbortSignal | undefined,
      patience?: number,
    ) =>
      new BrowserPromise<Credential | null>((resolve, reject) => {
        const id = ++count;
        const end = () => {
          waiting.delete(id);
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
        };
        const cancel = () => {
          end();
          send({ id, type: "cancel" });
        };
        const abort = () => {
          reject(signal?.reason);
          cancel();
        };
        const giveUp = () => {
          resolve(null);
          cancel();
        };
        const timer = patience && setTimeout(giveUp, patience);
        waiting.set(id, (answer) => {
          if (answer.type === "prompt") return clearTimeout(timer);
          end();
          if (answer.type === "denied") {
            return reject(new DOMException("The operation was not allowed.", answer.error));
          }
          try {
            resolve(answer.type === "credential" ? toCredential(answer.credential) : null);
          } catch {
            resolve(null);
          }
        });
        signal?.addEventListener("abort", abort);
        try {
          send({ id, type, mediation, options });
        } catch {
          end();
          resolve(null);
        }
      });

    /** The request for the extension, or `undefined` if only the browser can handle the call. */
    function requestOf(type: Ceremony, options: Options | undefined) {
      try {
        const { publicKey, signal, mediation = "optional" } = options as Options;
        const isOurs =
          publicKey !== undefined &&
          (signal === undefined || (signal instanceof AbortSignal && !signal.aborted)) &&
          !OTHER_TYPES.some((it) => (options as Record<string, unknown>)[it] !== undefined);
        return isOurs
          ? { publicKey, signal, mediation, options: read(publicKey, SHAPES[type]) }
          : undefined;
      } catch {
        // The browser reports what is wrong with the options.
        return undefined;
      }
    }

    async function run(
      type: Ceremony,
      self: unknown,
      input: unknown[],
    ): Promise<Credential | null> {
      const callNative = (values = input) => Reflect.apply(native[type], self, values);
      const [options] = input as [Options?];
      const request = self === credentials ? requestOf(type, options) : undefined;
      if (request === undefined) return callNative();
      const { publicKey, signal, mediation } = request;
      if (type === "create" || mediation !== "conditional") {
        return (await ask(type, request, signal, PATIENCE_MS)) ?? callNative();
      }
      // Waits in the background of the page until the user chooses a passkey next to a field, of the
      // vault or of the browser. The end of one ends the other.
      const both = new AbortController();
      const abort = () => both.abort(signal?.reason);
      signal?.addEventListener("abort", abort);
      try {
        const theirs = callNative([{ publicKey, mediation, signal: both.signal }]);
        const ours = ask(type, request, both.signal).then((it) => it ?? theirs);
        return await BrowserPromise.race([theirs, ours]);
      } finally {
        signal?.removeEventListener("abort", abort);
        both.abort();
      }
    }

    // As methods, they have the same name and length as the originals, and are no constructors.
    Object.assign(methods, {
      create(...input: unknown[]) {
        return run("create", this, input);
      },
      get(...input: unknown[]) {
        return run("get", this, input);
      },
    });
  },
});
