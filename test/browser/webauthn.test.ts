import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProtocolError } from "../../src/protocol/errors.ts";
import type { PasskeyQuestion, Payload, WebAuthnOutcome } from "../../src/protocol/messages.ts";
import type { ClientPort } from "../../src/protocol/router.ts";
import type { ContentSender } from "../../src/protocol/sender.ts";
import { createCache } from "../../src/vault/cache.ts";
import { createConfirmations } from "../../src/vault/confirm.ts";
import { type Core, loadCore } from "../../src/vault/core.ts";
import { createItems } from "../../src/vault/items.ts";
import { createMutations } from "../../src/vault/mutations.ts";
import { NetError } from "../../src/vault/net.ts";
import { createPasskeys, type Upgrade } from "../../src/vault/passkeys.ts";
import type { CredentialJson } from "../../src/webauthn/channel.ts";
import { sessionBlob } from "../vitest/support/session-blob.ts";
import {
  fromBase64url,
  toBase64url,
  verifyCreation,
  verifySignIn,
} from "./support/relying-party.ts";

// The background's part of passkeys with a real vault. `relying-party.ts` checks the answers like a
// website does, and shares no code with what it checks.

const DATABASE = "oriel-webauthn-test";
const USER = "jane";
const RIGHT = "correct horse";
const ORIGIN = "https://login.shop.example";
const CHALLENGE = toBase64url(new TextEncoder().encode("a challenge of the site"));

let core: Core;
let handle: number;
let isLocked = false;
beforeEach(async () => {
  core = await loadCore();
  handle = core.unlock_with_session_blob(USER, sessionBlob(USER, new Uint8Array(32).fill(7)), 1n);
  isLocked = false;
});
afterEach(() => {
  core.lock(handle);
  indexedDB.deleteDatabase(DATABASE);
});

type Create = Payload<"webauthn/create">["options"];
type Get = Payload<"webauthn/get">["options"];
const creation: Create = {
  ...{ challenge: CHALLENGE, rp: { id: "shop.example", name: "The Shop" } },
  user: { id: toBase64url(new Uint8Array([1, 2, 3])), name: "jane", displayName: "Jane" },
  pubKeyCredParams: [{ type: "public-key", alg: -7 }],
};

