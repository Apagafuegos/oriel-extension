import type { Payload } from "@/src/protocol/messages.ts";
import { createTabStore, type StorageArea } from "./storage.ts";

// Credentials that a user has just sent and may want to save. They are readable, so they stay only
// as long as somebody can still decide: until they are saved or dismissed, the vault is locked, the
// tab is closed, or two minutes have passed.

export const KEEP_MS = 120_000;

export type Captured = Payload<"save/candidate">;
export interface Candidate extends Captured {
  /** Reported by the browser, not by the page. */
  readonly origin: string;
  readonly frameId: number;
  readonly expiresAt: number;
}
export type CompleteCandidate = Candidate & { readonly password: string };
export const isComplete = (candidate: Candidate): candidate is CompleteCandidate =>
  candidate.password !== undefined;

export interface CandidatesOptions {
  /** `storage.session`. Never any other area, which would write to the disk. */
  readonly area: StorageArea;
  readonly now: () => number;
  readonly wakeAt: (name: string, time: number | null) => void;
  readonly onExpired: (tabId: number) => void;
  /** Whether the user may want to save anything from an origin. */
  readonly isWanted: (origin: string) => Promise<boolean>;
}

export function createCandidates({ area, now, wakeAt, onExpired, isWanted }: CandidatesOptions) {
  const store = createTabStore<Candidate>({
    ...{ area, key: "saveCandidates", now, wakeAt },
    onExpired,
  });
  return {
    sweep: { name: store.name, run: store.sweep },
    get: store.get,
    delete: store.delete,
    clear: store.clear,
    /**
     * Keeps the latest credentials of a tab, unless nobody wants them. `isSameSite` compares two
     * origins. A fast page is gone and replaced while this runs, and both events ask for the result.
     */
    put(
      tabId: number,
      captured: Omit<Candidate, "expiresAt">,
      isSameSite: (a: string, b: string) => boolean,
    ): Promise<Candidate | undefined> {
      return store.update(tabId, async (before) => {
        if (!(await isWanted(captured.origin))) return undefined;
        // A password step seldom repeats the user name from the step before it.
        const username =
          captured.username ??
          (before !== undefined && isSameSite(before.origin, captured.origin)
            ? before.username
            : undefined);
        return {
          ...captured,
          ...(username === undefined ? {} : { username }),
          expiresAt: now() + KEEP_MS,
        };
      });
    },
  };
}
