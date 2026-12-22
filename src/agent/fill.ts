import type { AgentFillCode, AgentFillResult, FromDesktop } from "@/src/bridge/messages.ts";
import type { Part } from "@/src/protocol/kinds.ts";
import type { FillOutcome } from "@/src/protocol/messages.ts";
import type { AutofillVault, ForAgents } from "@/src/vault/autofill.ts";
import type { Core } from "@/src/vault/core.ts";
import type { FillDocument, FillVault } from "@/src/vault/fill.ts";
import { createQueue } from "@/src/vault/storage.ts";
import type { Audit } from "./audit.ts";
import { checkGrant, type Grant, type GrantUses, Refusal } from "./grant.ts";
import type { AgentPage } from "./page.ts";

// Fills a login for an agent that must not see it. Every check comes before anything is decrypted,
// and the agent learns only what was filled where. It can still read the page itself, and once a
// value is in a field, so can the agent if it runs scripts there. See `docs/agent-fill.md`.

type Request = Extract<FromDesktop, readonly ["agent/fill", unknown]>[1];
type Field = Request["fields"][number];

/** An agent that keeps asking must not cover the screen with questions. */
const UNLOCK_MS = 60_000;
const MAX_TITLE = 256;

const fieldOf = (part: Part): Field | null => {
  if (part === "username" || part === "totp") return part;
  if (part === "currentPassword") return "password";
  if (part === "apiKey" || part === "apiSecret") return "api_key";
  return part.startsWith("custom:") ? "custom_field" : null;
};
const CANCELLED: Readonly<
  Record<Extract<FillOutcome, { status: "cancelled" }>["code"], AgentFillCode>
> = {
  ...{ OriginMismatch: "OriginMismatch", OpaqueOrigin: "OriginMismatch" },
  ...{ UnknownOrigin: "OriginMismatch", InsecurePage: "OriginMismatch" },
  // A frame of another site, which only the user could allow.
  NotConfirmed: "OriginMismatch",
  ...{ NotFound: "FieldsNotFound", TargetChanged: "TargetNotFound", NoResponse: "TargetNotFound" },
};

export interface AgentTab {
  readonly id?: number | undefined;
  readonly url?: string | undefined;
  readonly title?: string | undefined;
  readonly incognito?: boolean | undefined;
}
export interface AgentFillOptions {
  readonly loadCore: () => Promise<Pick<Core, "verify_agent_grant">>;
  readonly now: () => number;
  /** The user has turned agent fills on. */
  readonly isEnabled: () => Promise<boolean>;
  readonly disable: () => Promise<void>;
  readonly vault: Pick<AutofillVault, "isLocked" | "unlock">;
  readonly autofill: ForAgents;
  readonly tabs: {
    query(filter: { active?: boolean; lastFocusedWindow?: boolean }): Promise<readonly AgentTab[]>;
  };
  readonly page: AgentPage;
  readonly uses: GrantUses;
  readonly audit: Audit;
  /** Marks the toolbar button. */
  readonly onFilled: (tabId: number) => void;
  readonly onError: (error: unknown) => void;
}
/** What the audit trail tells about a request, as far as it is known. */
interface About {
  principal?: string;
  host?: string;
}

const originOf = (url: string | undefined): string | null =>
  url !== undefined && URL.canParse(url) ? new URL(url).origin : null;

