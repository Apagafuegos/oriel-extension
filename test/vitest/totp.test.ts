import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CodeAt, freshCode, secondsLeft, shouldCopyCode } from "../../src/engine/totp.ts";
import type { FillOutcome } from "../../src/protocol/messages.ts";
import { createBackground, settle } from "./support/background.ts";

const PERIOD = 30_000;
/** The code names its period. */
const codeAt: CodeAt = async (time) => {
  const counter = Math.floor(time / PERIOD);
  return { code: `code ${counter}`, validUntil: (counter + 1) * PERIOD, periodSeconds: 30 };
};
const clockAt = (time: number) => {
  const slept: number[] = [];
  let now = time;
  return {
    slept,
    now: () => now,
    sleep: async (milliseconds: number) => {
      slept.push(milliseconds);
      now += milliseconds;
    },
  };
};

describe("freshCode", () => {
  it.each([
    [0, "code 0", []],
    [27_000, "code 0", []],
    [27_001, "code 1", [2_999]],
    [29_999, "code 1", [1]],
  ])("at %d ms gives %s", async (time, expected, slept) => {
    const clock = clockAt(time);
    expect((await freshCode(codeAt, clock)).code).toBe(expected);
    expect(clock.slept).toEqual(slept);
  });

  it("asks again when the computer slept while it waited", async () => {
    const clock = clockAt(28_000);
    const sleep = async () => {
      await clock.sleep(PERIOD * 5 - 1_500);
    };
    // Wakes up shortly before the end of another period.
    const { code, validUntil } = await freshCode(codeAt, {
      now: clock.now,
      sleep: clock.slept.length === 0 ? sleep : clock.sleep,
    });
    expect(validUntil - clock.now()).toBeGreaterThanOrEqual(3_000);
    expect(code).toBe(`code ${Math.floor(clock.now() / PERIOD)}`);
  });
});

it("counts down whole seconds and stops at zero", () => {
  expect(
    [0, 1, 29_000, 30_000, 99_000].map((now) =>
      secondsLeft({ validUntil: PERIOD, periodSeconds: 30 }, now),
    ),
  ).toEqual([30, 30, 1, 0, 0]);
});

describe("shouldCopyCode", () => {
  const done = (...filled: ("currentPassword" | "totp" | "username")[]): FillOutcome => ({
    ...{ status: "done", filled, skipped: [], failed: [] },
  });
  it.each([
    ["after a password", done("currentPassword"), true, true, true],
    ["not when it is turned off", done("currentPassword"), true, false, false],
    ["not without a code", done("currentPassword"), false, true, false],
    ["not when the page has it", done("currentPassword", "totp"), true, true, false],
    ["not after the first step", done("username"), true, true, false],
    ["not after nothing", { status: "cancelled", code: "NotFound" } as const, true, true, false],
  ])("%s", (_, outcome, hasCode, isEnabled, expected) =>
    expect(shouldCopyCode(outcome, hasCode, isEnabled)).toBe(expected),
  );
});

describe("filling a code", () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }));
  afterEach(() => void vi.useRealTimers());

  it("waits for the next code when the current one is about to end", async () => {
    vi.setSystemTime(28_500);
    const background = createBackground({});
    const page = await background.page({ fields: ["totp"] });
    const [document] = background.autofill.documents.all();
    if (document === undefined) throw new Error("Not connected");
    void background.autofill.fill({ document, itemId: "a", mode: "user" });
    await settle(1_400);
    expect(page.values.size).toBe(0);
    await settle(200);
    expect(page.values.get("totp")).toBe("123456");
  });

  it("copies the code after the password if the user wants that, but never tells the page", async () => {
    const copied: string[] = [];
    const background = createBackground({ copy: async (text) => void copied.push(text) });
    background.settings.copyTotpAfterFill = true;
    const page = await background.page({ fields: ["username", "currentPassword"] });
    await background.choose();
    expect(copied).toEqual(["123456"]);
    expect(JSON.stringify(page.received)).not.toContain("123456");
  });
});
