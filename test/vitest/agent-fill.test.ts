import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AuditEntry, createAudit } from "@/src/agent/audit.ts";
import { type AgentFillOptions, type AgentTab, createAgentFill } from "@/src/agent/fill.ts";
import { createGrantUses } from "@/src/agent/grant.ts";
import type { FromDesktop } from "@/src/bridge/messages.ts";
import type { Part } from "@/src/protocol/kinds.ts";
import { NetError } from "@/src/vault/net.ts";
import { encode, type GrantFields, signGrant } from "../mock-host/grant.ts";
import { createIdentity } from "../mock-host/responder.ts";
import { createBackground, memoryArea, type PageOptions, settle } from "./support/background.ts";
import { loadCore } from "./support/core.ts";

type Request = Extract<FromDesktop, readonly ["agent/fill", unknown]>[1];

const NOW = 1_800_000_000_000;
const SHOP = "https://shop.example";
const LOGIN = ["username", "currentPassword"] as const;
const desktop = createIdentity();
const GRANT: GrantFields = {
  ...{ id: "g1", principal: "coder", itemIds: ["a"], tags: [], hosts: ["shop.example"] },
  ...{ operations: [3], issuedAt: NOW / 1000 - 10, expiresAt: NOW / 1000 + 600, maxUses: 1 },
  ...{ access: 2, place: [1] },
};
const request = (grant: Partial<GrantFields> = {}, change: Partial<Request> = {}): Request => ({
  ...{ request_id: "r", pk_ref: "pk_ref:01J0000000000000000000000A", item_id: "a" },
  fields: ["username", "password"],
  ...{ target_tab_selector: "active", policy: "fill-and-submit" },
  ...signGrant(desktop, { ...GRANT, ...grant }),
  ...change,
});