export function createAgentFill(options: AgentFillOptions) {
  const { loadCore, now, isEnabled, disable, vault, autofill, tabs, page, uses, audit } = options;
  const { onFilled, onError } = options;
  const { documents, notices } = autofill;
  /** One after the other, because an answer does not say which request it belongs to. */
  const enqueue = createQueue();
  /** Goes up when the user stops all agents, which also ends what is going on. */
  let stops = 0;
  let askedAt = Number.NEGATIVE_INFINITY;

  function askToUnlock(): void {
    if (now() - askedAt < UNLOCK_MS) return;
    askedAt = now();
    void vault.unlock().catch(onError);
  }

  async function findTab(selector: Request["target_tab_selector"]): Promise<AgentTab> {
    const isActive = selector === "active";
    const open = await tabs.query(isActive ? { active: true, lastFocusedWindow: true } : {});
    const fits = (it: AgentTab): boolean => {
      // The audit trail would tell the server what the user visits there.
      if (it.incognito === true) return false;
      if (isActive) return true;
      if ("tab_id" in selector) return it.id === selector.tab_id;
      const origin = originOf(selector.origin);
      return origin !== null && origin !== "null" && originOf(it.url) === origin;
    };
    const [tab, other] = open.filter(fits);
    if (tab?.id === undefined) throw new Refusal("TargetNotFound");
    if (other !== undefined) throw new Refusal("TargetAmbiguous");
    return tab;
  }

  async function run(request: Request, peer: Uint8Array, about: About): Promise<AgentFillResult> {
    const { item_id: itemId, policy } = request;
    const started = stops;
    if (!(await isEnabled())) throw new Refusal("PolicyDenied");
    const core = await loadCore();
    const options = { core, peer, now, priorUses: 0 };
    const grant: Grant = await checkGrant(request, null, options);
    about.principal = grant.principal_id;
    // Only a grant could allow this, and none can say so yet.
    if (policy !== "fill-and-submit") throw new Refusal("PolicyDenied");
    if (await vault.isLocked()) {
      askToUnlock();
      throw new Refusal("VaultLocked");
    }
    const item = await autofill.vault.describe(itemId);
    const target = { itemId, tags: item?.tags ?? [] };
    /** Also checks everything that may have changed since the last time. */
    const check = async (origin?: string) =>
      checkGrant(request, origin === undefined ? target : { ...target, origin }, {
        ...options,
        priorUses: await uses.count(grant.grant_id),
      });
    await check();
    if (item === null) throw new Refusal("FieldsNotFound");
    // Whoever has to type the master password for an item is not asked in the name of an agent.
    if (item.purpose !== "login" || (item.guarded ?? []).length > 0) {
      throw new Refusal("PolicyDenied");
    }

    const tab = await findTab(request.target_tab_selector);
    const tabId = tab.id as number;
    const top = await documents.top(tabId, 2_000);
    if (top === null) throw new Refusal("TargetNotFound");
    const checkOrigin = async ({ sender: { origin } }: FillDocument): Promise<string> => {
      if (origin === null) throw new Refusal("OriginMismatch");
      const { hostname } = new URL(origin);
      // Frames of other sites have nothing to do with the request.
      about.host ??= hostname;
      await check(origin);
      const match = await autofill.vault.match(itemId, origin);
      if (match?.matches !== true) throw new Refusal("OriginMismatch");
      about.host = hostname;
      return origin;
    };
    await checkOrigin(top);
    if (grant.forbid_automation && (await page.isAutomated(top.sender))) {
      throw new Refusal("AutomationControlled");
    }
    const kinds = item.kinds.filter((part) => {
      const field = fieldOf(part);
      return field !== null && request.fields.includes(field);
    });
    if (kinds.length === 0) throw new Refusal("FieldsNotFound");

    const isNoticeUp = await notices.showProven({
      ...{ tabId, view: { type: "agent", agent: grant.principal_id.slice(0, 64) }, follows: true },
      async onResponse({ action }) {
        if (action !== "stop-agent") return undefined;
        stops += 1;
        await disable();
        return { type: "message", text: "agent-stopped" };
      },
    });
    if (isNoticeUp === null) throw new Refusal("NoticeBlocked");

    /** Throws if the user has stopped agents, or does not see any more what is going on. */
    const checkConsent = async () => {
      if (stops !== started || !(await isEnabled())) throw new Refusal("PolicyDenied");
      if (!isNoticeUp()) throw new Refusal("NoticeBlocked");
    };
    /** What the page has now. Only to keep it out of the answer. */
    let values: readonly string[] = [];
    const source = (origin: string): FillVault => ({
      ...autofill.vault,
      async reveal(id, parts) {
        await check(origin);
        await checkConsent();
        await uses.add(grant);
        const revealed = await autofill.vault.reveal(id, parts);
        // Decrypting takes a moment, and nothing has reached the page yet.
        await checkConsent();
        values = [...revealed.values()];
        return revealed;
      },
    });
    /** The first document with fitting fields. Frames have to pass the same checks. */
    let outcome: FillOutcome | null = null;
    let filledIn = top;
    const frames = documents.inTab(tabId).filter(({ sender }) => sender.frameId !== 0);
    for (const document of [top, ...frames]) {
      const origin = await checkOrigin(document).catch((error) => {
        // Most pages have frames of other sites, for example with advertisements.
        const isOther = error instanceof Refusal && error.code === "OriginMismatch";
        if (document === top || !isOther) throw error;
        return null;
      });
      if (origin === null) continue;
      filledIn = document;
      outcome = await autofill.fill({
        ...{ document, itemId, mode: "agent", kinds, source: source(origin) },
      });
      if (values.length > 0 || outcome.status === "cancelled") break;
    }
    if (outcome === null) throw new Refusal("OriginMismatch");
    // Also if the page took only a part of a value or did not answer, because that has to go too.
    const isGone =
      values.length > 0 &&
      (await autofill.withoutSaving(filledIn, () =>
        page.submitAndClear(filledIn.sender, autofill.submitOf(filledIn)),
      ));
    if (outcome.status === "cancelled") throw new Refusal(CANCELLED[outcome.code]);
    const { filled } = outcome;
    if (filled.length === 0) throw new Refusal("FieldsNotFound");
    onFilled(tabId);
    // From before the fill, so the page had no chance to put a value into it.
    const title = tab.title;
    const isEcho = values.some(
      (it) => it !== "" && title?.toLowerCase().includes(it.toLowerCase()),
    );
    return {
      Ok: {
        origin: filledIn.sender.origin as string,
        title: title === undefined || isEcho ? null : title.slice(0, MAX_TITLE),
        filled_field_kinds: [...new Set(filled.flatMap((part) => fieldOf(part) ?? []))],
        submitted: isGone ?? !documents.isOpen(filledIn),
        exposure: "dom-readable",
      },
    };
  }

  async function record(
    request: Request,
    { principal, host }: About,
    isFilled: boolean,
  ): Promise<void> {
    await audit.add({
      ...(principal === undefined ? {} : { principal_id: principal.slice(0, 64) }),
      ...(host === undefined ? {} : { target_host: host }),
      ...(request.pk_ref === "" ? {} : { pk_ref: request.pk_ref.slice(0, 64) }),
      ...{ operation: "browser_fill", decision: isFilled ? "allow" : "deny", timestamp_ms: now() },
    });
    void audit.flush().catch(onError);
  }

  return {
    /** Always answers, and never with a reason that the codes do not have. */
    fill: (request: Request, peer: Uint8Array): Promise<AgentFillResult> =>
      enqueue(async () => {
        const about: About = {};
        let result: AgentFillResult;
        try {
          result = await run(request, peer, about);
        } catch (error) {
          if (!(error instanceof Refusal)) onError(error);
          const isLocked = await vault.isLocked().catch(() => true);
          const other = isLocked ? "VaultLocked" : "PolicyDenied";
          result = { Err: { code: error instanceof Refusal ? error.code : other } };
        }
        await record(request, about, "Ok" in result).catch(onError);
        return result;
      }),
  };
}
