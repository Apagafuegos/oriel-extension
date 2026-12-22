import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ErrorCode, ProtocolError } from "@/src/protocol/errors.ts";
import type { ItemQuestion } from "@/src/protocol/messages.ts";
import { createConfirmations } from "@/src/vault/confirm.ts";
import { createReprompt, VALID_MS } from "@/src/vault/reprompt.ts";
import { createBackground, settle } from "./support/background.ts";

beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => void vi.useRealTimers());

const RIGHT = "correct horse";

/** The real parts together. The test plays the window. */
function setUp() {
  let failure: ErrorCode = "AuthenticationFailed";
  let retryAt: number | null = null;
  const opened: string[] = [];
  const closed: number[] = [];
  const check = vi.fn(async (password: string) => {
    if (password !== RIGHT) throw new ProtocolError(failure);
  });
  const confirmations = createConfirmations({
    openWindow: async (id) => opened.push(id),
    closeWindow: async (windowId) => void closed.push(windowId),
    prove: (password) => reprompt.prove(password),
  });
  const reprompt = createReprompt({
    ...{ check, now: () => Date.now(), retryAt: async () => retryAt },
    ask: (itemId) => confirmations.ask({ item: `name of ${itemId}` }),
  });
  const prove = (password: string) =>
    confirmations.handlers["confirm/prove"]({ id: opened.at(-1) ?? "", password });
  return {
    ...{ reprompt, confirmations, check, opened, closed, prove },
    fail(code: ErrorCode, until: number | null = null) {
      failure = code;
      retryAt = until;
    },
  };
}

