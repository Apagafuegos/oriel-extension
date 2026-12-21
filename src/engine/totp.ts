import type { Countdown, FillOutcome } from "@/src/protocol/messages.ts";

// Handles the time of one-time codes. The codes themselves come from the cryptographic module.
// Runs in the background.

/** A code with less time is not worth typing in. */
export const MIN_LEFT_MS = 3_000;

export interface OneTimeCode extends Countdown {
  readonly code: string;
}
/** The code that is valid at a time in milliseconds. */
export type CodeAt = (time: number) => Promise<OneTimeCode>;
export interface Clock {
  now(): number;
  sleep(milliseconds: number): Promise<void>;
}
export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
};

/** The current code, or the next one as soon as it is valid if the current one is about to end. */
export async function freshCode(codeAt: CodeAt, clock: Clock = systemClock): Promise<OneTimeCode> {
  while (true) {
    const code = await codeAt(clock.now());
    const left = code.validUntil - clock.now();
    if (left >= MIN_LEFT_MS) return code;
    await clock.sleep(Math.max(0, left));
  }
}

export const secondsLeft = ({ validUntil }: Countdown, now: number): number =>
  Math.max(0, Math.ceil((validUntil - now) / 1000));

/** The code goes to the clipboard after a password, unless the page has already got it. */
export const shouldCopyCode = (outcome: FillOutcome, hasCode: boolean, isEnabled: boolean) =>
  isEnabled &&
  hasCode &&
  outcome.status === "done" &&
  outcome.filled.includes("currentPassword") &&
  !outcome.filled.includes("totp");