function open() {
  const session = {
    async run<T>(use: (core: Core, handle: number, userId: string) => T | Promise<T>): Promise<T> {
      if (isLocked) throw new ProtocolError("VaultLocked");
      return use(core, handle, USER);
    },
    isLocked: async () => isLocked,
  };
  const state = {
    ...{ isSignedOut: false, unlocks: true, unlockWindows: 0 },
    /** The login that was just filled. */
    filled: null as string | null,
    /** Of this browser. */
    tags: [] as string[],
  };
  const upgrades: Upgrade[] = [];
  const onOffers = vi.fn();
  const cache = createCache(DATABASE, () => items.changed());
  const request = async () => {
    throw new NetError(0);
  };
  const mutations = createMutations({ ...{ session, cache, request }, now: () => Date.now() });
  const items = createItems({
    ...{ session, cache, mutations, now: () => Date.now() },
    ...{ unlock: async () => false, isConfirmed: () => false },
    chosenTags: async () => state.tags,
  });
  const windows: string[] = [];
  const confirmations = createConfirmations({
    openWindow: async (id) => windows.push(id),
    closeWindow: async () => {},
    prove: async () => ({ isConfirmed: false, retryAt: null }),
  });
  const passkeys = createPasskeys({
    ...{ loadCore, items, mutations, confirmations, isLocked: session.isLocked },
    isSignedOut: async () => state.isSignedOut,
    async unlock() {
      state.unlockWindows++;
      if (state.unlocks) isLocked = false;
      return state.unlocks;
    },
    prove: async (password) => ({ isConfirmed: password === RIGHT, retryAt: null }),
    now: () => Date.now(),
    registrableDomain: (host) => host,
    ...{ onOffers, onUpgraded: (it) => void upgrades.push(it) },
    upgradable: async () => state.filled,
  });
  const { handlers } = passkeys;

  /** A document, with what it is told. */
  function connect(sender: Partial<ContentSender> = {}, hasGesture = false) {
    const events: { type: string }[] = [];
    const gone: (() => void)[] = [];
    const port: ClientPort = {
      postMessage: (message) => void events.push(message as { type: string }),
      disconnect: () => {},
      onMessage: { addListener: () => {} },
      onDisconnect: { addListener: (run) => void gone.push(run) },
    };
    const document = {
      port,
      sender: {
        ...{ class: "content", tabId: 1, frameId: 0, documentId: undefined, origin: ORIGIN },
        ...{ originReported: true, topOrigin: ORIGIN, ...sender },
      } as ContentSender,
    };
    return {
      events,
      offers: () => passkeys.offersFor(document.sender),
      choose: (optionId: string, isProven = true) =>
        passkeys.choose(document.sender, optionId, isProven),
      leave: () => gone.forEach((run) => void run()),
      cancel: (requestId = "w1") => handlers["webauthn/cancel"]({ requestId }, document),
      create: (more: Partial<Create> = {}, mediation: "optional" | "conditional" = "optional") =>
        handlers["webauthn/create"](
          { requestId: "w1", hasGesture, mediation, options: { ...creation, ...more } },
          document,
        ),
      get: (
        more: Partial<Get> = {},
        requestId = "w1",
        mediation: "optional" | "silent" | "conditional" = "optional",
      ) =>
        handlers["webauthn/get"](
          {
            requestId,
            hasGesture,
            mediation,
            options: { challenge: CHALLENGE, rpId: "shop.example", ...more },
          },
          document,
        ),
    };
  }
  /** The window that opens next. */
  async function prompt(at = 1) {
    await vi.waitFor(() => expect(windows.length).toBeGreaterThanOrEqual(at), PATIENCE);
    const id = windows[at - 1] as string;
    const claim = () => confirmations.handlers["confirm/claim"]({ id }) as PasskeyQuestion;
    return {
      ...{ claim, question: claim() },
      choose: (optionId: string) => handlers["passkey/choose"]({ id, optionId }),
      verify: (password: string) => handlers["passkey/verify"]({ id, password }),
      useNative: () => handlers["passkey/native"]({ id }),
      acknowledge: () => handlers["passkey/acknowledge"]({ id }),
      close: () => confirmations.windowClosed(at),
      allow: () => confirmations.handlers["confirm/answer"]({ id, allow: true }),
    };
  }
  async function save(username: string, more: object = {}): Promise<string> {
    const item = {
      ...{
        schema_version: 1,
        item_version: 1,
        created_at: 1,
        updated_at: 1,
        name: "Shop",
        ...more,
      },
      data: { login: { username, password: "secret", uris: [{ uri: "https://shop.example" }] } },
    };
    return (await mutations.save({ item: JSON.stringify(item) })).itemId;
  }
  /** Lets the user create a passkey and checks it like the site. */
  async function register(optionId = "new", at = 1, more: Partial<Create> = {}) {
    const result = connect().create(more);
    await (await prompt(at)).choose(optionId);
    const credential = credentialOf(await result);
    return { credential, ...(await verifyCreation(credential, expected)) };
  }
  const expected = { challenge: CHALLENGE, origin: ORIGIN, rpId: "shop.example" };
  return {
    ...{ state, cache, items, mutations, confirmations, windows, connect, prompt, save, register },
    ...{ expected, upgrades, onOffers },
  };
}
function credentialOf(outcome: WebAuthnOutcome): CredentialJson {
  if (outcome.outcome !== "credential") throw new Error(`Got ${JSON.stringify(outcome)}`);
  return outcome.credential as unknown as CredentialJson;
}
/** Other tests run at the same time, and creating keys can take over a second then. */
const PATIENCE = { timeout: 5_000 };
const NATIVE = { outcome: "native" };
const DENIED = { outcome: "denied", error: "NotAllowedError" };

