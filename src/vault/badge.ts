import { color as tokens } from "@pk/design-tokens";
import type { Browser, browser } from "wxt/browser";
import type { SessionState } from "@/src/protocol/messages.ts";
import type { BadgeTexts } from "./badge-texts.ts";

// What the toolbar button shows: the number of logins for the page, or why there is none. Only the
// tab in front of each window gets a number, because nobody sees the others.

const NAME = "Password Keeper";
/** The badge has room for about three characters. */
const MAX_COUNT = 99;
/** Many changes at once, for example while syncing, are shown together. */
const SOON_MS = 1_000;
/** How long a tab says that an agent has filled something there. */
const AGENT_MS = 10_000;
// The badge looks the same in both themes, because the browser draws it on its own toolbar.
const { action: ACTION, text: TEXT, status: STATUS } = tokens.light;
const COLORS = {
  ...{ count: ACTION.primary.bg, locked: TEXT.muted, offline: STATUS.warning.fg },
};

export interface Look {
  readonly text: string;
  readonly title: string;
  readonly color: string;
}
/** `count` is `null` where the extension does not know the page. */
export function lookOf(
  { status, mode, offline }: Pick<SessionState, "status" | "mode" | "offline">,
  count: number | null,
  texts: BadgeTexts,
): Look {
  if (status === "signed-out") return { text: "", title: NAME, color: COLORS.count };
  if (status === "locked") return { text: "–", title: texts.locked, color: COLORS.locked };
  const found = count ?? 0;
  const lines = [
    ...(found > 0 ? [texts.count.replace("{count}", String(found))] : []),
    ...(offline ? [texts.offline] : []),
    ...(mode === "minimal" ? [texts.minimal] : []),
  ];
  return {
    // A number is more useful than the hint that it may be out of date.
    text: found > MAX_COUNT ? `${MAX_COUNT}+` : found > 0 ? String(found) : offline ? "!" : "",
    title: lines.length > 0 ? lines.join("\n") : NAME,
    color: offline ? COLORS.offline : COLORS.count,
  };
}

export interface BadgeOptions {
  readonly action: Pick<
    typeof browser.action,
    "setBadgeText" | "setBadgeBackgroundColor" | "setTitle"
  >;
  readonly tabs: {
    query(filter: { active?: boolean }): Promise<Pick<Browser.tabs.Tab, "id" | "active">[]>;
  };
  readonly state: () => Promise<SessionState>;
  /** Logins for the page in a tab. `null` if the browser does not tell the address. */
  readonly count: (tabId: number) => Promise<number | null>;
  readonly texts: BadgeTexts;
  readonly onError: (error: unknown) => void;
}

export function createBadge({ action, tabs, state, count, texts, onError }: BadgeOptions) {
  /** The newest work per tab, so that a slow count cannot replace what came after it. */
  const versions = new Map<number, number>();
  let isWaiting = false;
  /** Tabs in which an agent has just filled something. */
  const agents = new Map<number, ReturnType<typeof setTimeout>>();

  async function show({ text, title, color }: Look, tabId?: number): Promise<void> {
    const where = tabId === undefined ? {} : { tabId };
    await Promise.all([
      action.setBadgeText({ ...where, text }),
      action.setBadgeBackgroundColor({ ...where, color }),
      action.setTitle({ ...where, title }),
    ]);
  }

  async function update(tabId: number, isInFront = true): Promise<void> {
    const version = (versions.get(tabId) ?? 0) + 1;
    versions.set(tabId, version);
    const before = await state();
    const isKnown = isInFront && before.status === "unlocked";
    const found = isKnown ? await count(tabId).catch(() => null) : null;
    // The vault may have been locked while the logins were counted.
    const now = isKnown ? await state() : before;
    if (versions.get(tabId) !== version) return;
    // The tab may be gone by now.
    const look = agents.has(tabId)
      ? { text: "AI", title: texts.agent, color: COLORS.offline }
      : lookOf(now, found, texts);
    await show(look, tabId).catch(() => {});
  }

  /** After a change that concerns every tab. */
  async function refresh(): Promise<void> {
    await show(lookOf(await state(), null, texts));
    const open = await tabs.query({});
    await Promise.all(open.map(({ id, active }) => id !== undefined && update(id, active)));
  }

  return {
    update: (tabId: number): void => void update(tabId).catch(onError),
    refresh: (): void => void refresh().catch(onError),
    /** After a change of the items. */
    refreshSoon(): void {
      if (isWaiting) return;
      isWaiting = true;
      setTimeout(() => {
        isWaiting = false;
        void refresh().catch(onError);
      }, SOON_MS);
    },
    /** Says for a while that an agent has filled something in a tab. */
    markAgent(tabId: number): void {
      clearTimeout(agents.get(tabId));
      const end = () => {
        agents.delete(tabId);
        // The tab may be closed, or the user may have gone to another one.
        void refresh().catch(onError);
      };
      agents.set(tabId, setTimeout(end, AGENT_MS));
      void update(tabId).catch(onError);
    },
    closed: (tabId: number): void => void versions.delete(tabId),
  };
}
export type Badge = ReturnType<typeof createBadge>;