beforeEach(async () => {
  await loadCore();
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => void vi.useRealTimers());

function setUp(
  options: Parameters<typeof createBackground>[0] = {},
  change: Partial<AgentFillOptions> = {},
) {
  const background = createBackground(options);
  const local = memoryArea();
  const state = { isEnabled: true, isNoticeSeen: true, isGone: true as boolean | undefined };
  const tabs: AgentTab[] = [{ id: 1, url: `${SHOP}/login`, title: "Sign in" }];
  const errors: unknown[] = [];
  const sent: AuditEntry[] = [];
  const now = () => Date.now();
  const page = {
    isAutomated: vi.fn(async () => false),
    submitAndClear: vi.fn(async () => state.isGone),
  };
  const unlock = vi.fn(async () => false);
  const onFilled = vi.fn();
  const request = async ({ body }: { body?: object }) => void sent.push(body as AuditEntry);
  const agents = createAgentFill({
    ...{ loadCore, now, page, onFilled, onError: (error) => errors.push(error) },
    isEnabled: async () => state.isEnabled,
    disable: async () => {
      state.isEnabled = false;
    },
    vault: { isLocked: async () => background.state.isLocked, unlock },
    autofill: background.autofill.forAgents,
    tabs: { query: async ({ active }) => (active ? tabs.slice(0, 1) : tabs) },
    uses: createGrantUses({ area: local, now }),
    audit: createAudit({ area: local, request: request as never }),
    ...change,
  });

  const open = async (it: PageOptions = {}) => background.page({ fields: LOGIN, ...it });
  type Page = Awaited<ReturnType<typeof open>>;
  let notice: Awaited<ReturnType<typeof background.notice>> = null;
  /** Asks like the desktop app does, while the notice behaves like its frame. */
  async function ask(it: Request, on?: Page) {
    const answer = agents.fill(it, desktop.publicKeys);
    const before = on?.of("notice/open").length ?? 0;
    let isDone = false;
    void answer.then(() => {
      isDone = true;
    });
    for (let step = 0; step < 40 && !isDone; step += 1) {
      await settle(20);
      if (on !== undefined && on.of("notice/open").length > before && notice === null) {
        notice = await background.notice(on);
        if (state.isNoticeSeen) await notice?.send("notice/seen", {});
      }
    }
    if (!isDone) await settle(15_000);
    notice = null;
    return answer;
  }
  const refusal = async (it: Request, on?: Page) => {
    const answer = await ask(it, on);
    return "Err" in answer ? answer.Err.code : answer;
  };
  return {
    ...{ background, local, state, tabs, errors, sent, page, unlock, onFilled, agents },
    ...{ open, ask, refusal },
  };
}

describe("agent-fill", () => {
  it("fills, submits and tells nothing but what it did", async () => {
    const it = setUp();
    const page = await it.open();
    expect(await it.ask(request(), page)).toEqual({
      Ok: {
        ...{ origin: SHOP, title: "Sign in", submitted: true, exposure: "dom-readable" },
        filled_field_kinds: ["username", "password"],
      },
    });
    expect(page.values.get("currentPassword")).toBe("value of currentPassword");
    expect(it.page.submitAndClear).toHaveBeenCalledOnce();
    expect(it.onFilled).toHaveBeenCalledExactlyOnceWith(1);
    expect(it.sent).toEqual([
      {
        ...{ principal_id: "coder", pk_ref: "pk_ref:01J0000000000000000000000A" },
        ...{ target_host: "shop.example", operation: "browser_fill", decision: "allow" },
        timestamp_ms: expect.any(Number),
      },
    ]);
    expect(it.errors).toEqual([]);
  });

  it("shows the name of the agent before anything is decrypted", async () => {
    const it = setUp();
    const page = await it.open();
    it.state.isNoticeSeen = false;
    const answer = it.agents.fill(request(), desktop.publicKeys);
    await settle(50);
    const notice = await it.background.notice(page);
    expect(notice?.view).toEqual({ type: "agent", agent: "coder" });
    await settle(1_000);
    expect(it.background.revealed).toEqual([]);
    await notice?.send("notice/seen", {});
    await settle(50);
    expect(it.background.revealed).toEqual([...LOGIN]);
    await answer;
    // Five seconds is what the user gets at least.
    await settle(4_900);
    expect(page.of("notice/close")).toHaveLength(0);
  });

  it("fills only the kinds that were asked for", async () => {
    const it = setUp();
    const page = await it.open({ fields: ["username", "currentPassword", "totp"] });
    const answer = await it.ask(request({}, { fields: ["username"] }), page);
    expect(answer).toMatchObject({ Ok: { filled_field_kinds: ["username"] } });
    expect(it.background.revealed).toEqual(["username"]);
  });

  it("fills a frame of the same site if the page itself has no form", async () => {
    const it = setUp();
    const page = await it.open({ fields: [] });
    const frame = await it.open({ frame: 3 });
    expect(await it.ask(request(), page)).toMatchObject({ Ok: { origin: SHOP } });
    expect(frame.values.size).toBe(2);
  });

  it("says when the form stayed, and when the page went away too fast to tell", async () => {
    const it = setUp();
    const page = await it.open();
    it.state.isGone = false;
    expect(await it.ask(request(), page)).toMatchObject({ Ok: { submitted: false } });
    it.state.isGone = undefined;
    expect(await it.ask(request({ id: "g2" }), page)).toMatchObject({ Ok: { submitted: false } });
    it.page.submitAndClear.mockImplementationOnce(async () => {
      await page.leave();
      return undefined;
    });
    expect(await it.ask(request({ id: "g3" }), page)).toMatchObject({ Ok: { submitted: true } });
  });

  it("keeps a title with a filled value to itself", async () => {
    const it = setUp();
    const page = await it.open();
    it.tabs[0] = { id: 1, url: SHOP, title: "Hello VALUE OF username" };
    expect(await it.ask(request(), page)).toMatchObject({ Ok: { title: null } });
  });

  it("does not collect the login that the form submits", async () => {
    const it = setUp();
    const page = await it.open();
    const captured = { username: "u", password: "canary", formIntent: "sign-in" };
    it.page.submitAndClear.mockImplementationOnce(async () => {
      await page.send("save/candidate", captured);
      return true;
    });
    expect(await it.ask(request(), page)).toHaveProperty("Ok");
    expect(it.background.session.text()).not.toContain("canary");
    // What the user submits there later is another matter.
    await page.send("save/candidate", captured);
    expect(it.background.session.text()).toContain("canary");
  });

  it.each<[string, GrantFields["place"]]>([
    ["basic", [2]],
    ["a header", [3, "X-Api-Key"]],
  ])("does not care where a request would carry the secret: %s", async (_, place) => {
    const it = setUp();
    expect(await it.ask(request({ place }), await it.open())).toHaveProperty("Ok");
  });

  it("finds an item by a tag of the grant", async () => {
    const tagged = setUp();
    const { vault } = tagged.background.autofill.forAgents;
    const describe = vi.spyOn(vault, "describe");
    describe.mockResolvedValue({ purpose: "login", kinds: LOGIN, tags: ["work"] });
    const page = await tagged.open();
    const byTag = { itemIds: [], tags: ["work"] };
    expect(await tagged.ask(request(byTag), page)).toHaveProperty("Ok");
    const other = request({ ...byTag, id: "g2", tags: ["private"] });
    expect(await tagged.refusal(other, page)).toBe("PolicyDenied");
  });
});

describe("agent-fill refuses", () => {
  it("OriginMismatch: a phishing page in the active tab", async () => {
    const it = setUp();
    const page = await it.open({ origin: "https://evil.example" });
    expect(await it.refusal(request(), page)).toBe("OriginMismatch");
    // A grant for the wrong site does not help, and neither does an item for another one.
    const wide = request({ hosts: ["evil.example"] });
    expect(await it.refusal(wide, page)).toBe("OriginMismatch");
    expect(page.received.filter(({ type }) => type?.startsWith("fill/"))).toEqual([]);
    expect(it.background.revealed).toEqual([]);
    expect(it.sent.map(({ target_host, decision }) => [target_host, decision])).toEqual([
      ["evil.example", "deny"],
      ["evil.example", "deny"],
    ]);
  });

  it("OriginMismatch: the grant is for another site than the item", async () => {
    const it = setUp();
    const page = await it.open();
    expect(await it.refusal(request({ hosts: ["other.example"] }), page)).toBe("OriginMismatch");
  });

  it("OriginMismatch: a frame of the right site in another one", async () => {
    const it = setUp({ hosts: ["shop.example", "wide.example"] });
    const top = await it.open({ origin: "https://wide.example", fields: [] });
    const frame = await it.open({ frame: 3, topOrigin: "https://wide.example" });
    const both = request({ hosts: ["shop.example", "wide.example"] });
    expect(await it.refusal(both, top)).toBe("OriginMismatch");
    expect(frame.values.size).toBe(0);
  });

  it.each<[string, Partial<GrantFields>, Partial<Request>]>([
    ["another item", { itemIds: ["b"] }, {}],
    ["another operation", { operations: [1, 4, 5, 6] }, {}],
    ["an operation that nobody knows", { operations: [3, 2] }, {}],
    ["reading only", { access: 1 }, {}],
    ["an access that nobody knows", { access: 3 }, {}],
    ["later", { issuedAt: NOW / 1000 + 100 }, {}],
    ["no use at all", { maxUses: 0 }, {}],
    ["filling without submitting", {}, { policy: "fill-only" }],
    ["a changed text", {}, { grant_cbor: [0] }],
    ["another signature", {}, { grant_signature: [1, 2, 3] }],
  ])("PolicyDenied: a grant for %s", async (_, grant, change) => {
    const it = setUp();
    const page = await it.open();
    expect(await it.refusal(request(grant, change), page)).toBe("PolicyDenied");
    expect(it.background.revealed).toEqual([]);
  });

  it("PolicyDenied: a grant of the first format, which says nothing about access", async () => {
    const it = setUp();
    const page = await it.open();
    const { id, principal, itemIds, tags, hosts, operations, issuedAt, expiresAt } = GRANT;
    const old = encode([
      ...[1, id, principal, itemIds, tags, hosts, operations],
      ...[issuedAt, expiresAt, 1, false],
    ]);
    const grant_signature = [...desktop.signGrant(Uint8Array.from(old))];
    const change = { grant_cbor: old, grant_signature };
    expect(await it.refusal(request({}, change), page)).toBe("PolicyDenied");
    expect(it.background.revealed).toEqual([]);
  });

  it("PolicyDenied: a grant that another key has signed", async () => {
    const it = setUp();
    const page = await it.open();
    const forged = { ...request(), ...signGrant(createIdentity(), GRANT) };
    expect(await it.refusal(forged, page)).toBe("PolicyDenied");
    expect(it.sent[0]).not.toHaveProperty("principal_id");
  });

  it("PolicyDenied: a grant that was used up, also with another signature", async () => {
    const it = setUp();
    const page = await it.open();
    expect(await it.ask(request(), page)).toHaveProperty("Ok");
    expect(await it.refusal(request(), page)).toBe("PolicyDenied");
    expect(it.background.revealed).toHaveLength(2);
  });

  it("PolicyDenied: agent fills are turned off", async () => {
    const it = setUp();
    it.state.isEnabled = false;
    expect(await it.refusal(request(), await it.open())).toBe("PolicyDenied");
  });

  it("PolicyDenied: an item that wants the master password, or a card", async () => {
    const guarded = setUp({ guarded: ["currentPassword"], verify: async () => true });
    const page = await guarded.open();
    expect(await guarded.refusal(request(), page)).toBe("PolicyDenied");
    const card = setUp();
    const { vault } = card.background.autofill.forAgents;
    const kinds: Part[] = ["username"];
    vi.spyOn(vault, "describe").mockResolvedValue({ purpose: "card", kinds });
    expect(await card.refusal(request(), await card.open())).toBe("PolicyDenied");
  });

  it("PolicyDenied: the user stops all agents in the notice", async () => {
    const it = setUp();
    const page = await it.open();
    const answer = it.agents.fill(request(), desktop.publicKeys);
    await settle(50);
    const notice = await it.background.notice(page);
    await notice?.send("notice/respond", { action: "dismiss" });
    await notice?.send("notice/respond", { action: "stop-agent" });
    expect(it.state.isEnabled).toBe(false);
    await notice?.send("notice/seen", {});
    await settle(50);
    expect(await answer).toEqual({ Err: { code: "PolicyDenied" } });
    expect(notice?.of("notice/view")).toEqual([{ type: "message", text: "agent-stopped" }]);
    expect(it.background.revealed).toEqual([]);
    expect(await it.refusal(request({ id: "g2" }), page)).toBe("PolicyDenied");
  });

  it("VaultLocked, and asks the user at most once a minute", async () => {
    const it = setUp();
    it.background.state.isLocked = true;
    expect(await it.refusal(request())).toBe("VaultLocked");
    expect(await it.refusal(request())).toBe("VaultLocked");
    expect(it.unlock).toHaveBeenCalledOnce();
    await settle(60_000);
    expect(await it.refusal(request())).toBe("VaultLocked");
    expect(it.unlock).toHaveBeenCalledTimes(2);
    // Whoever has no valid grant gets no window at all.
    await settle(60_000);
    expect(await it.refusal(request({ expiresAt: NOW / 1000 + 1 }))).toBe("GrantExpired");
    expect(it.unlock).toHaveBeenCalledTimes(2);
  });

  it.each<[string, Request["target_tab_selector"], string]>([
    ["no such tab", { tab_id: 7 }, "TargetNotFound"],
    ["no tab of the site", { origin: "https://none.example" }, "TargetNotFound"],
    ["no origin", { origin: "nonsense" }, "TargetNotFound"],
    ["two tabs of the site", { origin: SHOP }, "TargetAmbiguous"],
  ])("a target that is not clear: %s", async (_, target_tab_selector, code) => {
    const it = setUp();
    it.tabs.push({ id: 2, url: `${SHOP}/other` });
    expect(await it.refusal(request({}, { target_tab_selector }), await it.open())).toBe(code);
    expect(it.background.revealed).toEqual([]);
  });

  it("TargetNotFound: a tab without a script of the extension", async () => {
    expect(await setUp().refusal(request())).toBe("TargetNotFound");
  });

  it("GrantExpired, also if that happens while the notice comes up", async () => {
    const it = setUp();
    const page = await it.open();
    expect(await it.refusal(request({ expiresAt: NOW / 1000 }), page)).toBe("GrantExpired");
    const answer = it.agents.fill(
      request({ id: "g2", expiresAt: NOW / 1000 + 5 }),
      desktop.publicKeys,
    );
    await settle(50);
    const notice = await it.background.notice(page);
    vi.setSystemTime(NOW + 6_000);
    await notice?.send("notice/seen", {});
    await settle(50);
    expect(await answer).toEqual({ Err: { code: "GrantExpired" } });
    expect(it.background.revealed).toEqual([]);
  });

  it("NoticeBlocked: the user cannot see the notice, or not any more", async () => {
    const it = setUp();
    const page = await it.open();
    it.state.isNoticeSeen = false;
    expect(await it.refusal(request(), page)).toBe("NoticeBlocked");
    const answer = it.agents.fill(request({ id: "g2" }), desktop.publicKeys);
    await settle(50);
    const notice = await it.background.notice(page);
    void notice?.send("notice/seen", {});
    void page.send("menu/closed", { token: notice?.token, reason: "tampered" });
    await settle(50);
    expect(await answer).toEqual({ Err: { code: "NoticeBlocked" } });
    expect(it.background.revealed).toEqual([]);
  });

  it("NoticeBlocked: the notice goes away while the login is decrypted", async () => {
    const it = setUp();
    const page = await it.open();
    const { vault } = it.background.autofill.forAgents;
    const { reveal } = vault;
    vi.spyOn(vault, "reveal").mockImplementation(async (...input) => {
      const notice = page.of("notice/open").at(-1) as { token: string };
      await page.send("menu/closed", { token: notice.token, reason: "tampered" });
      return reveal(...input);
    });
    expect(await it.refusal(request(), page)).toBe("NoticeBlocked");
    expect(page.of("fill/values")).toEqual([]);
  });

  it("TargetNotFound: the page hangs after it got the login, which is still cleared", async () => {
    const it = setUp();
    const page = await it.open({ hangs: true });
    expect(await it.refusal(request(), page)).toBe("TargetNotFound");
    expect(page.values.size).toBe(2);
    expect(it.page.submitAndClear).toHaveBeenCalledOnce();
  });

  it("TargetNotFound: a private window", async () => {
    const it = setUp();
    const page = await it.open();
    it.tabs[0] = { id: 1, url: SHOP, incognito: true };
    expect(await it.refusal(request(), page)).toBe("TargetNotFound");
    expect(it.sent[0]).not.toHaveProperty("target_host");
  });

  it("records the site of the page, and not that of another frame", async () => {
    const it = setUp();
    const page = await it.open({ fields: [] });
    await it.open({ frame: 3, origin: "https://ads.example", topOrigin: SHOP });
    expect(await it.refusal(request(), page)).toBe("FieldsNotFound");
    expect(it.sent[0]?.target_host).toBe("shop.example");
  });

  it("AutomationControlled: a grant that forbids it", async () => {
    // The module cannot say so yet, see `docs/contracts.md`.
    const core = {
      verify_agent_grant: () =>
        JSON.stringify({
          ...{ grant_id: "g", principal_id: "p", expires_at_unix: NOW, forbid_automation: true },
          access_level: "read_write",
        }),
    };
    const it = setUp({}, { loadCore: async () => core });
    const page = await it.open();
    it.page.isAutomated.mockResolvedValue(true);
    expect(await it.refusal(request(), page)).toBe("AutomationControlled");
    it.page.isAutomated.mockResolvedValue(false);
    expect(await it.ask(request(), page)).toHaveProperty("Ok");
  });

  it("FieldsNotFound: no fitting field, or no such value", async () => {
    const it = setUp();
    const page = await it.open({ fields: [] });
    expect(await it.refusal(request(), page)).toBe("FieldsNotFound");
    expect(await it.refusal(request({}, { fields: ["api_key"] }), page)).toBe("FieldsNotFound");
    // Nothing was decrypted, so the grant is not used up either.
    expect(await it.local.text()).not.toContain("agent-uses");
  });
});

describe("agent-fill keeps values out of", () => {
  it("its answers, its records and its logs, also when something fails", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => {}),
    );
    const it = setUp();
    const page = await it.open();
    const answers = [await it.ask(request({ maxUses: null }), page)];
    it.page.submitAndClear.mockRejectedValueOnce(new Error("The page is gone"));
    answers.push(await it.ask(request({ maxUses: null }), page));
    answers.push(await it.ask(request({ hosts: [] }), page));
    const all = JSON.stringify([
      ...[answers, it.sent, it.local.text(), it.background.session.text()],
      ...[it.errors.map(String), logs.flatMap(({ mock }) => mock.calls.map(String))],
    ]);
    expect(page.values.get("currentPassword")).toBe("value of currentPassword");
    expect(all).toContain("coder");
    expect(all).not.toContain("value of");
    for (const log of logs) log.mockRestore();
  });
});

describe("agent-fill audit", () => {
  const entry = (host: string): AuditEntry => ({
    ...{ target_host: host, operation: "browser_fill", decision: "deny", timestamp_ms: 1 },
  });

  it("keeps what the server does not have yet, and drops what it does not want", async () => {
    const area = memoryArea();
    const failures = [new NetError(0), new NetError(400)];
    const sent: unknown[] = [];
    const request = async ({ body }: { body?: object }) => {
      const failure = failures.shift();
      if (failure !== undefined) throw failure;
      sent.push(body);
    };
    const audit = createAudit({ area, request: request as never });
    await audit.add(entry("one"));
    await audit.add(entry("two"));
    await audit.flush();
    expect(area.text()).toContain("one");
    await audit.flush();
    expect(sent).toEqual([entry("two")]);
    expect(area.text()).toBe('[["agent-audit",[]]]');
  });
});