describe("webauthn: creating", () => {
  it("gives the site a passkey that it can verify, and later sign in with", async () => {
    const { connect, prompt, register, expected } = open();
    const { credential, publicKey, flags } = await register();
    expect(flags).toEqual({ up: true, uv: false, be: true, bs: true });
    expect(credential.response.transports).toEqual(["internal", "hybrid"]);
    expect(credential.clientExtensionResults).toEqual({});

    const page = connect();
    const result = page.get();
    const window = await prompt(2);
    expect(window.question).toMatchObject({
      ...{ passkey: "get", site: "shop.example", origin: ORIGIN },
      options: [{ kind: "passkey", username: "jane", needsVerification: false }],
    });
    expect(window.question.topOrigin).toBeUndefined();
    await window.choose(window.question.options[0]?.optionId ?? "");
    const signed = credentialOf(await result);
    expect(signed.id).toBe(credential.id);
    expect(signed.response.userHandle).toBe(creation.user.id);
    expect(await verifySignIn(signed, { ...expected, publicKey })).toMatchObject({ uv: false });
    expect(page.events.map(({ type }) => type)).toEqual(["webauthn/prompt"]);
  });

  it("supports EdDSA and tells the site that the passkey is discoverable", async () => {
    const { register } = open();
    const { credential, algorithm } = await register("new", 1, {
      pubKeyCredParams: [{ type: "public-key", alg: -8 }],
      extensions: { credProps: true },
    });
    expect(algorithm).toBe(-8);
    expect(credential.clientExtensionResults).toEqual({ credProps: { rk: true } });
  });

  it("stores the passkey in the login of the same account, and keeps the rest of it", async () => {
    const { connect, prompt, save, items } = open();
    await save("somebody");
    const id = await save("Jane");
    const result = connect().create();
    const window = await prompt();
    expect(window.question).toMatchObject({
      ...{ passkey: "create", suggested: id, account: { name: "jane", displayName: "Jane" } },
    });
    expect(window.question.options.map(({ kind }) => kind)).toEqual([
      "login",
      "login",
      "new-login",
    ]);
    await window.choose(id);
    const { id: credentialId } = credentialOf(await result);
    expect(await items.passkeysFor("shop.example")).toMatchObject([{ itemId: id, credentialId }]);
    expect(await items.reveal(id, "/data/login/password")).toEqual({ value: "secret" });
  });

  it("has stored the passkey before the site hears of it", async () => {
    const { connect, prompt, cache } = open();
    const commit = vi.spyOn(cache, "commit");
    const result = connect().create();
    await (await prompt()).choose("new");
    await result;
    expect(commit).toHaveBeenCalledOnce();
    expect(await cache.queue()).toHaveLength(1);
  });

  it("tells the user, and not the site, that nothing could be saved", async () => {
    const { connect, prompt, cache } = open();
    const result = connect().create();
    const window = await prompt();
    vi.spyOn(cache, "commit").mockRejectedValueOnce(new Error("The disk is full"));
    await expect(window.choose("new")).rejects.toThrow();
    expect(await cache.queue()).toEqual([]);
    // Still open, so the user can try again.
    window.claim();
    window.close();
    expect(await result).toEqual(DENIED);
  });

  it("gives the site its passkey although the window is closed while it is stored", async () => {
    const { connect, prompt, cache } = open();
    const result = connect().create();
    const window = await prompt();
    const chosen = window.choose("new");
    window.close();
    await chosen;
    credentialOf(await result);
    expect(await cache.queue()).toHaveLength(1);
  });

  it("creates no second passkey for an account that the site excludes", async () => {
    const { connect, prompt, register, cache } = open();
    const { credential } = await register();
    const excludeCredentials = [{ type: "public-key" as const, id: credential.id }];
    const first = connect().create({ excludeCredentials });
    const window = await prompt(2);
    const [option] = window.question.options;
    expect(window.question).toMatchObject({ passkey: "exists", options: [{ username: "jane" }] });
    await expect(window.choose(option?.optionId ?? "")).rejects.toThrow();
    window.acknowledge();
    expect(await first).toEqual({ outcome: "denied", error: "InvalidStateError" });

    // The site learns nothing about it from a window that was only closed.
    const second = connect().create({ excludeCredentials });
    (await prompt(3)).close();
    expect(await second).toEqual(DENIED);
    const third = connect({}, true).create({ excludeCredentials });
    (await prompt(4)).useNative();
    expect(await third).toEqual(NATIVE);
    expect(await cache.queue()).toHaveLength(1);
  });

  it.each<[string, Partial<Create>]>([
    ["a security key", { authenticatorSelection: { authenticatorAttachment: "cross-platform" } }],
    ["a security key by hint", { hints: ["security-key", "client-device"] }],
    [
      "an algorithm that is not supported",
      { pubKeyCredParams: [{ type: "public-key", alg: -257 }] },
    ],
    ["proof of the device", { attestation: "enterprise" }],
  ])("leaves requests for %s to the browser", async (_, more) => {
    const { connect, windows } = open();
    expect(await connect().create(more)).toEqual(NATIVE);
    expect(windows).toEqual([]);
  });
});

