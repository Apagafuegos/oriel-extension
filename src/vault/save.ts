import type { FieldKind } from "@/src/protocol/kinds.ts";
import {
  type Candidate,
  type Captured,
  type CompleteCandidate,
  createCandidates,
  isComplete,
} from "./candidates.ts";
import type { FillDocument } from "./fill.ts";
import type { StorageArea } from "./storage.ts";

// Decides whether sent credentials were accepted, and what to offer. Sites do not say whether a
// sign-in worked, but they show the password field again when it did not.

/** How long the page has to go without a password field. */
const SETTLE_MS = 3_000;

const PASSWORDS: readonly FieldKind[] = ["currentPassword", "newPassword"];
const SHAPES: Readonly<Record<Captured["formIntent"], readonly FieldKind[]>> = {
  "sign-in": ["currentPassword"],
  "sign-up": ["newPassword"],
  "change-password": PASSWORDS,
};
type Outcome =
  | "waiting"
  /** The form that was sent is still there, or is there again. */
  | "refused"
  | "accepted"
  /** Another form with a password took its place. */
  | "unclear";

/** Reads the result of a submission from what the tab shows now. `null` when nothing is known. */
export function judge(intent: Captured["formIntent"], kinds: readonly FieldKind[] | null): Outcome {
  if (kinds === null) return "waiting";
  const shown = PASSWORDS.filter((kind) => kinds.includes(kind));
  if (shown.length === 0) return "accepted";
  return shown.join() === SHAPES[intent].join() ? "refused" : "unclear";
}

/** A login of the vault, decrypted for one comparison. */
export interface SavedLogin {
  readonly itemId: string;
  readonly name: string;
  readonly username: string;
  readonly password: string;
}
export type Comparison =
  | { readonly result: "known" }
  | { readonly result: "new" }
  | { readonly result: "changed"; readonly login: SavedLogin };

/** User names are compared without case, passwords exactly. */
export function compareLogins(
  candidate: CompleteCandidate,
  logins: readonly SavedLogin[],
): Comparison {
  const { username, password, previousPassword, formIntent } = candidate;
  const isSame = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const named = username === undefined ? [] : logins.filter((it) => isSame(it.username, username));
  const pool = username === undefined ? logins : named;
  if (pool.some((it) => it.password === password)) return { result: "known" };
  if (username !== undefined) {
    const [login] = named;
    return login === undefined ? { result: "new" } : { result: "changed", login };
  }
  // Without a user name, only the old password tells which login this is.
  const old = logins.filter((it) => it.password === previousPassword);
  const [login, ...others] = formIntent === "change-password" && old.length > 0 ? old : logins;
  return login === undefined || others.length > 0 || formIntent === "sign-up"
    ? { result: "new" }
    : { result: "changed", login };
}

export interface SaveDetectionOptions {
  readonly area: StorageArea;
  readonly now: () => number;
  readonly wakeAt: (name: string, time: number | null) => void;
  readonly isSameSite: (a: string, b: string) => boolean;
  /** Whether the user may want to save anything from an origin. */
  readonly isWanted: (origin: string) => Promise<boolean>;
  readonly documentsIn: (tabId: number) => readonly FillDocument[];
  /** Asks a document to report what it shows. */
  readonly expect: (document: FillDocument) => void;
  /** Makes documents connect that did not have a reason to. */
  readonly wake: (tabId: number) => Promise<boolean>;
  /** The credentials seem to be accepted. */
  readonly onAccepted: (tabId: number, candidate: CompleteCandidate, isUnclear: boolean) => void;
  /** The credentials are deleted, whether somebody has answered or not. */
  readonly onDropped: (tabId: number) => void;
}

