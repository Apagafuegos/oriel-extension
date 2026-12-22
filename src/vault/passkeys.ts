import { ProtocolError } from "@/src/protocol/errors.ts";
import type {
  PasskeyOption,
  PasskeyQuestion,
  Payload,
  Proof,
  WebAuthnOutcome,
} from "@/src/protocol/messages.ts";
import type { ClientPort, Handlers } from "@/src/protocol/router.ts";
import type { ContentSender } from "@/src/protocol/sender.ts";
import type { CredentialJson } from "@/src/webauthn/channel.ts";
import type { Confirmations } from "./confirm.ts";
import type { Core } from "./core.ts";
import type { Items } from "./items.ts";
import type { Mutations } from "./mutations.ts";

// Passkeys for websites. The page says what it wants, the browser says who the page is, and the
// user decides in a window of the extension. Whatever does not fit goes to the browser's own
// implementation, so that a site never fails because of us.

const NATIVE: WebAuthnOutcome = { outcome: "native" };
const denied = (error: "NotAllowedError" | "InvalidStateError"): WebAuthnOutcome => ({
  ...{ outcome: "denied", error },
});
/** COSE numbers of ES256 and EdDSA, which `pk-domain` can create. */
const ALGORITHMS = [-7, -8];
/** Logins to choose from for a new passkey. */
const MAX_LOGINS = 50;
const NEW_LOGIN = "new";

export interface WebDocument {
  readonly sender: ContentSender;
  readonly port: ClientPort;
}
/** Who asks, as the browser reports it and `pk-domain` accepts it. */
interface Party {
  /** The relying party ID. */
  readonly site: string;
  readonly origin: string;
  /** Set if the request comes from a frame of another origin. */
  readonly topOrigin?: string;
}
interface Request {
  isCancelled: boolean;
  /** Closes the question of this request. */
  close: () => void;
}
interface Choice extends PasskeyOption {
  readonly run: (isVerified: boolean) => Promise<WebAuthnOutcome>;
}
interface Prompt {
  readonly choices: readonly Choice[];
  answer: (allow: boolean) => void;
  isVerified: boolean;
  /** What the user has agreed to, while it is carried out. */
  running: Promise<void> | null;
  outcome: WebAuthnOutcome;
}

/** What the module answers, in the form of the standard. */
interface Created {
  readonly credential_id: string;
  readonly client_data_json: string;
  readonly authenticator_data: string;
  readonly attestation_object: string;
  readonly public_key: string;
  readonly public_key_algorithm: number;
}
interface Signed {
  readonly credential_id: string;
  readonly client_data_json: string;
  readonly authenticator_data: string;
  readonly signature: string;
  readonly user_handle: string | null;
}
const outcomeWith = (
  id: string,
  response: CredentialJson["response"],
  clientExtensionResults: object,
): WebAuthnOutcome => {
  const credential: CredentialJson = {
    ...{ id, rawId: id, type: "public-key", authenticatorAttachment: "platform" },
    ...{ clientExtensionResults, response },
  };
  return { outcome: "credential", credential: { ...credential } };
};

export interface PasskeysOptions {
  readonly loadCore: () => Promise<Pick<Core, "webauthn_validate_rp_id">>;
  readonly items: Pick<Items, "passkeysFor" | "isProtected" | "sign" | "suggest">;
  readonly mutations: Pick<Mutations, "createPasskey">;
  readonly confirmations: Pick<Confirmations, "ask" | "isBusy">;
  readonly isLocked: () => Promise<boolean>;
  readonly isSignedOut: () => Promise<boolean>;
  /** Lets the user unlock in the extension's own window. */
  readonly unlock: () => Promise<boolean>;
  /** Compares a password with that of the open vault. */
  readonly prove: (password: string) => Promise<Proof>;
  readonly now: () => number;
}