describe("webauthn: tags of this browser", () => {
  const marks = (question: PasskeyQuestion) =>
    question.options.map(({ username, hidden }) => [username, hidden ?? false]);

  it("leave out other logins as the place of a passkey, but not that of the account", async () => {
    const { state, connect, prompt, save, items } = open();
    const other = await save("somebody");
    const own = await save("Jane");
    const office = await save("office", { tags: ["Work"] });
    state.tags.push("Work");
    const result = connect().create();
    const window = await prompt();
    expect(window.question.suggested).toBe(own);
    const [first, second, ...others] = marks(window.question);
    expect([first, second].map(String).sort()).toEqual(["Jane,false", "office,false"]);
    expect(others).toEqual([
      ["somebody", true],
      ["jane", false],
    ]);
    await window.choose("new");
    await result;
    const { items: all } = await items.sorting();
    const added = all.filter(({ itemId }) => ![other, own, office].includes(itemId));
    expect(added.map(({ tags }) => tags)).toEqual([["Work"]]);
  });

  it("leave out other passkeys until the user asks for them", async () => {
    const { state, connect, prompt, register, save } = open();
    await register();
    await save("office", { tags: ["Work"] });
    state.tags.push("Work");
    const result = connect().get();
    const window = await prompt(2);
    expect(marks(window.question)).toEqual([["jane", true]]);
    await window.choose(window.question.options[0]?.optionId ?? "");
    credentialOf(await result);

    const page = connect();
    const waiting = page.get({}, "w2", "conditional");
    await vi.waitFor(async () => expect(await page.offers()).toHaveLength(1), PATIENCE);
    const [offer] = await page.offers();
    expect(offer?.hidden).toBe(true);
    await page.choose(offer?.optionId ?? "");
    credentialOf(await waiting);
  });
});

describe("webauthn: who asks", () => {
  it.each([
    ["a public suffix", "https://example.co.uk", "co.uk"],
    ["a related origin", "https://example.de", "example.com"],
    ["a subdomain", "https://shop.example", "login.shop.example"],
    ["a similar name", "https://notshop.example", "shop.example"],
    ["an insecure page", "http://shop.example", "shop.example"],
    ["an address", "https://192.0.2.1", undefined],
  ])("leaves %s to the browser", async (_, origin, rpId) => {
    const { connect, windows } = open();
    const page = connect({ origin, topOrigin: origin });
    const { id: __, ...rp } = creation.rp;
    expect(await page.create({ rp: rpId === undefined ? rp : { ...rp, id: rpId } })).toEqual(
      NATIVE,
    );
    expect(await page.get(rpId === undefined ? {} : { rpId }, "w2")).toEqual(NATIVE);
    expect(windows).toEqual([]);
    expect(page.events).toEqual([]);
  });

  it.each<[string, Partial<ContentSender>]>([
    ["no origin", { origin: null }],
    ["an origin that the browser did not report", { frameId: 3, originReported: false }],
    ["an unknown page around it", { frameId: 3, topOrigin: null }],
    ["an insecure page around it", { frameId: 3, topOrigin: "http://news.example" }],
  ])("leaves a document with %s to the browser", async (_, sender) => {
    const { connect, windows } = open();
    expect(await connect(sender).create()).toEqual(NATIVE);
    expect(windows).toEqual([]);
  });

  it("tells user and site about the page around a frame", async () => {
    const { connect, prompt, expected } = open();
    const topOrigin = "https://news.example";
    const result = connect({ frameId: 3, topOrigin }).create();
    const window = await prompt();
    expect(window.question).toMatchObject({ origin: ORIGIN, topOrigin });
    await window.choose("new");
    await verifyCreation(credentialOf(await result), { ...expected, topOrigin });
  });
});