export function createSaveDetection(options: SaveDetectionOptions) {
  const { documentsIn, expect, wake, onAccepted, onDropped, isSameSite } = options;
  const candidates = createCandidates({
    ...options,
    onExpired(tabId) {
      forget(tabId);
      onDropped(tabId);
    },
  });
  /** What each document showed last. */
  const reports = new WeakMap<FillDocument["port"], readonly FieldKind[]>();
  /** The document in which the credentials were sent. */
  const sentIn = new Map<number, FillDocument["port"]>();
  const timers = new Map<number, { timer: ReturnType<typeof setTimeout>; outcome: Outcome }>();
  /** Tabs whose candidate has been offered. */
  const offered = new Set<number>();

  function stopTimer(tabId: number): void {
    clearTimeout(timers.get(tabId)?.timer);
    timers.delete(tabId);
  }
  function forget(tabId: number): void {
    stopTimer(tabId);
    sentIn.delete(tabId);
    offered.delete(tabId);
  }
  async function drop(tabId: number): Promise<void> {
    forget(tabId);
    await candidates.delete(tabId);
    onDropped(tabId);
  }

  /** The frame of the form and the page around it. Other frames say nothing about a sign-in. */
  const relevant = (tabId: number, { frameId }: Candidate) =>
    documentsIn(tabId).filter(({ sender }) => sender.frameId === frameId || sender.frameId === 0);

  async function evaluate(tabId: number): Promise<void> {
    const candidate = await candidates.get(tabId);
    if (candidate === undefined || !isComplete(candidate) || offered.has(tabId)) return;
    const documents = relevant(tabId, candidate);
    const known = documents.flatMap(({ port }) => reports.get(port) ?? []);
    const isReported = documents.some(({ port }) => reports.has(port));
    const outcome = judge(candidate.formIntent, isReported ? known : null);
    if (outcome === "refused") {
      stopTimer(tabId);
      // In the same document the answer of the server may still be on its way.
      const isOld = documents.some(({ port }) => port === sentIn.get(tabId) && reports.has(port));
      if (!isOld) await drop(tabId);
      return;
    }
    if (timers.get(tabId)?.outcome === outcome) return;
    stopTimer(tabId);
    if (outcome === "waiting") return;
    const timer = setTimeout(async () => {
      timers.delete(tabId);
      const current = await candidates.get(tabId);
      if (current === undefined || !isComplete(current)) return;
      offered.add(tabId);
      onAccepted(tabId, current, outcome === "unclear");
    }, SETTLE_MS);
    timers.set(tabId, { timer, outcome });
  }

  return {
    sweep: candidates.sweep,
    candidateIn: candidates.get,
    drop,
    /** The user has sent credentials. */
    async submitted(document: FillDocument, captured: Captured): Promise<void> {
      const { tabId, frameId, origin } = document.sender;
      if (origin === null) return;
      stopTimer(tabId);
      offered.delete(tabId);
      sentIn.set(tabId, document.port);
      const kept = await candidates.put(tabId, { ...captured, origin, frameId }, isSameSite);
      if (kept !== undefined) return expect(document);
      forget(tabId);
      onDropped(tabId);
    },
    /** Whether a result is still open in a tab. Its documents are asked what they show then. */
    isWaiting: async (tabId: number) => (await candidates.get(tabId)) !== undefined,
    async shown(document: FillDocument, kinds: readonly FieldKind[]): Promise<void> {
      reports.set(document.port, kinds);
      await evaluate(document.sender.tabId);
    },
    async gone({ sender: { tabId } }: FillDocument): Promise<void> {
      if ((await candidates.get(tabId)) === undefined) return;
      await evaluate(tabId);
      // The page that follows may have no field, and then nothing makes it connect by itself.
      void wake(tabId);
    },
    async clear(): Promise<void> {
      const tabs = new Set([...sentIn.keys(), ...offered]);
      for (const tabId of timers.keys()) stopTimer(tabId);
      sentIn.clear();
      offered.clear();
      await candidates.clear();
      for (const tabId of tabs) onDropped(tabId);
    },
  };
}