describe("reprompt: in the view of an item", () => {
  it("counts for this item only, and for a while", async () => {
    const { reprompt } = setUp();
    expect(reprompt.isConfirmed("a")).toBe(false);
    expect(await reprompt.confirm("a", RIGHT)).toEqual({ isConfirmed: true, retryAt: null });
    expect([reprompt.isConfirmed("a"), reprompt.isConfirmed("b")]).toEqual([true, false]);
    vi.advanceTimersByTime(VALID_MS - 1);
    expect(reprompt.isConfirmed("a")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(reprompt.isConfirmed("a")).toBe(false);
  });

  it("ends when the clock is set back", async () => {
    const { reprompt } = setUp();
    await reprompt.confirm("a", RIGHT);
    vi.setSystemTime(1);
    expect(reprompt.isConfirmed("a")).toBe(false);
  });

  it("opens nothing with a wrong password, and tells how long to wait", async () => {
    const { reprompt, fail } = setUp();
    expect(await reprompt.confirm("a", "wrong")).toEqual({ isConfirmed: false, retryAt: null });
    fail("TooManyAttempts", 5);
    expect(await reprompt.confirm("a", "wrong")).toEqual({ isConfirmed: false, retryAt: 5 });
    fail("VaultLocked");
    await expect(reprompt.confirm("a", "wrong")).rejects.toMatchObject({ code: "VaultLocked" });
    expect(reprompt.isConfirmed("a")).toBe(false);
  });

  it("ends when the vault is locked, also for a password that is being checked", async () => {
    const { reprompt, check } = setUp();
    await reprompt.confirm("a", RIGHT);
    reprompt.clear();
    expect(reprompt.isConfirmed("a")).toBe(false);
    let finish = () => {};
    check.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const late = reprompt.confirm("a", RIGHT);
    const result = expect(late).rejects.toMatchObject({ code: "VaultLocked" });
    reprompt.clear();
    finish();
    await result;
    expect(reprompt.isConfirmed("a")).toBe(false);
  });
});

describe("reprompt: in a window", () => {
  it("asks until the password is right, and not again after that", async () => {
    const { reprompt, confirmations, opened, closed, prove } = setUp();
    const verified = reprompt.verify("a", true);
    await settle();
    const [id = ""] = opened;
    const question = confirmations.handlers["confirm/claim"]({ id }) as ItemQuestion;
    expect(question).toEqual({ item: "name of a" });
    expect(await prove("wrong")).toMatchObject({ isConfirmed: false });
    expect(closed).toEqual([]);
    expect(await prove(RIGHT)).toMatchObject({ isConfirmed: true });
    expect(await verified).toBe(true);
    expect(closed).toEqual([1]);
    expect(await reprompt.verify("a", true)).toBe(true);
    // Later steps of the same sign-in need no window either.
    expect(await reprompt.verify("a", false)).toBe(true);
    expect(opened).toHaveLength(1);
  });

  it("does not take a click for an answer", async () => {
    const { reprompt, confirmations, opened } = setUp();
    const verified = reprompt.verify("a", true);
    await settle();
    const [id = ""] = opened;
    const answer = confirmations.handlers["confirm/answer"];
    expect(() => answer({ id, allow: true })).toThrow("ConfirmationNeeded");
    answer({ id, allow: false });
    expect(await verified).toBe(false);
    expect(reprompt.isConfirmed("a")).toBe(false);
  });

  it("does not answer another question with the password", async () => {
    const { confirmations, prove, check } = setUp();
    const site = { origin: "https://a.test", topOrigin: "https://b.test" };
    const asked = confirmations.ask({ reasons: ["cross-site"], ...site });
    await settle();
    await expect(prove(RIGHT)).rejects.toMatchObject({ code: "NotFound" });
    expect(check).not.toHaveBeenCalled();
    confirmations.closeAll();
    expect(await asked).toBe(false);
  });

  it("opens no window without a choice of the user, and one for several requests", async () => {
    const { reprompt, opened, prove } = setUp();
    expect(await reprompt.verify("a", false)).toBe(false);
    expect(opened).toEqual([]);
    const both = [reprompt.verify("a", true), reprompt.verify("a", true)];
    await settle();
    expect(opened).toHaveLength(1);
    await prove(RIGHT);
    expect(await Promise.all(both)).toEqual([true, true]);
  });

  it("is over when the vault is locked", async () => {
    const { reprompt, confirmations, prove } = setUp();
    const verified = reprompt.verify("a", true);
    await settle();
    reprompt.clear();
    confirmations.closeAll();
    expect(await verified).toBe(false);
    await expect(prove(RIGHT)).rejects.toMatchObject({ code: "NotFound" });
    expect(reprompt.isConfirmed("a")).toBe(false);
  });
});

describe("reprompt: filling", () => {
  const PROTECTED = { guarded: ["currentPassword", "totp"] } as const;

  it("fills the secrets only after a yes", async () => {
    for (const answer of [true, false]) {
      const verify = vi.fn(async () => answer);
      const background = createBackground({ ...PROTECTED, verify });
      const page = await background.page({ fields: ["username", "currentPassword"] });
      const outcome = await background.choose();
      expect(verify.mock.calls).toEqual([["a", true]]);
      expect(outcome).toMatchObject({
        filled: answer ? ["username", "currentPassword"] : ["username"],
        skipped: answer ? [] : [{ kind: "currentPassword", reason: "NotVerified" }],
      });
      expect(page.values.has("currentPassword")).toBe(answer);
      expect(background.revealed.includes("currentPassword")).toBe(answer);
    }
  });

  it("does not ask for the next step of a sign-in", async () => {
    const verify = vi.fn(async (_: string, mayAsk: boolean) => mayAsk);
    const background = createBackground({ ...PROTECTED, verify });
    const page = await background.page({ fields: ["username"] });
    await background.choose();
    expect(verify).not.toHaveBeenCalled();
    await page.shows("currentPassword");
    expect(verify.mock.calls[0]).toEqual(["a", false]);
    expect(page.values.has("currentPassword")).toBe(false);
  });

  it("does not copy the code of an item that was not confirmed", async () => {
    const copy = vi.fn(async () => {});
    const background = createBackground({ ...PROTECTED, copy, verify: async () => false });
    background.settings.copyTotpAfterFill = true;
    await background.page({ fields: ["username", "currentPassword"] });
    await background.choose();
    expect(copy).not.toHaveBeenCalled();
  });
});