describe("webauthn: signing in", () => {
  it("asks nothing when the vault has no fitting passkey", async () => {
    const { connect, register, windows } = open();
    await register();
    const page = connect();
    const other = toBase64url(new Uint8Array(32).fill(1));
    expect(await page.get({ rpId: "login.shop.example" })).toEqual(NATIVE);
    const allowCredentials = [{ type: "public-key" as const, id: other }];
    expect(await page.get({ allowCredentials })).toEqual(NATIVE);
    expect(await page.get({ hints: ["security-key"] })).toEqual(NATIVE);
    expect(await page.get({}, "w1", "silent")).toEqual(NATIVE);
    expect(windows).toHaveLength(1);
    expect(page.events).toEqual([]);
  });

  it("offers only the passkeys that the site allows", async () => {
    const { connect, prompt, register } = open();
    const { credential } = await register();
    await register("new", 2);
    const result = connect().get({ allowCredentials: [{ type: "public-key", id: credential.id }] });
    const window = await prompt(3);
    expect(window.question.options).toHaveLength(1);
    await window.choose(window.question.options[0]?.optionId ?? "");
    expect(credentialOf(await result).id).toBe(credential.id);
  });

  it("signs a required verification only after the user has verified", async () => {
    const { connect, prompt, register, expected } = open();
    const { publicKey } = await register();
    const result = connect().get({ userVerification: "required" });
    const window = await prompt(2);
    const optionId = window.question.options[0]?.optionId ?? "";
    expect(window.question.options[0]?.needsVerification).toBe(true);
    await expect(window.choose(optionId)).rejects.toMatchObject({ code: "ConfirmationNeeded" });
    expect(await window.verify("wrong")).toMatchObject({ isConfirmed: false });
    await expect(window.choose(optionId)).rejects.toMatchObject({ code: "ConfirmationNeeded" });
    expect(await window.verify(RIGHT)).toMatchObject({ isConfirmed: true });
    expect(window.claim().isVerified).toBe(true);
    await window.choose(optionId);
    const flags = await verifySignIn(credentialOf(await result), { ...expected, publicKey });
    expect(flags.uv).toBe(true);

    // It counted for that request only.
    const next = connect().get();
    const later = await prompt(3);
    expect(later.question.isVerified).toBe(false);
    await later.choose(later.question.options[0]?.optionId ?? "");
    expect(await verifySignIn(credentialOf(await next), { ...expected, publicKey })).toMatchObject({
      ...{ up: true, uv: false },
    });
  });

  it("verifies for items that want it, although the site does not", async () => {
    const { connect, prompt, save } = open();
    const id = await save("jane", { reprompt: true });
    const created = connect().create();
    const first = await prompt();
    expect(first.question.options.map((it) => it.needsVerification)).toEqual([true, false]);
    await first.verify(RIGHT);
    await first.choose(id);
    await created;
    const signed = connect().get({ userVerification: "discouraged" });
    const second = await prompt(2);
    expect(second.question.options).toMatchObject([{ needsVerification: true }]);
    second.close();
    expect(await signed).toEqual(DENIED);
  });
});

