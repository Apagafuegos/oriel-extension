import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SessionState } from "@/src/protocol/messages.ts";
import { type BadgeOptions, createBadge, lookOf } from "@/src/vault/badge.ts";
import { badgeTexts } from "@/src/vault/badge-texts.ts";

const TEXTS = badgeTexts("en-US");
const UNLOCKED: SessionState = {
  ...{ status: "unlocked", mode: "full", offline: false, signInNeeded: false, retryAt: null },
};
const LOCKED: SessionState = { ...UNLOCKED, status: "locked" };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** Two tabs in front, 1 and 3, and one behind them. */
function setUp(options: Partial<BadgeOptions> = {}) {
  let state = UNLOCKED;
  const shown = new Map<number | "all", { text?: string; title?: string; color?: unknown }>();
  const set = async ({ tabId, ...rest }: { tabId?: number }) => {
    shown.set(tabId ?? "all", { ...shown.get(tabId ?? "all"), ...rest });
  };
  const onError = vi.fn();
  const count = vi.fn(async (tabId: number): Promise<number | null> => tabId);
  const badge = createBadge({
    action: {
      ...{ setBadgeText: set, setBadgeBackgroundColor: set, setTitle: set },
    } as unknown as BadgeOptions["action"],
    tabs: { query: async () => [1, 2, 3].map((id) => ({ id, active: id !== 2 })) },
    ...{ state: async () => state, count, texts: TEXTS, onError },
    ...options,
  });
  return {
    ...{ badge, count, onError, shown },
    become: (next: SessionState) => {
      state = next;
    },
    texts: () => [1, 2, 3].map((id) => shown.get(id)?.text),
    settle: () => vi.advanceTimersByTimeAsync(0),
  };
}

it.each([
  ["signed out", { status: "signed-out" }, null, "", "Password Keeper"],
  ["locked", { status: "locked", offline: true }, 3, "–", TEXTS.locked],
  ["no login", {}, 0, "", "Password Keeper"],
  ["logins", {}, 2, "2", "Logins for this website: 2"],
  ["many logins", {}, 100, "99+", "Logins for this website: 100"],
  ["offline", { offline: true }, 0, "!", TEXTS.offline],
  [
    "offline with logins",
    { offline: true },
    2,
    "2",
    `Logins for this website: 2\n${TEXTS.offline}`,
  ],
  ["on click only", { mode: "minimal" }, null, "", TEXTS.minimal],
] as const)("shows %s", (_, change, count, text, title) => {
  expect(lookOf({ ...UNLOCKED, ...change }, count, TEXTS)).toMatchObject({ text, title });
});

it("has texts in every language, and English for the others", () => {
  expect(badgeTexts("pt-BR").locked).toContain("bloqueado");
  expect(badgeTexts("xx")).toBe(TEXTS);
  expect(badgeTexts("constructor")).toBe(TEXTS);
});

it("counts only for the tabs in front", async () => {
  const { badge, count, texts, settle } = setUp();
  badge.refresh();
  await settle();
  expect(texts()).toEqual(["1", "", "3"]);
  expect(count.mock.calls.flat().sort()).toEqual([1, 3]);
});

it("removes every number when the vault is locked, and counts nothing", async () => {
  const { badge, count, texts, become, shown, settle } = setUp();
  badge.refresh();
  await settle();
  count.mockClear();
  become(LOCKED);
  badge.refresh();
  await settle();
  expect(texts()).toEqual(["–", "–", "–"]);
  expect(shown.get("all")?.text).toBe("–");
  expect(count).not.toHaveBeenCalled();
});

it("drops a number that was counted before the vault was locked", async () => {
  const answers: ((count: number) => void)[] = [];
  const count = () => new Promise<number>((resolve) => answers.push(resolve));
  const { badge, texts, become, settle } = setUp({ count });
  badge.update(1);
  await settle();
  become(LOCKED);
  answers[0]?.(5);
  await settle();
  expect(texts()[0]).toBe("–");
});

it("keeps the newest number when an older one arrives late", async () => {
  const answers: ((count: number) => void)[] = [];
  const count = () => new Promise<number>((resolve) => answers.push(resolve));
  const { badge, texts, settle } = setUp({ count });
  badge.update(1);
  await settle();
  badge.update(1);
  await settle();
  answers[1]?.(2);
  await settle();
  answers[0]?.(9);
  await settle();
  expect(texts()[0]).toBe("2");
});

it("does without a number that cannot be found out, and without a tab that is gone", async () => {
  const { badge, onError, texts, settle } = setUp({
    count: async () => {
      throw new Error("VaultLocked");
    },
  });
  badge.update(1);
  await settle();
  expect(texts()[0]).toBe("");
  const gone = async ({ tabId }: { tabId?: number }) => {
    if (tabId !== undefined) throw new Error("No tab with id");
  };
  const other = setUp({
    action: {
      ...{ setBadgeText: gone, setBadgeBackgroundColor: gone, setTitle: gone },
    } as unknown as BadgeOptions["action"],
  });
  other.badge.refresh();
  await settle();
  expect([...onError.mock.calls, ...other.onError.mock.calls]).toEqual([]);
});

it("shows many changes together", async () => {
  const { badge, count, texts } = setUp();
  for (let change = 0; change < 5; change++) badge.refreshSoon();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(texts()).toEqual(["1", "", "3"]);
  expect(count).toHaveBeenCalledTimes(2);
  badge.refreshSoon();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(count).toHaveBeenCalledTimes(4);
});

it("says for a while that an agent has filled something", async () => {
  const { badge, texts, shown, settle } = setUp();
  badge.markAgent(1);
  await settle();
  expect(texts()[0]).toBe("AI");
  expect(shown.get(1)?.title).toBe(TEXTS.agent);
  badge.update(1);
  await settle();
  expect(texts()[0]).toBe("AI");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(texts()[0]).toBe("1");
});
