import { ProtocolError } from "@/src/protocol/errors.ts";
import type { ConfirmQuestion } from "@/src/protocol/messages.ts";
import type { Handlers } from "@/src/protocol/router.ts";
import { newToken } from "./token.ts";

// Asks in a window of the extension before a value goes to a frame of another site or over an
// insecure connection. No page can cover, move or restyle a window. Anything but a clear yes is a no.

const PATIENCE_MS = 120_000;

export interface ConfirmationsOptions {
  /** Opens `confirm.html` with the id of the question and returns the id of the window. */
  readonly openWindow: (id: string) => Promise<number | undefined>;
  readonly closeWindow: (windowId: number) => Promise<void>;
}
interface Pending {
  readonly question: ConfirmQuestion;
  readonly answer: (allow: boolean) => void;
  windowId?: number | undefined;
}

export function createConfirmations({ openWindow, closeWindow }: ConfirmationsOptions) {
  const pending = new Map<string, Pending>();

  const find = (id: string): Pending => {
    const it = pending.get(id);
    if (it === undefined) throw new ProtocolError("NotFound");
    return it;
  };
  const handlers = {
    "confirm/claim": ({ id }) => find(id).question,
    "confirm/answer": ({ id, allow }) => {
      find(id).answer(allow);
      return null;
    },
  } satisfies Handlers;

  return {
    handlers,
    async ask(question: ConfirmQuestion): Promise<boolean> {
      // Two questions at once would make the user answer the wrong one.
      for (const it of pending.values()) it.answer(false);
      const id = newToken();
      const isAllowed = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), PATIENCE_MS);
        const it: Pending = {
          question,
          answer(allow) {
            clearTimeout(timer);
            resolve(allow);
          },
        };
        pending.set(id, it);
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
    /** The user closed a window. */
    windowClosed(windowId: number): void {
      for (const it of pending.values()) if (it.windowId === windowId) it.answer(false);
    },
  };
}
export type Confirmations = ReturnType<typeof createConfirmations>;