describe("webauthn: the way back to the browser", () => {
  it("is taken when the user wants another device, and not when they say no", async () => {
    const { connect, prompt } = open();
    const first = connect().create();
    (await prompt()).useNative();
    expect(await first).toEqual(NATIVE);
    const second = connect().create();
    const window = await prompt(2);
    expect(() => window.allow()).toThrow("ConfirmationNeeded");
    window.close();
    expect(await second).toEqual(DENIED);
  });

  it("waits for a click before it asks again after a no", async () => {
    const { connect, prompt, windows, state } = open();
    const refuse = async (result: Promise<WebAuthnOutcome>, count: number) => {
      (await prompt(count)).close();
      expect(await result).toEqual(DENIED);
    };
    await refuse(connect().create(), 1);
    // Another frame or a new document of the tab is no way around it.
    expect(await connect().create()).toEqual(DENIED);
    expect(await connect({ documentId: "next" }).create()).toEqual(DENIED);
    expect(windows).toHaveLength(1);
    // Other tabs and a user who tries again are not affected.
    await refuse(connect({ tabId: 2 }).create(), 2);
    await refuse(connect({}, true).create(), 3);
    expect(await connect().create()).toEqual(DENIED);
    // A no to unlocking counts as well.
    isLocked = true;
    state.unlocks = false;
    expect(await connect({ tabId: 3 }).create()).toEqual(NATIVE);
    expect(await connect({ tabId: 3 }).create()).toEqual(DENIED);
    expect(state.unlockWindows).toBe(1);
  });

  it("does not take a withdrawn request for a no", async () => {
    const { connect, prompt, windows } = open();
    const page = connect();
    const first = page.create();
    await prompt();
    page.cancel();
    await first;
    const second = connect().create();
    (await prompt(2)).close();
    expect(await second).toEqual(DENIED);
    expect(windows).toHaveLength(2);
  });

  it("is taken when the vault stays locked or nobody is signed in", async () => {
    const { connect, state, windows } = open();
    isLocked = true;
    state.unlocks = false;
    const page = connect();
    expect(await page.get()).toEqual(NATIVE);
    // Unlocking takes the user longer than the page script waits.
    expect(page.events.map(({ type }) => type)).toEqual(["webauthn/prompt"]);
    state.isSignedOut = true;
    expect(await connect().get()).toEqual(NATIVE);
    expect(state.unlockWindows).toBe(1);
    expect(windows).toEqual([]);
  });

  it("is not needed after unlocking, which also verifies the user", async () => {
    const { connect, prompt, register, expected } = open();
    const { publicKey } = await register();
    isLocked = true;
    const result = connect().get({ userVerification: "required" });
    const window = await prompt(2);
    expect(window.question.isVerified).toBe(true);
    await window.choose(window.question.options[0]?.optionId ?? "");
    const flags = await verifySignIn(credentialOf(await result), { ...expected, publicKey });
    expect(flags.uv).toBe(true);
  });

  it("is taken by a second request, which cannot replace the question of the first", async () => {
    const { connect, prompt, windows } = open();
    const first = connect().create();
    const window = await prompt();
    expect(await connect({ tabId: 2 }).create()).toEqual(NATIVE);
    expect(windows).toHaveLength(1);
    await window.choose("new");
    credentialOf(await first);
  });

  it.each(["cancel", "leave"] as const)(
    "closes the question on %s and stores nothing",
    async (end) => {
      const { connect, prompt, cache, confirmations } = open();
      const page = connect();
      const result = page.create();
      const window = await prompt();
      page[end]();
      await result;
      expect(confirmations.isBusy()).toBe(false);
      await expect(window.choose("new")).rejects.toThrow("NotFound");
      expect(await cache.queue()).toEqual([]);
    },
  );
});

