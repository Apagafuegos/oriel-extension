import { describe, expect, it, vi } from "vitest";
import { ProtocolError } from "../../src/protocol/errors.ts";
import { MESSAGES, type MessageType, type Reply } from "../../src/protocol/messages.ts";
import {
  type ClientPort,
  createRouter,
  type Handlers,
  type Rejection,
} from "../../src/protocol/router.ts";
import { type BrowserSender, identifySender, type SenderClass } from "../../src/protocol/sender.ts";
import { CANARY, createRandom, malform } from "./support/fuzz.ts";
import { FULL, MINIMAL } from "./support/samples.ts";

const ID = "abcdefghijklmnopabcdefghijklmnop";
const ORIGIN = `chrome-extension://${ID}`;
const extension = { id: ID, baseUrl: `${ORIGIN}/` };
const TYPES = Object.keys(MESSAGES) as MessageType[];

const site = { id: 7, url: "https://shop.example/checkout" };
const SENDERS: Record<SenderClass, BrowserSender> = {
  content: {
    ...{ id: ID, url: "https://shop.example/login", origin: "https://shop.example" },
    ...{ frameId: 0, documentId: "D1", tab: site },
  },
  menu: { id: ID, url: `${ORIGIN}/menu.html`, origin: ORIGIN, frameId: 4, tab: site },
  notice: { id: ID, url: `${ORIGIN}/notice.html`, origin: ORIGIN, frameId: 5, tab: site },
  popup: { id: ID, url: `${ORIGIN}/popup.html`, origin: ORIGIN },
  sidepanel: { id: ID, url: `${ORIGIN}/sidepanel.html`, origin: ORIGIN },
  options: { id: ID, url: `${ORIGIN}/options.html#sites`, origin: ORIGIN, frameId: 0, tab: site },
  confirm: { id: ID, url: `${ORIGIN}/confirm.html#c1`, origin: ORIGIN, frameId: 0, tab: site },
};
const CLASSES = Object.keys(SENDERS) as SenderClass[];
const USES_PORT: ReadonlySet<SenderClass> = new Set(["content", "menu", "notice"]);

/** Router with a recording handler for every message, driven like the browser would. */
function setup(overrides: Handlers = {}) {
  const calls: { type: MessageType; payload: unknown; sender: unknown }[] = [];
  const rejections: Rejection[] = [];
  const handlers = Object.fromEntries(
    TYPES.map((type) => [
      type,
      (payload: unknown, { sender }: { sender: unknown }) => {
        calls.push({ type, payload, sender });
        return null;
      },
    ]),
  );
  const router = createRouter({
    extension,
    handlers: { ...handlers, ...overrides } as Handlers,
    onRejected: (rejection) => rejections.push(rejection),
  });

  function connect(sender: BrowserSender) {
    let deliver: ((message: unknown) => void) | undefined;
    let answer: (reply: Reply<unknown>) => void = () => {};
    const port = {
      sender,
      postMessage: vi.fn((reply: unknown) => answer(reply as Reply<unknown>)),
      disconnect: vi.fn(),
      onMessage: { addListener: (listener: (message: unknown) => void) => (deliver = listener) },
      onDisconnect: { addListener: vi.fn() },
    } satisfies ClientPort;
    router.onConnect(port);
    const send = (message: unknown) =>
      new Promise<Reply<unknown>>((resolve, reject) => {
        if (!deliver) return reject(new Error("port was refused"));
        answer = resolve;
        return deliver(message);
      });
    return { port, send, accepted: deliver !== undefined };
  }
  function sendAs(senderClass: SenderClass) {
    const sender = SENDERS[senderClass];
    return USES_PORT.has(senderClass)
      ? connect(sender).send
      : (message: unknown) => router.onMessage(message, sender);
  }
  return { router, calls, rejections, connect, sendAs };
}
const envelope = (type: string, payload: unknown, extra: object = {}) => ({
  ...{ v: 1, id: "r1", type, payload },
  ...extra,
});
const refused = (code: string, id = "r1") => ({ v: 1, id, ok: false, code });

