import { describe, expect, it, vi } from "vitest";
import type { FieldKind } from "../../src/protocol/kinds.ts";
import type { ClientPort } from "../../src/protocol/router.ts";
import {
  type BrowserSender,
  type ContentSender,
  identifySender,
} from "../../src/protocol/sender.ts";
import { createFills, type FillVault } from "../../src/vault/fill.ts";
import { decideTarget, type TargetRequest } from "../../src/vault/target.ts";

/** Stands in for the public suffix list of pk-core. */
const registrableDomain = (host: string) =>
  /^(?:\d+\.){3}\d+$|^\[|^localhost$/.test(host)
    ? null
    : host
        .split(".")
        .slice(host.endsWith(".github.io") ? -3 : -2)
        .join(".");
const MATCH = { matches: true, schemeDowngrade: false };
const DOWNGRADE = { matches: true, schemeDowngrade: true };
const NO_MATCH = { matches: false, schemeDowngrade: false };

const page = (origin: string | null) => ({
  ...{ frameId: 0, origin, originReported: true, topOrigin: origin },
});
const frame = (origin: string | null, topOrigin: string | null, originReported = true) => ({
  ...{ frameId: 3, origin, originReported, topOrigin },
});
const SHOP = "https://shop.example";
const PAY = "https://js.stripe.com";
const SSO = "https://idmsa.apple.com";

describe("decision table", () => {
  const decide = (
    purpose: TargetRequest["purpose"],
    sender: TargetRequest["sender"],
    match: TargetRequest["match"] = purpose === "login" ? MATCH : null,
    fromPopup = false,
  ) => {
    const result = decideTarget({ sender, purpose, match, fromPopup, registrableDomain });
    if (result.verdict === "confirm") return `confirm ${result.reasons.join("+")}`;
    if (result.verdict === "refuse") return result.code;
    return result.kinds === undefined ? "allow" : `allow ${result.kinds.length} kinds`;
  };

  it.each([
    // [document, login, card]
    ["an opaque origin", page(null), "OpaqueOrigin", "OpaqueOrigin"],
    ["an opaque frame", frame(null, SHOP), "OpaqueOrigin", "OpaqueOrigin"],
    ["the top document", page(SHOP), "allow", "allow"],
    ["a loopback page over HTTP", page("http://localhost:8080"), "allow", "allow"],
    ["127.0.0.1 over HTTP", page("http://127.0.0.1"), "allow", "allow"],
    [
      "a name that only looks like loopback",
      page("http://127.0.0.1.evil.example"),
      "allow",
      "InsecurePage",
    ],
    ["a frame of the same origin", frame(SHOP, SHOP), "allow", "allow"],
    ["a frame of the same site", frame("https://id.shop.example", SHOP), "allow", "allow"],
    [
      "a frame of the same site by HTTPS in an HTTP page",
      frame(SHOP, "http://shop.example"),
      "confirm cross-site",
      "InsecurePage",
    ],
    [
      "a frame of another tenant",
      frame("https://bob.github.io", "https://alice.github.io"),
      "confirm cross-site",
      "confirm cross-site",
    ],
    [
      "frames on different IP addresses",
      frame("https://10.0.0.1", "https://10.0.0.2"),
      "confirm cross-site",
      "confirm cross-site",
    ],
    [
      "an unknown frame",
      frame("https://blog.example", SHOP),
      "confirm cross-site",
      "confirm cross-site",
    ],
    ["a payment frame", frame(PAY, SHOP), "confirm cross-site", "allow 10 kinds"],
    ["a sign-on frame", frame(SSO, SHOP), "allow 5 kinds", "confirm cross-site"],
    [
      "a payment frame on another port",
      frame(`${PAY}:8443`, SHOP),
      "confirm cross-site",
      "confirm cross-site",
    ],
    [
      "a payment frame over HTTP",
      frame("http://js.stripe.com", SHOP),
      "confirm cross-site",
      "InsecurePage",
    ],
    [
      "a payment frame in an HTTP page",
      frame(PAY, "http://shop.example"),
      "confirm cross-site",
      "InsecurePage",
    ],
    [
      "a host below a payment host",
      frame("https://x.js.stripe.com", SHOP),
      "confirm cross-site",
      "confirm cross-site",
    ],
    [
      "a frame without a reported origin",
      frame(SHOP, SHOP, false),
      "UnknownOrigin",
      "UnknownOrigin",
    ],
    ["a frame in an unknown page", frame(SHOP, null), "UnknownOrigin", "UnknownOrigin"],
  ])("%s", (_, sender, login, card) => {
    expect([decide("login", sender), decide("card", sender)]).toEqual([login, card]);
  });

  it("refuses a login that does not match the frame, wherever the frame is", () => {
    for (const sender of [page(SHOP), frame(SHOP, SHOP), frame(SSO, SHOP), frame(PAY, SHOP)]) {
      expect(decide("login", sender, NO_MATCH, true)).toBe("OriginMismatch");
      expect(decide("login", sender, null, true)).toBe("OriginMismatch");
    }
  });

  it("fills a login saved for HTTPS into an HTTP page only from the popup, with a warning", () => {
    const http = page("http://bank.example");
    expect(decide("login", http, DOWNGRADE)).toBe("InsecurePage");
    expect(decide("login", http, DOWNGRADE, true)).toBe("confirm insecure");
    expect(decide("login", http, MATCH)).toBe("allow");
    expect(decide("login", page("http://localhost"), DOWNGRADE)).toBe("allow");
    expect(decide("card", http, null, true)).toBe("InsecurePage");
    expect(decide("login", frame("http://bank.example", SHOP), DOWNGRADE, true)).toBe(
      "confirm insecure+cross-site",
    );
  });

  it("never treats a payment frame as approved for an identity", () => {
    expect(decide("identity", frame(PAY, SHOP))).toBe("confirm cross-site");
    expect(decide("identity", page("http://shop.example"))).toBe("InsecurePage");
  });

  it("names both sites in a question", () => {
    const sender = frame("https://blog.example", SHOP);
    expect(
      decideTarget({ sender, purpose: "card", match: null, fromPopup: false, registrableDomain }),
    ).toMatchObject({ origin: "https://blog.example", topOrigin: SHOP });
  });
});

const EXTENSION = { id: "pk", baseUrl: "chrome-extension://pk/" };
function createDocument(more: Partial<BrowserSender> = {}) {
  const sender = identifySender(
    {
      ...{
        id: "pk",
        url: `${SHOP}/login`,
        origin: SHOP,
        frameId: 0,
        documentId: "d1",
        tab: { id: 7, url: SHOP },
      },
      ...more,
    },
    EXTENSION,
  ) as ContentSender;
  const listeners: (() => void)[] = [];
  const sent: { type: string; payload: { fillId: string; [key: string]: unknown } }[] = [];
  let isClosed = false;
  const port: ClientPort = {
    sender: undefined,
    postMessage: (message) => {
      if (isClosed) throw new Error("Attempting to use a disconnected port object");
      sent.push(message as (typeof sent)[number]);
    },
    disconnect: () => {},
    onMessage: { addListener: () => {} },
    onDisconnect: { addListener: (listener) => listeners.push(listener) },
  };
  return {
    ...{ sender, port, sent },
    close(): void {
      isClosed = true;
      for (const listener of listeners) listener();
    },
  };
}

function setup(vault: Partial<FillVault> = {}, confirm = vi.fn(async () => true)) {
  const reveal = vi.fn(
    async (_: string, kinds: readonly FieldKind[]) =>
      new Map(kinds.map((kind) => [kind, `secret ${kind}`])),
  );
  const full: FillVault = {
    describe: async () => ({ purpose: "login", kinds: ["username", "currentPassword", "totp"] }),
    match: async () => MATCH,
    reveal,
    ...vault,
  };
  return { reveal, confirm, ...createFills({ vault: full, registrableDomain, confirm }) };
}
const READY = [
  { fieldRef: "f1", kind: "username" },
  { fieldRef: "f2", kind: "currentPassword" },
] as const;
const tick = () => new Promise((resolve) => setTimeout(resolve));

describe("two-phase fill", () => {
  it("decrypts only what the document can fill, and only after it said so", async () => {
    const { fill, handlers, reveal } = setup();
    const document = createDocument();
    const outcome = fill({ document, itemId: "i1", mode: "user", fieldRef: "f2" });
    await tick();
    const [prepare] = document.sent;
    expect(prepare).toMatchObject({
      type: "fill/prepare",
      payload: { itemKinds: ["username", "currentPassword", "totp"], fieldRef: "f2" },
    });
    expect(JSON.stringify(document.sent)).not.toContain("secret");
    expect(reveal).not.toHaveBeenCalled();

    const fillId = prepare?.payload.fillId ?? "";
    await handlers["fill/ready"]({ fillId, fields: [...READY] }, document);
    expect(reveal).toHaveBeenCalledExactlyOnceWith("i1", ["username", "currentPassword"]);
    expect(document.sent[1]).toMatchObject({
      type: "fill/values",
      payload: {
        submit: false,
        values: [
          { ...READY[0], value: "secret username" },
          { ...READY[1], value: "secret currentPassword" },
        ],
      },
    });
    const failed = [{ kind: "currentPassword", reason: "ValueRejected" }] as const;
    handlers["fill/result"](
      { fillId, filled: ["username"], skipped: [], failed: [...failed] },
      document,
    );
    expect(await outcome).toEqual({ status: "done", filled: ["username"], skipped: [], failed });
  });

  async function prepared(options = setup(), document = createDocument()) {
    const outcome = options.fill({ document, itemId: "i1", mode: "user" });
    await tick();
    const fillId = document.sent[0]?.payload.fillId ?? "";
    return { ...options, document, outcome, fillId };
  }

  it("releases nothing when the document goes away before it answers", async () => {
    const { document, outcome, handlers, fillId, reveal } = await prepared();
    document.close();
    expect(await outcome).toEqual({ status: "cancelled", code: "TargetChanged" });
    await handlers["fill/ready"]({ fillId, fields: [...READY] }, document);
    expect(reveal).not.toHaveBeenCalled();
  });

  it("releases nothing when the document goes away while the item is decrypted", async () => {
    const document = createDocument();
    const options = setup({
      reveal: async () => {
        document.close();
        return new Map([["username", "secret"]]);
      },
    });
    const { outcome, handlers, fillId } = await prepared(options, document);
    await handlers["fill/ready"]({ fillId, fields: [...READY] }, document);
    expect(await outcome).toEqual({ status: "cancelled", code: "TargetChanged" });
    expect(document.sent).toHaveLength(1);
  });

  it.each([
    ["another port", () => createDocument()],
    ["another document", () => createDocument({ documentId: "d2" })],
    ["another origin", () => createDocument({ origin: "https://evil.example" })],
  ])("ignores an answer from %s", async (name, create) => {
    const { document, handlers, fillId, reveal } = await prepared();
    const other = create();
    // The same port with another sender cannot happen in a browser, and must not matter either.
    const speaker = name === "another port" ? other : { sender: other.sender, port: document.port };
    await handlers["fill/ready"]({ fillId, fields: [...READY] }, speaker);
    expect(reveal).not.toHaveBeenCalled();
    expect(document.sent).toHaveLength(1);
  });

  it("checks the origin again right before it decrypts", async () => {
    const match = vi.fn(async () => MATCH);
    const { document, outcome, handlers, fillId, reveal } = await prepared(setup({ match }));
    match.mockResolvedValue({ ...MATCH, matches: false });
    await handlers["fill/ready"]({ fillId, fields: [...READY] }, document);
    expect(await outcome).toEqual({ status: "cancelled", code: "OriginMismatch" });
    expect(reveal).not.toHaveBeenCalled();
  });

  it("does not ask the document anything when the target is refused", async () => {
    const { fill, reveal } = setup({ match: async () => NO_MATCH });
    const document = createDocument();
    expect(await fill({ document, itemId: "i1", mode: "user" })).toEqual({
      ...{ status: "cancelled", code: "OriginMismatch" },
    });
    expect([document.sent.length, reveal.mock.calls.length]).toEqual([0, 0]);
  });

  it("asks the user before a cross-site frame is even prepared", async () => {
    const options = setup(
      {},
      vi.fn(async () => false),
    );
    const document = createDocument({ frameId: 4, tab: { id: 7, url: "https://blog.example/" } });
    expect(await options.fill({ document, itemId: "i1", mode: "user" })).toEqual({
      ...{ status: "cancelled", code: "NotConfirmed" },
    });
    expect(options.confirm).toHaveBeenCalledExactlyOnceWith({
      ...{ verdict: "confirm", reasons: ["cross-site"] },
      ...{ origin: SHOP, topOrigin: "https://blog.example" },
    });
    expect(document.sent).toEqual([]);
  });

  it("ignores kinds that were not offered, and gives each kind to one field", async () => {
    const { document, handlers, fillId, reveal } = await prepared();
    const fields = [
      { fieldRef: "f1", kind: "currentPassword" },
      { fieldRef: "f2", kind: "currentPassword" },
      { fieldRef: "f1", kind: "username" },
      { fieldRef: "f3", kind: "cardNumber" },
    ] as const;
    await handlers["fill/ready"]({ fillId, fields: [...fields] }, document);
    expect(reveal).toHaveBeenCalledExactlyOnceWith("i1", ["currentPassword"]);
    expect(document.sent[1]?.payload["values"]).toEqual([
      { fieldRef: "f1", kind: "currentPassword", value: "secret currentPassword" },
    ]);
  });

  it("limits an allowlisted frame to the kinds of its entry", async () => {
    const kinds = ["cardNumber", "cardCvv", "nationalId"] as const;
    const options = setup({
      describe: async () => ({ purpose: "card", kinds }),
      match: async () => null,
    });
    const document = createDocument({ frameId: 4, url: `${PAY}/v3`, origin: PAY });
    const { handlers, fillId, reveal } = await prepared(options, document);
    expect(document.sent[0]?.payload["itemKinds"]).toEqual(["cardNumber", "cardCvv"]);
    const fields = [{ fieldRef: "f1", kind: "nationalId" as const }];
    await handlers["fill/ready"]({ fillId, fields }, document);
    expect(reveal).not.toHaveBeenCalled();
  });

  it("answers a second time neither with values nor with a result", async () => {
    const { document, handlers, fillId, reveal } = await prepared();
    const ready = { fillId, fields: [...READY] };
    await Promise.all([
      handlers["fill/ready"](ready, document),
      handlers["fill/ready"](ready, document),
    ]);
    expect(reveal).toHaveBeenCalledOnce();
    expect(document.sent).toHaveLength(2);
  });

  it("does not believe a success that was reported before any value was sent", async () => {
    const { document, handlers, fillId, outcome } = await prepared();
    const skipped = [{ kind: "currentPassword", reason: "NotVisible" }] as const;
    const result = { fillId, filled: ["username" as const], skipped: [...skipped], failed: [] };
    handlers["fill/result"](result, document);
    expect(await outcome).toEqual({ status: "done", filled: [], skipped, failed: [] });
  });

  it("gives up on a document that does not answer", async () => {
    vi.useFakeTimers();
    try {
      const { fill } = setup();
      const outcome = fill({ document: createDocument(), itemId: "i1", mode: "user" });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await outcome).toEqual({ status: "cancelled", code: "NoResponse" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes on that the vault was locked meanwhile", async () => {
    const locked = new Error("locked");
    const { document, handlers, fillId, outcome } = await prepared(
      setup({ reveal: () => Promise.reject(locked) }),
    );
    const expectation = expect(outcome).rejects.toBe(locked);
    await handlers["fill/ready"]({ fillId, fields: [...READY] }, document);
    await expectation;
    expect(document.sent).toHaveLength(1);
  });
});
