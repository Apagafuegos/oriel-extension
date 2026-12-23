// What the page script and the isolated script say to each other. The page can read and forge all of
// it, which only lets it act as itself: the background takes the origin from the browser.
// Everything travels as JSON text, because Firefox puts a wrapper around objects of the page.

/** Comes with the port. Not a secret. */
export const HANDSHAKE = "oriel:webauthn";

export type Ceremony = "create" | "get";

export type PageRequest =
  | {
      readonly id: number;
      readonly type: Ceremony;
      readonly mediation: unknown;
      /** In the JSON form of the standard. */
      readonly options: unknown;
    }
  | { readonly id: number; readonly type: "cancel" };

/** The JSON form of the standard, for a new passkey or for a sign-in. */
export interface CredentialJson {
  readonly id: string;
  readonly rawId: string;
  readonly type: "public-key";
  readonly authenticatorAttachment?: string;
  readonly clientExtensionResults: object;
  readonly response: {
    readonly clientDataJSON: string;
    readonly authenticatorData: string;
    readonly attestationObject?: string;
    readonly transports?: readonly string[];
    readonly publicKey?: string;
    readonly publicKeyAlgorithm?: number;
    readonly signature?: string;
    readonly userHandle?: string;
  };
}

export type PageAnswer =
  /** The user sees a question now, so the page script stops counting the time. */
  | { readonly id: number; readonly type: "prompt" }
  /** The browser's own implementation has to handle the request. */
  | { readonly id: number; readonly type: "native" }
  /** The user said no. */
  | { readonly id: number; readonly type: "denied"; readonly error: string }
  | { readonly id: number; readonly type: "credential"; readonly credential: CredentialJson };