describe("sender class", () => {
  it.each(CLASSES)("recognizes %s", (senderClass) => {
    expect(identifySender(SENDERS[senderClass], extension)?.class).toBe(senderClass);
  });

  const { content, menu, popup } = SENDERS;
  it.each<[string, BrowserSender | undefined]>([
    ["no sender", undefined],
    ["another extension", { ...content, id: "ponmlkjihgfedcbaponmlkjihgfedcba" }],
    ["no extension id", { ...popup, id: undefined }],
    ["no URL", { ...content, url: undefined }],
    ["no tab", { ...content, tab: undefined }],
    ["no frame", { ...content, frameId: undefined }],
    ["a tab that is not a normal tab", { ...content, tab: { id: -1 } }],
    ["popup inside another document", { ...popup, frameId: 3, tab: site }],
    ["menu as a tab of its own", { ...menu, frameId: 0 }],
    ["menu outside a tab", { ...menu, tab: undefined, frameId: undefined }],
    ["sandboxed menu", { ...menu, origin: "null" }],
    ["unknown extension document", { ...popup, url: `${ORIGIN}/debug.html` }],
    ["path below a known document", { ...popup, url: `${ORIGIN}/popup.html/x` }],
    ["name of an object method", { ...popup, url: `${ORIGIN}/constructor` }],
    ["similar extension id", { ...popup, url: `${ORIGIN}x/popup.html`, origin: `${ORIGIN}x` }],
    ["page of another extension", { ...content, url: "moz-extension://other/popup.html" }],
  ])("refuses %s", (_, sender) => {
    expect(identifySender(sender, extension)).toBeNull();
  });

  it.each([
    "https://evil.example/popup.html",
    `https://evil.example/?${ORIGIN}/popup.html`,
    `https://evil.example/#${ORIGIN}/options.html`,
  ])("treats the page %s as content", (url) => {
    const sender = identifySender({ ...content, url, origin: "https://evil.example" }, extension);
    expect(sender).toMatchObject({ class: "content", origin: "https://evil.example" });
  });
});

describe("content origin", () => {
  const originOf = (sender: Partial<BrowserSender>) => {
    const result = identifySender({ ...SENDERS.content, ...sender }, extension);
    if (result?.class !== "content") throw new Error("not a content sender");
    const { origin, originReported, topOrigin } = result;
    return { origin, originReported, topOrigin };
  };
  const top = "https://shop.example";

  it("comes from the browser, not from the URL", () => {
    // `about:blank` frames inherit the origin of the document that created them.
    expect(originOf({ url: "about:blank", origin: top, frameId: 2 })).toEqual({
      ...{ origin: top, originReported: true, topOrigin: top },
    });
    expect(
      originOf({ url: "https://pay.example/f", origin: "null", frameId: 2 }).origin,
    ).toBeNull();
  });

  it("is marked when the browser reports none", () => {
    expect(originOf({ url: "https://pay.example/f", origin: undefined, frameId: 2 })).toEqual({
      ...{ origin: "https://pay.example", originReported: false, topOrigin: top },
    });
    expect(originOf({ url: "about:srcdoc", origin: undefined, frameId: 2 }).origin).toBeNull();
  });

  it.each(["file:///home/ana/x.html", "data:text/html,x", "ftp://files.example/", "blob:null/1"])(
    "is null for %s",
    (url) => {
      expect(originOf({ url, origin: undefined }).origin).toBeNull();
      expect(originOf({ url, origin: "null" }).origin).toBeNull();
    },
  );

  it("does not guess a hidden top origin", () => {
    expect(originOf({ frameId: 2, tab: { id: 7 } }).topOrigin).toBeNull();
  });
});

