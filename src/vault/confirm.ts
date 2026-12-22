import { ProtocolError } from "@/src/protocol/errors.ts";
import type { Proof, Question } from "@/src/protocol/messages.ts";
import type { Handlers } from "@/src/protocol/router.ts";
import { newToken } from "./token.ts";

// Asks in a window of the extension before a value goes to a frame of another site or over an
// insecure connection, for the master password if an item wants that, and before a site gets a
// passkey. No page can cover, move or restyle a window. Anything but a clear yes is a no.

const PATIENCE_MS = 120_000;

export interface ConfirmationsOptions {
  /** Opens `confirm.html` with the id of the question and returns the id of the window. */
  readonly openWindow: (id: string) => Promise<number | undefined>;
  readonly closeWindow: (windowId: number) => Promise<void>;
  /** Checks the master password. */
  readonly prove: (password: string) => Promise<Proof>;
}
interface Pending {
  readonly question: () => Question;
  readonly answer: (allow: boolean) => void;
  windowId?: number | undefined;
}

export function createConfirmations({ openWindow, closeWindow, prove }: ConfirmationsOptions) {
  const pending = new Map<string, Pending>();

  const find = (id: string): Pending => {
    const it = pending.get(id);
    if (it === undefined) throw new ProtocolError("NotFound");
    return it;
  };
  const handlers = {
    "confirm/claim": ({ id }) => find(id).question(),
    "confirm/answer": ({ id, allow }) => {
      const it = find(id);
      // A click is not enough for the others.
      if (allow && !("reasons" in it.question())) throw new ProtocolError("ConfirmationNeeded");
      it.answer(allow);
      return null;
    },
    "confirm/prove": async ({ id, password }) => {
      if (!("item" in find(id).question())) throw new ProtocolError("NotFound");
      const proof = await prove(password);
      // The user may have closed the window meanwhile.
      if (proof.isConfirmed) find(id).answer(true);
      return proof;
    },
  } satisfies Handlers;

  return {
    handlers,
    /** Whether the user is already looking at a question. */
    isBusy: () => pending.size > 0,
    /** `onOpen` gets the name of the question, for those that have handlers of their own. */
    async ask(
      question: Question | (() => Question),
      onOpen?: (id: string, answer: (allow: boolean) => void) => void,
    ): Promise<boolean> {
      // Two questions at once would make the user answer the wrong one.
      for (const it of pending.values()) it.answer(false);
      const id = newToken();
      const isAllowed = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), PATIENCE_MS);
        const it: Pending = {
          question: typeof question === "function" ? question : () => question,
          answer(allow) {
            clearTimeout(timer);
            resolve(allow);
          },
        };
        pending.set(id, it);
        onOpen?.(id, it.answer);
        openWindow(id).then(
          (windowId) => {
            it.windowId = windowId;
            if (windowId === undefined) it.answer(false);
          },
          () => it.answer(false),
        );
      });
      const windowId = pending.get(id)?.windowId;
      pending.delete(id);
      // The page has to be in front again, or its fields do not count as visible.
      if (windowId !== undefined) await closeWindow(windowId).catch(() => {});
      return isAllowed;
    },
    /** The vault was locked. */
    closeAll(): void {
      for (const it of pending.values()) it.answer(false);
    },
    /** The user closed a window. */
    windowClosed(windowId: number): void {
      for (const it of pending.values()) if (it.windowId === windowId) it.answer(false);
    },
  };
}
export type Confirmations = ReturnType<typeof createConfirmations>;
