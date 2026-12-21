import type { FieldKind, Part } from "@/src/protocol/kinds.ts";
import type { FillOutcome } from "@/src/protocol/messages.ts";
import type { FillDocument, FillRequest } from "./fill.ts";
import { createTabStore, type StorageArea } from "./storage.ts";

// Finishes a sign-in that a site spreads over several steps. The user chose a login for the first
// step, and that choice covers the password and the code after it: in the same frame of the same
// tab, for the same login, on an origin that it was saved for, for two minutes, once per step.

const VALID_MS = 120_000;
/** A field that is still moving in is tried again. */
const RETRY_MS = 400;
const MAX_ATTEMPTS = 10;

const STEPS = ["currentPassword", "totp"] as const satisfies readonly FieldKind[];
type Step = (typeof STEPS)[number];

interface Continuation {
  readonly itemId: string;
  readonly frameId: number;
  readonly steps: readonly Step[];
  readonly expiresAt: number;
  readonly attempts: number;
}

export interface ContinuationOptions {
  /** `storage.session`. Holds no secret, but has to survive a suspended background. */
  readonly area: StorageArea;
  readonly now: () => number;
  readonly wakeAt: (name: string, time: number | null) => void;
  readonly fill: (request: FillRequest) => Promise<FillOutcome>;
  /** Whether the item was saved for the origin of a document. */
  readonly matches: (itemId: string, document: FillDocument) => Promise<boolean>;
  /** Asks a document to report the steps that it shows. */
  readonly expect: (document: FillDocument) => void;
  readonly onContinued: (document: FillDocument, itemId: string) => void;
}

export function createContinuations(options: ContinuationOptions) {
  const { area, now, wakeAt, fill, matches, expect, onContinued } = options;
  const store = createTabStore<Continuation>({ area, key: "continuations", now, wakeAt });
  /** Tabs with a step in progress. */
  const busy = new Set<number>();

  async function continuationFor(document: FillDocument): Promise<Continuation | undefined> {
    const { tabId, frameId } = document.sender;
    const it = await store.get(tabId);
    if (it?.frameId !== frameId) return undefined;
    if (await matches(it.itemId, document)) return it;
    // The site has sent the user somewhere else. Coming back needs a new choice.
    await store.delete(tabId);
    return undefined;
  }

  return {
    sweep: { name: store.name, run: store.sweep },
    /** The user filled a login. Remembers what may follow. */
    async begin(
      { document, itemId }: FillRequest,
      outcome: FillOutcome,
      itemKinds: readonly Part[],
    ): Promise<void> {
      if (outcome.status !== "done") return;
      const { tabId, frameId } = document.sender;
      const steps = STEPS.filter(
        (step) => itemKinds.includes(step) && !outcome.filled.includes(step),
      );
      const before = await store.get(tabId);
      const isSame = before?.itemId === itemId && before.frameId === frameId;
      if (steps.length === 0 || !(outcome.filled.includes("username") || isSame)) {
        // Any other fill is a new decision, which ends an earlier one.
        await store.delete(tabId);
        return;
      }
      const expiresAt = outcome.filled.includes("username") ? now() + VALID_MS : before?.expiresAt;
      if (expiresAt === undefined) return;
      await store.set(tabId, { itemId, frameId, steps, expiresAt, attempts: 0 });
      expect(document);
    },
    /** Whether a step may follow in a document that has just loaded. */
    isWaiting: async (document: FillDocument) => (await continuationFor(document)) !== undefined,
    isWaitingIn: async (tabId: number) => (await store.get(tabId)) !== undefined,
    /** A document shows these fields now. */
    async shown(document: FillDocument, kinds: readonly FieldKind[]): Promise<void> {
      const { tabId } = document.sender;
      if (busy.has(tabId)) return;
      busy.add(tabId);
      try {
        const it = await continuationFor(document);
        const step = it?.steps.find((wanted) => kinds.includes(wanted));
        if (it === undefined || step === undefined) return;
        // The step counts as used from here on, so that nothing can use it a second time.
        const steps = it.steps.slice(it.steps.indexOf(step) + 1);
        await store.set(tabId, { ...it, steps, attempts: 0 });
        const { itemId } = it;
        const outcome = await fill({ document, itemId, mode: "continuation", kinds: [step] });
        if (outcome.status === "done" && outcome.filled.includes(step)) {
          onContinued(document, itemId);
        } else if (outcome.status === "done" && outcome.failed.length === 0) {
          // Nothing was released, for example because the field is still covered.
          if (it.attempts >= MAX_ATTEMPTS) return;
          await store.set(tabId, { ...it, attempts: it.attempts + 1 });
          setTimeout(() => expect(document), RETRY_MS);
          return;
        }
        if (steps.length === 0) await store.delete(tabId);
      } finally {
        busy.delete(tabId);
      }
    },
    end: (tabId: number) => store.delete(tabId),
    clear: () => store.clear(),
  };
}