describe("policy", () => {
  it.each(TYPES)("%s runs only for its sender classes", async (type) => {
    const { calls, rejections, sendAs } = setup();
    const allowed: readonly SenderClass[] = MESSAGES[type].from;
    for (const payload of [MINIMAL[type], FULL[type] ?? MINIMAL[type]]) {
      for (const senderClass of CLASSES) {
        const reply = await sendAs(senderClass)(envelope(type, payload));
        if (allowed.includes(senderClass)) {
          expect(reply).toEqual({ v: 1, id: "r1", ok: true, payload: null });
          expect(calls.pop()).toMatchObject({ type, payload, sender: { class: senderClass } });
        } else {
          expect(reply).toEqual(refused("Unauthorized"));
          expect(rejections.pop()).toEqual({ code: "Unauthorized", type, senderClass });
        }
      }
    }
    expect(calls).toEqual([]);
  });

  it("keeps the vault away from everything that lives in a page", () => {
    const pageSide = TYPES.filter((type) =>
      (MESSAGES[type].from as readonly SenderClass[]).some((name) => USES_PORT.has(name)),
    );
    expect(
      pageSide.filter((type) => /^(items|session|auth|settings|generator)\//.test(type)),
    ).toEqual([]);
    expect(pageSide).not.toContain("fill/request");
  });

  it.each(["vault/export", "items/list", "session/blob", "__proto__", "toString"])(
    "refuses the unknown message %s",
    async (type) => {
      const { sendAs, rejections } = setup();
      for (const senderClass of CLASSES) {
        expect(await sendAs(senderClass)(envelope(type, {}))).toEqual(refused("UnknownType"));
      }
      expect(rejections.every((rejection) => rejection.type === null)).toBe(true);
    },
  );
});

describe("transport", () => {
  it("closes ports of unknown senders and extension pages", () => {
    const { connect } = setup();
    for (const sender of [{ ...SENDERS.content, id: "other" }, SENDERS.popup]) {
      const { port, accepted } = connect(sender);
      expect(accepted).toBe(false);
      expect(port.disconnect).toHaveBeenCalledOnce();
    }
  });

  it("refuses one-off messages from inside a page", async () => {
    const { router, calls, rejections } = setup();
    const message = envelope("field/focused", MINIMAL["field/focused"]);
    expect(await router.onMessage(message, SENDERS.content)).toEqual(refused("Unauthorized", ""));
    expect(rejections).toEqual([{ code: "Unauthorized", type: null, senderClass: "content" }]);
    expect(calls).toEqual([]);
  });

  it("drops the reply when the document has gone", async () => {
    const { connect, calls } = setup();
    const { port, send } = connect(SENDERS.content);
    port.postMessage.mockImplementation(() => {
      throw new Error("Attempting to use a disconnected port object");
    });
    void send(envelope("field/released", { fieldRef: "f1" }));
    await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledOnce());
    expect(calls).toHaveLength(1);
  });
});

describe("forged origins", () => {
  const claims = { origin: "https://bank.example", topOrigin: "https://bank.example", tabId: 1 };

  it("hands the handler the browser's origin", async () => {
    const { calls, connect } = setup();
    const { send } = connect({
      ...SENDERS.content,
      url: "https://evil.example/",
      origin: "https://evil.example",
    });
    await send(envelope("webauthn/get", MINIMAL["webauthn/get"]));
    expect(calls[0]?.sender).toMatchObject({ origin: "https://evil.example", tabId: 7 });
  });

  it.each(TYPES.filter((type) => (MESSAGES[type].from as readonly string[]).includes("content")))(
    "refuses an origin claim in %s",
    async (type) => {
      const { calls, sendAs } = setup();
      const send = sendAs("content");
      const payload = MINIMAL[type] as object;
      // Even a true claim is an error. The origin has exactly one source.
      for (const origin of [claims.origin, SENDERS.content.origin]) {
        expect(await send(envelope(type, { ...payload, origin }))).toEqual(refused("Malformed"));
      }
      for (const [key, value] of Object.entries(claims)) {
        expect(await send(envelope(type, { ...payload, [key]: value }))).toEqual(
          refused("Malformed"),
        );
        expect(await send(envelope(type, payload, { [key]: value }))).toEqual(
          refused("Malformed", ""),
        );
      }
      expect(await send(envelope(type, payload, { sender: SENDERS.popup }))).toMatchObject({
        ok: false,
      });
      expect(calls).toEqual([]);
    },
  );

  it("refuses a claim hidden in WebAuthn options", async () => {
    const { calls, sendAs } = setup();
    for (const type of ["webauthn/create", "webauthn/get"] as const) {
      const { options, ...rest } = MINIMAL[type];
      const payload = { ...rest, options: { ...options, origin: claims.origin } };
      expect(await sendAs("content")(envelope(type, payload))).toEqual(refused("Malformed"));
    }
    expect(calls).toEqual([]);
  });

  it("drops WebAuthn extensions it does not know, and refuses those it cannot answer", async () => {
    const { calls, sendAs } = setup();
    for (const type of ["webauthn/create", "webauthn/get"] as const) {
      const { options, ...rest } = MINIMAL[type];
      const sendWith = (extensions: object) =>
        sendAs("content")(envelope(type, { ...rest, options: { ...options, extensions } }));
      const known = { credProps: true };
      const reply = await sendWith({ ...known, appidExclude: "https://a.example", other: {} });
      expect(reply).toMatchObject({ ok: true });
      expect(calls.splice(0)).toMatchObject([{ payload: { options: { extensions: known } } }]);
      for (const name of ["prf", "largeBlob", "hmacCreateSecret", "hmacGetSecret", "payment"]) {
        expect(await sendWith({ [name]: {} }), name).toEqual(refused("Malformed"));
      }
    }
    expect(calls).toEqual([]);
  });
});

