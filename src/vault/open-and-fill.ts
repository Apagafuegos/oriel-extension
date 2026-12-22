import type { FieldKind } from "@/src/protocol/kinds.ts";
import type { FillOutcome } from "@/src/protocol/messages.ts";
import type { Documents } from "./documents.ts";
import type { FillDocument, FillRequest, FillVault } from "./fill.ts";
import { createTabStore, type StorageArea } from "./storage.ts";

// "Open and fill" in the launcher of the desktop app. The user chose a login there, and that choice
// covers one fill: in the tab that is opened for it, on a site that the login was saved for, within
// a minute. The desktop app sends no secret, and the target is checked like for any other fill.

const VALID_MS = 60_000;
/** A field that is still moving in is tried again. */
const RETRY_MS = 400;
const MAX_ATTEMPTS = 10;
/** Any of these can be the first step of a sign-in. */
const FIRST_STEPS: readonly FieldKind[] = ["username", "email", "phone", "currentPassword"];

interface Waiting {
  readonly itemId: string;
  readonly expiresAt: number;
  readonly attempts: number;
}
export interface OpenRequest {
  readonly itemId: string;
  readonly uri: string;
  /** Milliseconds since 1970. */
  readonly expiresAt: number;
}

export interface OpenAndFillOptions {
  /** `storage.session`. Holds no secret, but has to survive a suspended background. */
  readonly area: StorageArea;
  readonly now: () => number;
  readonly wakeAt: (name: string, time: number | null) => void;
  readonly vault: Pick<FillVault, "describe" | "match"> & {
    isLocked(): Promise<boolean>;
    unlock(): Promise<boolean>;
  };
  readonly documents: Pick<Documents, "top" | "inTab">;
  /** Opens a tab in front of the user. */
  readonly openTab: (url: string) => Promise<number | undefined>;
  /** Fills, and tells the user about problems unless `isRetried` says that it goes on. */
  readonly fill: (
    request: FillRequest,
    isRetried: (outcome: FillOutcome) => boolean,
  ) => Promise<unknown>;
  /** Asks a document to report the steps that it shows. */
  readonly expect: (document: FillDocument) => void;
  readonly onRefused: (tabId: number, code: "OriginMismatch" | "NotFound") => Promise<void>;
}

function webAddress(uri: string): string | null {
  const text = uri.includes("://") ? uri : `https://${uri}`;
  if (!URL.canParse(text)) return null;
  const { protocol, href } = new URL(text);
  return protocol === "https:" || protocol === "http:" ? href : null;
}

export function createOpenAndFill(options: OpenAndFillOptions) {
  const { area, now, wakeAt, vault, documents, openTab, fill, expect, onRefused } = options;
  const store = createTabStore<Waiting>({ area, key: "open-and-fill", now, wakeAt });

  /** Only one caller gets it, so that nothing is filled twice. */
  async function take(tabId: number): Promise<Waiting | undefined> {
    let taken: Waiting | undefined;
    await store.update(tabId, async (before) => {
      taken = before;
      return undefined;
    });
    return taken;
  }

  /** Whether a document may still get the login. The wrong site ends it for good. */
  async function isWaiting({ sender }: FillDocument): Promise<boolean> {
    const { tabId, frameId, origin, topOrigin } = sender;
    const it = await store.get(tabId);
    // Nothing is known about the item before the user has unlocked.
    if (it === undefined || (await vault.isLocked())) return false;
    // The site that the user sees decides. A frame gets its own check when it is filled.
    const site = frameId === 0 ? origin : topOrigin;
    if (site === null && frameId !== 0) return false;
    const isKnown = (await vault.describe(it.itemId)) !== null;
    const match = isKnown && site !== null ? await vault.match(it.itemId, site) : null;
    if (match?.matches === true) return true;
    if (await take(tabId)) await onRefused(tabId, isKnown ? "OriginMismatch" : "NotFound");
    return false;
  }

  return {
    sweep: { name: store.name, run: store.sweep },
    isWaiting,
    isWaitingIn: async (tabId: number) => (await store.get(tabId)) !== undefined,
    async open(request: OpenRequest): Promise<void> {
      const { itemId, uri } = request;
      const expiresAt = Math.min(request.expiresAt, now() + VALID_MS);
      const url = webAddress(uri);
      if (url === null || expiresAt <= now()) return;
      const tabId = await openTab(url);
      if (tabId === undefined) return;
      await store.set(tabId, { itemId, expiresAt, attempts: 0 });
      if ((await vault.isLocked()) && !(await vault.unlock())) return store.delete(tabId);
      // The page may have loaded before it was known what it is for.
      await documents.top(tabId);
      for (const document of documents.inTab(tabId)) {
        if (await isWaiting(document)) expect(document);
      }
    },
    /** A document shows these fields now. */
    async shown(document: FillDocument, kinds: readonly FieldKind[]): Promise<void> {
      const { tabId } = document.sender;
      if (!kinds.some((kind) => FIRST_STEPS.includes(kind)) || !(await isWaiting(document))) return;
      const it = await take(tabId);
      if (it === undefined) return;
      let isOver = true;
      let isBlocked = false;
      await fill({ document, itemId: it.itemId, mode: "user" }, (outcome) => {
        if (outcome.status !== "done") return false;
        const { filled, skipped, failed } = outcome;
        const isUntouched = filled.length === 0 && failed.length === 0;
        // Asking the user again would not change their mind.
        const isRefused = skipped.some(({ reason }) => reason === "NotVerified");
        isBlocked = skipped.length > 0;
        // Without a fitting form, the user may still go to the page that has it.
        isOver = !isUntouched || isRefused || (isBlocked && it.attempts >= MAX_ATTEMPTS);
        return !isOver;
      });
      if (isOver) return;
      await store.set(tabId, { ...it, attempts: it.attempts + (isBlocked ? 1 : 0) });
      if (isBlocked) setTimeout(() => expect(document), RETRY_MS);
    },
    end: (tabId: number) => store.delete(tabId),
    clear: () => store.clear(),
  };
}