export function createPasskeys(options: PasskeysOptions) {
  const { loadCore, items, mutations, confirmations, isLocked, isSignedOut } = options;
  const requests = new Map<ClientPort, Map<string, Request>>();
  const prompts = new Map<string, Prompt>();
  /** The request that has the attention of the user. A page cannot replace it by another one. */
  let current: Request | null = null;
  let messages = 0;

  /** `null` if only the browser can judge the request, for example one for a related origin. */
  async function identify(sender: ContentSender, rpId?: string): Promise<Party | null> {
    const { origin, topOrigin, frameId, originReported } = sender;
    if (origin === null) return null;
    // Without a reported origin, a sandboxed frame looks like the site it was loaded from.
    if (frameId !== 0 && (!originReported || topOrigin === null)) return null;
    const core = await loadCore();
    try {
      const site = core.webauthn_validate_rp_id(origin, rpId);
      if (topOrigin === null || topOrigin === origin) return { site, origin };
      // Throws if the page around the frame is not secure.
      core.webauthn_validate_rp_id(topOrigin);
      return { site, origin, topOrigin };
    } catch {
      return null;
    }
  }

  /** Tells the page script to stop counting the time. */
  const announce = ({ port }: WebDocument, requestId: string) =>
    port.postMessage({
      ...{ v: 1, id: `p${++messages}`, type: "webauthn/prompt", payload: { requestId } },
    });

  /** Keeps track of a request from its first moment, because the page may withdraw it any time. */
  async function track(
    { port }: WebDocument,
    requestId: string,
    run: (request: Request) => Promise<WebAuthnOutcome>,
  ): Promise<WebAuthnOutcome> {
    let own = requests.get(port);
    if (own === undefined) {
      own = new Map();
      requests.set(port, own);
      port.onDisconnect.addListener(() => {
        for (const id of [...(requests.get(port)?.keys() ?? [])]) cancel(port, id);
        requests.delete(port);
      });
    }
    if (own.has(requestId)) throw new ProtocolError("Malformed");
    const request: Request = { isCancelled: false, close: () => {} };
    own.set(requestId, request);
    try {
      return await run(request);
    } finally {
      own.delete(requestId);
      if (current === request) current = null;
    }
  }
  function cancel(port: ClientPort, requestId: string): void {
    const request = requests.get(port)?.get(requestId);
    if (request === undefined) return;
    request.isCancelled = true;
    request.close();
  }

  /**
   * Gets the attention of the user and an open vault. Resolves to whether they have just unlocked
   * it, which also verifies them, or to `null` if the browser has to take over.
   */
  async function begin(
    document: WebDocument,
    requestId: string,
    request: Request,
  ): Promise<{ readonly hasUnlocked: boolean } | null> {
    if (await isSignedOut()) return null;
    const wasLocked = await isLocked();
    if (request.isCancelled || current !== null || confirmations.isBusy()) return null;
    current = request;
    if (!wasLocked) return { hasUnlocked: false };
    announce(document, requestId);
    return (await options.unlock()) && !request.isCancelled ? { hasUnlocked: true } : null;
  }

  async function ask(
    document: WebDocument,
    requestId: string,
    request: Request,
    question: Omit<PasskeyQuestion, "options" | "isVerified">,
    choices: readonly Choice[],
    hasUnlocked: boolean,
  ): Promise<WebAuthnOutcome> {
    // The page has given up, and the browser has taken over.
    if (request.isCancelled) return NATIVE;
    announce(document, requestId);
    let name = "";
    const prompt: Prompt = {
      ...{ choices, answer: () => {}, isVerified: hasUnlocked, running: null },
      outcome: denied("NotAllowedError"),
    };
    const shown = choices.map(({ run: _, ...option }) => option);
    await confirmations.ask(
      () => ({ ...question, options: shown, isVerified: prompt.isVerified }),
      (id, answer) => {
        name = id;
        prompt.answer = answer;
        prompts.set(id, prompt);
        request.close = () => answer(false);
      },
    );
    prompts.delete(name);
    // The window may be closed while the passkey is stored. Then the site still has to get it.
    await prompt.running?.catch(() => {});
    return prompt.outcome;
  }

  const find = (id: string): Prompt => {
    const prompt = prompts.get(id);
    if (prompt === undefined) throw new ProtocolError("NotFound");
    return prompt;
  };
  function finish(prompt: Prompt, outcome: WebAuthnOutcome): null {
    if (prompt.running !== null) return null;
    prompt.outcome = outcome;
    prompt.answer(true);
    return null;
  }

  const clientData = ({ origin, topOrigin }: Party, challenge: string) => ({
    ...{ origin, challenge, cross_origin: topOrigin !== undefined, top_origin: topOrigin ?? null },
  });
  const about = ({ site, origin, topOrigin }: Party) => ({
    ...{ site, origin, ...(topOrigin === undefined ? {} : { topOrigin }) },
  });
  const wantsSecurityKey = (hints: readonly string[] = []) => hints[0] === "security-key";
  const stopIfCancelled = (request: Request) => {
    if (request.isCancelled) throw new ProtocolError("NotFound");
  };

  async function create(
    { requestId, mediation, options: wanted }: Payload<"webauthn/create">,
    document: WebDocument,
    request: Request,
  ): Promise<WebAuthnOutcome> {
    const { rp, user, pubKeyCredParams, authenticatorSelection: selection = {} } = wanted;
    const algorithms = pubKeyCredParams.map(({ alg }) => alg);
    const isPossible =
      mediation === "optional" &&
      selection.authenticatorAttachment !== "cross-platform" &&
      !wantsSecurityKey(wanted.hints) &&
      // Only a security key can prove to an employer which one it is.
      wanted.attestation !== "enterprise" &&
      (algorithms.length === 0 || algorithms.some((it) => ALGORITHMS.includes(it)));
    if (!isPossible) return NATIVE;
    const party = await identify(document.sender, rp.id);
    if (party === null) return NATIVE;
    const begun = await begin(document, requestId, request);
    if (begun === null) return NATIVE;

    const { site, origin } = party;
    const excluded = new Set(wanted.excludeCredentials?.map(({ id }) => id));
    const existing = (await items.passkeysFor(site)).filter((it) => excluded.has(it.credentialId));
    const account = { name: user.name, displayName: user.displayName };
    const question = { ...about(party), account };
    if (existing.length > 0) {
      const shown = existing.map(
        ({ name, username }, at): Choice => ({
          ...{ optionId: `x${at}`, kind: "passkey", name, username, needsVerification: false },
          run: () => Promise.reject(new ProtocolError("NotFound")),
        }),
      );
      return ask(
        ...([document, requestId, request, { ...question, passkey: "exists" }, shown] as const),
        begun.hasUnlocked,
      );
    }

    const store =
      (home: Parameters<Mutations["createPasskey"]>[0]) =>
      async (isVerified: boolean): Promise<WebAuthnOutcome> => {
        stopIfCancelled(request);
        const response = await mutations.createPasskey(home, {
          ...{ ...clientData(party, wanted.challenge), rp_id: site, rp_name: rp.name, algorithms },
          ...{ user_handle: user.id, user_name: user.name, user_display_name: user.displayName },
          // Always discoverable, which a site has to accept even if it would rather not have it.
          ...{ user_verified: isVerified, discoverable: true },
        });
        const it = JSON.parse(response) as Created;
        return outcomeWith(
          it.credential_id,
          {
            ...{ clientDataJSON: it.client_data_json, authenticatorData: it.authenticator_data },
            ...{ attestationObject: it.attestation_object, transports: ["internal", "hybrid"] },
            ...{ publicKey: it.public_key, publicKeyAlgorithm: it.public_key_algorithm },
          },
          wanted.extensions?.credProps === true ? { credProps: { rk: true } } : {},
        );
      };
    const isRequired = selection.userVerification === "required";
    const logins = (await items.suggest(origin))
      .filter(({ itemType }) => itemType === "login")
      .slice(0, MAX_LOGINS);
    const choices = await Promise.all(
      logins.map(async ({ itemId, name, subtitle: username }): Promise<Choice> => {
        const needsVerification = isRequired || (await items.isProtected(itemId));
        const option = { optionId: itemId, kind: "login", name, username } as const;
        return { ...option, needsVerification, run: store({ itemId }) };
      }),
    );
    const time = options.now();
    const newItem = JSON.stringify({
      ...{ schema_version: 1, item_version: 1, created_at: time, updated_at: time, name: site },
      data: { login: { username: user.name, uris: [{ uri: origin }] } },
    });
    const newLogin: Choice = {
      ...{ optionId: NEW_LOGIN, kind: "new-login", name: site, username: user.name },
      ...{ needsVerification: isRequired, run: store({ newItem }) },
    };
    const isSame = ({ username }: Choice) => username.toLowerCase() === user.name.toLowerCase();
    const suggested = choices.find(isSame)?.optionId ?? NEW_LOGIN;
    return ask(
      ...([document, requestId, request, { ...question, passkey: "create", suggested }] as const),
      ...([[...choices, newLogin], begun.hasUnlocked] as const),
    );
  }

  async function get(
    { requestId, mediation, options: wanted }: Payload<"webauthn/get">,
    document: WebDocument,
    request: Request,
  ): Promise<WebAuthnOutcome> {
    if (mediation === "silent" || mediation === "conditional") return NATIVE;
    if (wantsSecurityKey(wanted.hints)) return NATIVE;
    const party = await identify(document.sender, wanted.rpId);
    if (party === null) return NATIVE;
    const begun = await begin(document, requestId, request);
    if (begun === null) return NATIVE;

    const allowed = (wanted.allowCredentials ?? []).map(({ id }) => id);
    const found = (await items.passkeysFor(party.site)).filter(
      ({ credentialId, isDiscoverable }) =>
        allowed.length === 0 ? isDiscoverable : allowed.includes(credentialId),
    );
    if (found.length === 0) return NATIVE;
    const choices = await Promise.all(
      found.map(
        async ({ itemId, name, username, credentialId }, at): Promise<Choice> => ({
          ...{ optionId: `k${at}`, kind: "passkey", name, username },
          needsVerification:
            wanted.userVerification === "required" || (await items.isProtected(itemId)),
          async run(isVerified) {
            stopIfCancelled(request);
            const response = await items.sign(itemId, credentialId, {
              ...{ ...clientData(party, wanted.challenge), rp_id: party.site },
              ...{ allow_credentials: allowed, user_verified: isVerified },
            });
            const it = JSON.parse(response) as Signed;
            return outcomeWith(
              it.credential_id,
              {
                ...{
                  clientDataJSON: it.client_data_json,
                  authenticatorData: it.authenticator_data,
                },
                ...{ signature: it.signature },
                ...(it.user_handle === null ? {} : { userHandle: it.user_handle }),
              },
              {},
            );
          },
        }),
      ),
    );
    const question = { ...about(party), passkey: "get" } as const;
    return ask(document, requestId, request, question, choices, begun.hasUnlocked);
  }

  const handlers = {
    "webauthn/create": (payload, document) =>
      track(document, payload.requestId, (request) => create(payload, document, request)),
    "webauthn/get": (payload, document) =>
      track(document, payload.requestId, (request) => get(payload, document, request)),
    "webauthn/cancel": ({ requestId }, { port }) => {
      cancel(port, requestId);
      return null;
    },
    "passkey/choose": async ({ id, optionId }) => {
      const prompt = find(id);
      const choice = prompt.choices.find((it) => it.optionId === optionId);
      if (choice === undefined) throw new ProtocolError("NotFound");
      if (choice.needsVerification && !prompt.isVerified) {
        throw new ProtocolError("ConfirmationNeeded");
      }
      if (prompt.running !== null) return null;
      prompt.running = choice.run(prompt.isVerified).then((outcome) => {
        prompt.outcome = outcome;
      });
      try {
        // If this fails, the window stays open and says so, and the site hears nothing.
        await prompt.running;
      } finally {
        prompt.running = null;
      }
      prompt.answer(true);
      return null;
    },
    "passkey/verify": async ({ id, password }) => {
      const prompt = find(id);
      const proof = await options.prove(password);
      if (proof.isConfirmed) prompt.isVerified = true;
      return proof;
    },
    "passkey/native": ({ id }) => finish(find(id), NATIVE),
    "passkey/acknowledge": ({ id }) => finish(find(id), denied("InvalidStateError")),
  } satisfies Handlers;

  return { handlers };
}
export type Passkeys = ReturnType<typeof createPasskeys>;
