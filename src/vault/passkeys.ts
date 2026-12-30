import { ProtocolError } from "@/src/protocol/errors.ts";
import type {
  ItemSummary,
  MenuOption,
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
import type { Items, SavedPasskey } from "./items.ts";
import type { Mutations } from "./mutations.ts";
import { siteName } from "./site-name.ts";

// Passkeys for websites. The page says what it wants, the browser says who the page is, and the
// user decides in a window of the extension. Whatever does not fit goes to the browser's own
// implementation, so that a site never fails because of us.

const NATIVE: WebAuthnOutcome = { outcome: "native" };
const denied = (error: "NotAllowedError" | "InvalidStateError"): WebAuthnOutcome => ({
  ...{ outcome: "denied", error },
});
/** COSE numbers of ES256 and EdDSA, which `oriel-domain` can create. */
const ALGORITHMS = [-7, -8];
/** Logins to choose from for a new passkey. */
const MAX_LOGINS = 50;
const NEW_LOGIN = "new";

export interface WebDocument {
  readonly sender: ContentSender;
  readonly port: ClientPort;
}
/** Who asks, as the browser reports it and `oriel-domain` accepts it. */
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

/** A sign-in that waits until the user chooses a passkey next to a field. */
interface Waiting {
  readonly document: WebDocument;
  readonly party: Party;
  readonly wanted: Payload<"webauthn/get">["options"];
  readonly request: Request;
  /** What the menu has offered, by the name of the option. */
  readonly offered: Map<string, SavedPasskey>;
  readonly settle: (outcome: WebAuthnOutcome) => void;
}
/** A passkey that was added without a question. */
export interface Upgrade {
  readonly tabId: number;
  /** Of the item. */
  readonly name: string;
  readonly username: string;
  readonly undo: () => Promise<void>;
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
  readonly items: Pick<
    Items,
    "passkeysFor" | "isProtected" | "sign" | "suggest" | "removePasskey" | "tagsForNew"
  >;
  readonly mutations: Pick<Mutations, "createPasskey">;
  readonly confirmations: Pick<Confirmations, "ask" | "isBusy">;
  readonly isLocked: () => Promise<boolean>;
  readonly isSignedOut: () => Promise<boolean>;
  /** Lets the user unlock in the extension's own window. */
  readonly unlock: () => Promise<boolean>;
  /** Compares a password with that of the open vault. */
  readonly prove: (password: string) => Promise<Proof>;
  readonly now: () => number;
  readonly registrableDomain: (host: string) => string | null;
  /** What the menu of a document can offer has changed. */
  readonly onOffers: (sender: ContentSender, isMore: boolean) => void;
  /** The login whose password was just filled in this tab, if the user allows upgrades. */
  readonly upgradable: (sender: ContentSender) => Promise<string | null>;
  readonly onUpgraded: (upgrade: Upgrade) => void;
}

export function createPasskeys(options: PasskeysOptions) {
  const { loadCore, items, mutations, confirmations, isLocked, isSignedOut } = options;
  const requests = new Map<ClientPort, Map<string, Request>>();
  const prompts = new Map<string, Prompt>();
  const waiting = new Map<ClientPort, Waiting>();
  /** The request that has the attention of the user. A page cannot replace it by another one. */
  let current: Request | null = null;
  /**
   * Tabs whose last question the user has refused. Pages there have to wait for a click or a key
   * before they may ask again, or they could open one window after the other.
   */
  const refused = new Set<number>();
  let messages = 0;
  let offers = 0;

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
   * it, which also verifies them, or to what the page hears instead.
   */
  async function begin(
    document: WebDocument,
    { requestId, hasGesture }: Pick<Payload<"webauthn/get">, "requestId" | "hasGesture">,
    request: Request,
  ): Promise<{ readonly hasUnlocked: boolean } | WebAuthnOutcome> {
    if (await isSignedOut()) return NATIVE;
    const { tabId } = document.sender;
    if (hasGesture) refused.delete(tabId);
    else if (refused.has(tabId)) return denied("NotAllowedError");
    const wasLocked = await isLocked();
    if (request.isCancelled || current !== null || confirmations.isBusy()) return NATIVE;
    current = request;
    if (!wasLocked) return { hasUnlocked: false };
    announce(document, requestId);
    const isUnlocked = await options.unlock();
    if (request.isCancelled) return NATIVE;
    if (isUnlocked) return { hasUnlocked: true };
    refused.add(tabId);
    return NATIVE;
  }

  async function ask(
    document: WebDocument,
    /** `null` if the page script waits without a limit. */
    requestId: string | null,
    request: Request,
    question: Omit<PasskeyQuestion, "options" | "isVerified">,
    choices: readonly Choice[],
    hasUnlocked: boolean,
  ): Promise<WebAuthnOutcome> {
    // The page has given up, and the browser has taken over.
    if (request.isCancelled) return NATIVE;
    if (requestId !== null) announce(document, requestId);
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
    const { outcome } = prompt;
    // Neither a request that the page withdraws nor a passkey that exists already is a refusal.
    const isRefusal = outcome.outcome === "denied" && outcome.error === "NotAllowedError";
    if (isRefusal && !request.isCancelled) refused.add(document.sender.tabId);
    return outcome;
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
  const canCreate = (wanted: Payload<"webauthn/create">["options"]): boolean => {
    const algorithms = wanted.pubKeyCredParams.map(({ alg }) => alg);
    return (
      wanted.authenticatorSelection?.authenticatorAttachment !== "cross-platform" &&
      !wantsSecurityKey(wanted.hints) &&
      // Only a security key can prove to an employer which one it is.
      wanted.attestation !== "enterprise" &&
      (algorithms.length === 0 || algorithms.some((it) => ALGORITHMS.includes(it)))
    );
  };
  const isSameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const stopIfCancelled = (request: Request) => {
    if (request.isCancelled) throw new ProtocolError("NotFound");
  };

  /** Resolves only after the passkey is stored. */
  async function storeIn(
    home: Parameters<Mutations["createPasskey"]>[0],
    party: Party,
    { challenge, rp, user, pubKeyCredParams, extensions }: Payload<"webauthn/create">["options"],
    isVerified: boolean,
  ): Promise<WebAuthnOutcome> {
    const response = await mutations.createPasskey(home, {
      ...{ ...clientData(party, challenge), rp_id: party.site, rp_name: rp.name },
      ...{ user_handle: user.id, user_name: user.name, user_display_name: user.displayName },
      algorithms: pubKeyCredParams.map(({ alg }) => alg),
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
      extensions?.credProps === true ? { credProps: { rk: true } } : {},
    );
  }

  /**
   * The site offers a passkey right after a sign-in with a password. It gets one without a
   * question, but only if the user has turned that on, and only for the login that was filled.
   */
  async function upgrade(
    { sender }: WebDocument,
    party: Party,
    wanted: Payload<"webauthn/create">["options"],
    request: Request,
  ): Promise<WebAuthnOutcome> {
    const { user, excludeCredentials = [], authenticatorSelection } = wanted;
    if (sender.frameId !== 0 || (await isLocked())) return NATIVE;
    // Nobody is there to verify.
    if (authenticatorSelection?.userVerification === "required") return NATIVE;
    const itemId = await options.upgradable(sender);
    if (itemId === null) return NATIVE;
    const login = (await items.suggest(party.origin)).find((it) => it.itemId === itemId);
    if (login?.itemType !== "login" || !isSameName(login.subtitle, user.name)) return NATIVE;
    if (await items.isProtected(itemId)) return NATIVE;
    const existing = await items.passkeysFor(party.site);
    const hasOne = existing.some(
      ({ credentialId, username }) =>
        excludeCredentials.some(({ id }) => id === credentialId) || isSameName(username, user.name),
    );
    if (hasOne || request.isCancelled) return NATIVE;
    const outcome = await storeIn({ itemId }, party, wanted, false);
    const credentialId = outcome.outcome === "credential" ? String(outcome.credential["id"]) : "";
    options.onUpgraded({
      ...{ tabId: sender.tabId, name: login.name, username: login.subtitle },
      undo: () => items.removePasskey(itemId, credentialId),
    });
    return outcome;
  }

  async function create(
    { requestId, hasGesture, mediation, options: wanted }: Payload<"webauthn/create">,
    document: WebDocument,
    request: Request,
  ): Promise<WebAuthnOutcome> {
    if (!canCreate(wanted)) return NATIVE;
    const { rp, user } = wanted;
    const party = await identify(document.sender, rp.id);
    if (party === null) return NATIVE;
    if (mediation === "conditional") return upgrade(document, party, wanted, request);
    const begun = await begin(document, { requestId, hasGesture }, request);
    if ("outcome" in begun) return begun;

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
      (isVerified: boolean): Promise<WebAuthnOutcome> => {
        stopIfCancelled(request);
        return storeIn(home, party, wanted, isVerified);
      };
    const isRequired = wanted.authenticatorSelection?.userVerification === "required";
    // The login of this account is never left out, or the user would get a second one.
    const isLeftOut = ({ hidden, subtitle }: ItemSummary) =>
      hidden === true && !isSameName(subtitle, user.name);
    const logins = (await items.suggest(origin))
      .filter(({ itemType }) => itemType === "login")
      .sort((a, b) => Number(isLeftOut(a)) - Number(isLeftOut(b)))
      .slice(0, MAX_LOGINS);
    const choices = await Promise.all(
      logins.map(async (login): Promise<Choice> => {
        const { itemId, name, subtitle: username } = login;
        const needsVerification = isRequired || (await items.isProtected(itemId));
        const option = { optionId: itemId, kind: "login", name, username } as const;
        const mark = isLeftOut(login) ? { hidden: true as const } : {};
        return { ...option, ...mark, needsVerification, run: store({ itemId }) };
      }),
    );
    const time = options.now();
    const newName = siteName(site, options.registrableDomain);
    const tags = await items.tagsForNew();
    const newItem = JSON.stringify({
      ...{ schema_version: 1, item_version: 1, created_at: time, updated_at: time, name: newName },
      ...(tags.length === 0 ? {} : { tags }),
      data: { login: { username: user.name, uris: [{ uri: origin }] } },
    });
    const newLogin: Choice = {
      ...{ optionId: NEW_LOGIN, kind: "new-login", name: newName, username: user.name },
      ...{ needsVerification: isRequired, run: store({ newItem }) },
    };
    const suggested =
      choices.find(({ username }) => isSameName(username, user.name))?.optionId ?? NEW_LOGIN;
    return ask(
      ...([document, requestId, request, { ...question, passkey: "create", suggested }] as const),
      ...([[...choices, newLogin], begun.hasUnlocked] as const),
    );
  }

  async function get(
    { requestId, hasGesture, mediation, options: wanted }: Payload<"webauthn/get">,
    document: WebDocument,
    request: Request,
  ): Promise<WebAuthnOutcome> {
    if (mediation === "silent" || wantsSecurityKey(wanted.hints)) return NATIVE;
    const party = await identify(document.sender, wanted.rpId);
    if (party === null || request.isCancelled) return NATIVE;
    if (mediation === "conditional") return wait({ document, party, wanted, request });
    const begun = await begin(document, { requestId, hasGesture }, request);
    if ("outcome" in begun) return begun;

    const found = await fitting(party, wanted);
    if (found.length === 0) return NATIVE;
    const choices = await choicesFor(found, party, wanted, request);
    const question = { ...about(party), passkey: "get" } as const;
    return ask(document, requestId, request, question, choices, begun.hasUnlocked);
  }

  /** The passkeys that a site accepts for a sign-in. */
  const fitting = async (
    { site }: Party,
    { allowCredentials = [] }: Payload<"webauthn/get">["options"],
  ): Promise<SavedPasskey[]> =>
    (await items.passkeysFor(site)).filter(({ credentialId, isDiscoverable }) =>
      allowCredentials.length === 0
        ? isDiscoverable
        : allowCredentials.some(({ id }) => id === credentialId),
    );
  const choicesFor = (
    found: readonly SavedPasskey[],
    party: Party,
    { challenge, allowCredentials = [], userVerification }: Payload<"webauthn/get">["options"],
    request: Request,
  ): Promise<Choice[]> =>
    Promise.all(
      found.map(
        async ({ itemId, name, username, credentialId, hidden }, at): Promise<Choice> => ({
          ...{ optionId: `k${at}`, kind: "passkey", name, username },
          ...(hidden === true ? { hidden } : {}),
          needsVerification: userVerification === "required" || (await items.isProtected(itemId)),
          async run(isVerified) {
            stopIfCancelled(request);
            const response = await items.sign(itemId, credentialId, {
              ...{ ...clientData(party, challenge), rp_id: party.site, user_verified: isVerified },
              allow_credentials: allowCredentials.map(({ id }) => id),
            });
            const it = JSON.parse(response) as Signed;
            const { authenticator_data: authenticatorData, signature } = it;
            const userHandle = it.user_handle === null ? {} : { userHandle: it.user_handle };
            const parts = { clientDataJSON: it.client_data_json, authenticatorData, signature };
            return outcomeWith(it.credential_id, { ...parts, ...userHandle }, {});
          },
        }),
      ),
    );

  /** Keeps a sign-in open for the inline menu. The browser offers its own passkeys meanwhile. */
  async function wait(
    it: Pick<Waiting, "document" | "party" | "wanted" | "request">,
  ): Promise<WebAuthnOutcome> {
    const { sender, port } = it.document;
    const outcome = await new Promise<WebAuthnOutcome>((settle) => {
      it.request.close = () => settle(NATIVE);
      waiting.get(port)?.settle(NATIVE);
      waiting.set(port, { ...it, settle, offered: new Map() });
      options.onOffers(sender, true);
    });
    if (waiting.get(port)?.request === it.request) waiting.delete(port);
    // The page may have withdrawn it while its passkeys are on the screen.
    options.onOffers(sender, false);
    return outcome;
  }
  /** The scripts of a document have a port each, so the browser's names for it are compared. */
  const waitingIn = (sender: ContentSender): Waiting | undefined =>
    [...waiting.values()].find(({ document: { sender: it } }) =>
      (["tabId", "frameId", "documentId", "origin"] as const).every(
        (key) => it[key] === sender[key],
      ),
    );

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

  return {
    handlers,

    /** What the inline menu of a document can offer. Empty unless its page asked for that. */
    async offersFor(sender: ContentSender): Promise<MenuOption[]> {
      const it = waitingIn(sender);
      if (it === undefined) return [];
      return (await fitting(it.party, it.wanted)).map((passkey) => {
        const optionId = `passkey-${++offers}`;
        it.offered.set(optionId, passkey);
        const { name: title, username: subtitle, hidden } = passkey;
        const mark = hidden === true ? { hidden } : {};
        return { optionId, kind: "passkey", title, subtitle, ...mark };
      });
    },
    /**
     * The user chose one of them. Asks in the window if they have to verify, or if the menu could
     * not prove that they saw it. Whatever they decide there, the page only hears of a success.
     */
    async choose(sender: ContentSender, optionId: string, isProven: boolean): Promise<void> {
      const it = waitingIn(sender);
      const passkey = it?.offered.get(optionId);
      if (it === undefined || passkey === undefined) return;
      const { document, party, wanted, request } = it;
      const { hidden: _, ...chosen } = passkey;
      const choices = await choicesFor([chosen], party, wanted, request);
      let outcome = NATIVE;
      if (isProven && choices[0]?.needsVerification === false) {
        outcome = await choices[0].run(false);
      } else if (current === null && !confirmations.isBusy() && !request.isCancelled) {
        current = request;
        const question = { ...about(party), passkey: "get" } as const;
        const close = request.close;
        outcome = await ask(document, null, request, question, choices, false);
        if (current === request) current = null;
        request.close = close;
        if (request.isCancelled) close();
      }
      if (outcome.outcome === "credential") it.settle(outcome);
    },
  };
}
export type Passkeys = ReturnType<typeof createPasskeys>;