describe("handler failures", () => {
  const lock = envelope("session/lock", {});
  const lockWith = (handler: () => never) =>
    setup({ "session/lock": handler }).sendAs("popup")(lock);

  it("passes on typed codes and nothing else", async () => {
    const typed = await lockWith(() => {
      throw new ProtocolError("VaultLocked");
    });
    expect(typed).toEqual(refused("VaultLocked"));
    const untyped = await lockWith(() => {
      throw new Error(`cannot parse ${CANARY}`);
    });
    expect(untyped).toEqual(refused("Internal"));
  });

  it("answers messages without a handler", async () => {
    const router = createRouter({ extension, handlers: {}, onRejected: () => {} });
    expect(await router.onMessage(lock, SENDERS.popup)).toEqual(refused("Unsupported"));
  });
});

describe("size", () => {
  it("accepts the largest item and refuses more", async () => {
    const { sendAs } = setup();
    const save = (length: number) =>
      sendAs("popup")(envelope("items/save", { item: "x".repeat(length) }));
    expect(await save(200_000)).toMatchObject({ ok: true });
    expect(await save(200_001)).toEqual(refused("Malformed"));
    expect(await save(300_000)).toEqual(refused("TooLarge", ""));
  });
});

describe("largest passkey request", () => {
  it("fits", async () => {
    const { options, ...rest } = MINIMAL["webauthn/create"];
    const excludeCredentials = Array(64).fill({
      ...{ type: "public-key", id: "a".repeat(1364), transports: Array(8).fill("internal") },
    });
    const pubKeyCredParams = Array(32).fill(options.pubKeyCredParams[0]);
    const payload = { ...rest, options: { ...options, excludeCredentials, pubKeyCredParams } };
    const reply = await setup().sendAs("content")(envelope("webauthn/create", payload));
    expect(reply).toMatchObject({ ok: true });
  });
});

describe("fuzzed messages", () => {
  const ROUNDS = 10_000;

  it.each(TYPES.map((type, index) => [type, index] as const))(
    "%s refuses 10,000 malformed messages",
    async (type, index) => {
      const { calls, rejections, sendAs } = setup();
      const send = sendAs(MESSAGES[type].from[0] as SenderClass);
      const random = createRandom(index + 1);
      const samples = { minimal: MINIMAL[type], full: FULL[type] ?? MINIMAL[type] };
      const codes = new Set<string>();
      for (let round = 0; round < ROUNDS; round++) {
        const reply = await send(malform(random, type, samples));
        if (reply.ok) throw new Error(`accepted in round ${round}`);
        codes.add(reply.code);
        if (reply.id !== "" && reply.id !== "r1") throw new Error(`echoed the id ${reply.id}`);
        if (JSON.stringify(reply).includes(CANARY)) throw new Error("the reply leaks input");
      }
      expect(calls).toEqual([]);
      expect(rejections).toHaveLength(ROUNDS);
      expect(JSON.stringify(rejections)).not.toContain(CANARY);
      // `Internal` would mean that validation itself threw.
      expect([...codes].sort()).toEqual(["Malformed", "TooLarge", "UnknownType"]);
    },
  );
});
