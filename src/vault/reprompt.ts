import { ProtocolError } from "@/src/protocol/errors.ts";
import type { Proof } from "@/src/protocol/messages.ts";

// Items can ask for the master password again before they give away a secret. One answer counts for
// one item and a few minutes, and only in the memory of the background: when the browser suspends
// it or the vault is locked, the user is asked again.

export const VALID_MS = 5 * 60_000;

export interface RepromptOptions {
  /** Throws `AuthenticationFailed` or `TooManyAttempts` if it is not the master password. */
  readonly check: (password: string) => Promise<void>;
  /** When the next attempt is accepted. */
  readonly retryAt: () => Promise<number | null>;
  /** Asks in a window of the extension. Resolves to whether `prove` was successful there. */
  readonly ask: (itemId: string) => Promise<boolean>;
  readonly now: () => number;
}

export function createReprompt({ check, retryAt, ask, now }: RepromptOptions) {
  const confirmed = new Map<string, number>();
  const asking = new Map<string, Promise<boolean>>();
  /** Goes up when the vault is locked, so that an answer from before opens nothing after. */
  let epoch = 0;

  const isConfirmed = (itemId: string): boolean => {
    const at = confirmed.get(itemId);
    // The clock may have been set back.
    return at !== undefined && now() >= at && now() < at + VALID_MS;
  };

  /** Compares a password with that of the open vault. */
  async function prove(password: string): Promise<Proof> {
    const started = epoch;
    try {
      await check(password);
    } catch (error) {
      const code = error instanceof ProtocolError ? error.code : null;
      if (code !== "AuthenticationFailed" && code !== "TooManyAttempts") throw error;
      return { isConfirmed: false, retryAt: await retryAt() };
    }
    if (epoch !== started) throw new ProtocolError("VaultLocked");
    return { isConfirmed: true, retryAt: null };
  }

  async function askFor(itemId: string): Promise<boolean> {
    const started = epoch;
    if (!(await ask(itemId)) || epoch !== started) return false;
    confirmed.set(itemId, now());
    return true;
  }

  return {
    isConfirmed,
    prove,
    /** The user has typed the password in the view of the item. */
    async confirm(itemId: string, password: string): Promise<Proof> {
      const proof = await prove(password);
      if (proof.isConfirmed) confirmed.set(itemId, now());
      return proof;
    },
    /** For a fill. `mayAsk` only if the user has just chosen the item. */
    async verify(itemId: string, mayAsk: boolean): Promise<boolean> {
      if (isConfirmed(itemId)) return true;
      if (!mayAsk) return false;
      const running = asking.get(itemId) ?? askFor(itemId).finally(() => asking.delete(itemId));
      asking.set(itemId, running);
      return running;
    },
    clear(): void {
      epoch++;
      confirmed.clear();
    },
  };
}
export type Reprompt = ReturnType<typeof createReprompt>;