describe("webauthn: next to a field", () => {
  const waitForOffers = async (page: { offers(): Promise<readonly { optionId: string }[]> }) => {
    await vi.waitFor(async () => expect(await page.offers()).not.toEqual([]), PATIENCE);
    return (await page.offers())[0]?.optionId ?? "";
  };

  it("signs in with the chosen passkey, without a window", async () => {
    const { connect, register, windows, expected, onOffers } = open();
    const { credential, publicKey } = await register();
    const page = connect();
    const result = page.get({}, "w1", "conditional");
    const optionId = await waitForOffers(page);
    expect(onOffers).toHaveBeenLastCalledWith(expect.objectContaining({ tabId: 1 }), true);
    expect(await page.offers()).toMatchObject([{ kind: "passkey", subtitle: "jane" }]);
    // Other documents do not get them, although they are at the same site.
    expect(await connect({ frameId: 4 }).offers()).toEqual([]);
    expect(await connect({ tabId: 2 }).offers()).toEqual([]);
    await page.choose(optionId);
    const signed = credentialOf(await result);
    expect(signed.id).toBe(credential.id);
    expect(await verifySignIn(signed, { ...expected, publicKey })).toMatchObject({ uv: false });
    expect(onOffers).toHaveBeenLastCalledWith(expect.anything(), false);
    expect(await page.offers()).toEqual([]);
    expect(windows).toHaveLength(1);
    expect(page.events).toEqual([]);
  });

  it.each([
    ["the site requires verification", { userVerification: "required" as const }, true],
    ["the menu could not prove that it was seen", {}, false],
  ])("asks in the window when %s", async (_, more, isProven) => {
    const { connect, prompt, register } = open();
    await register();
    const page = connect();
    const result = page.get(more, "w1", "conditional");
    const optionId = await waitForOffers(page);
    const refused = page.choose(optionId, isProven);
    (await prompt(2)).close();
    await refused;
    // Still possible, because the page did not hear of it.
    void page.choose(optionId, isProven);
    const window = await prompt(3);
    expect(window.question).toMatchObject({ passkey: "get", site: "shop.example" });
    await window.verify(RIGHT);
    await window.choose(window.question.options[0]?.optionId ?? "");
    credentialOf(await result);
  });

  it("ends when the page withdraws the request, also while the window is open", async () => {
    const { connect, prompt, register, confirmations } = open();
    await register();
    const page = connect();
    const result = page.get({ userVerification: "required" }, "w1", "conditional");
    const optionId = await waitForOffers(page);
    void page.choose(optionId);
    await prompt(2);
    page.cancel();
    expect(await result).toEqual(NATIVE);
    expect(confirmations.isBusy()).toBe(false);
    expect(await page.offers()).toEqual([]);
    await page.choose(optionId);
    expect(confirmations.isBusy()).toBe(false);
  });

  it("offers nothing for a site that the browser has to judge", async () => {
    const { connect } = open();
    const page = connect();
    expect(await page.get({ rpId: "other.example" }, "w1", "conditional")).toEqual(NATIVE);
  });
});

describe("webauthn: after a sign-in with a password", () => {
  it("adds a passkey to the login that was filled, tells the user, and can undo it", async () => {
    const { connect, save, state, items, windows, upgrades, expected } = open();
    const id = await save("Jane");
    state.filled = id;
    const credential = credentialOf(await connect().create({}, "conditional"));
    const { flags } = await verifyCreation(credential, expected);
    expect(flags.uv).toBe(false);
    expect(windows).toEqual([]);
    expect(upgrades).toMatchObject([{ tabId: 1, name: "Shop", username: "Jane" }]);
    expect(await items.passkeysFor("shop.example")).toMatchObject([{ itemId: id }]);
    // The site asks again, which must not add another one.
    expect(await connect().create({}, "conditional")).toEqual(NATIVE);
    await upgrades[0]?.undo();
    expect(await items.passkeysFor("shop.example")).toEqual([]);
    expect(await items.reveal(id, "/data/login/password")).toEqual({ value: "secret" });
  });

  it("does nothing if anything does not fit", async () => {
    const { connect, save, state, cache } = open();
    const id = await save("jane");
    // Turned off, or nothing was filled.
    expect(await connect().create({}, "conditional")).toEqual(NATIVE);
    state.filled = id;
    const user = { ...creation.user, name: "somebody" };
    expect(await connect().create({ user }, "conditional")).toEqual(NATIVE);
    const authenticatorSelection = { userVerification: "required" } as const;
    expect(await connect().create({ authenticatorSelection }, "conditional")).toEqual(NATIVE);
    const frame = connect({ frameId: 3 });
    expect(await frame.create({}, "conditional")).toEqual(NATIVE);
    state.filled = await save("jane", { reprompt: true });
    expect(await connect().create({}, "conditional")).toEqual(NATIVE);
    state.filled = id;
    isLocked = true;
    expect(await connect().create({}, "conditional")).toEqual(NATIVE);
    expect(state.unlockWindows).toBe(0);
    expect(await cache.queue()).toHaveLength(2);
  });
});

it("webauthn: the test's own encoding works both ways", () => {
  expect([...fromBase64url(CHALLENGE)]).toEqual([
    ...new TextEncoder().encode("a challenge of the site"),
  ]);
});
