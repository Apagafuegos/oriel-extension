import { browser } from "wxt/browser";
import { type ErrorCode, ProtocolError } from "@/src/protocol/errors.ts";
import type {
  BroadcastEvent,
  DesktopView,
  MessageType,
  Payload,
  Reply,
  ReplyPayload,
  SessionState,
} from "@/src/protocol/messages.ts";

// How the pages of the extension talk to the background.

export interface Client {
  /** Rejects with a `ProtocolError`, whatever went wrong. */
  send<T extends MessageType>(type: T, payload: Payload<T>): Promise<ReplyPayload<T>>;
  /** Runs when the vault is locked or unlocked. Returns how to stop that. */
  onSessionChanged(listener: (state: SessionState) => void): () => void;
  /** Runs when something about the connection to the desktop app changes. */
  onDesktopChanged(listener: (view: DesktopView) => void): () => void;
}

export const codeOf = (error: unknown): ErrorCode =>
  error instanceof ProtocolError ? error.code : "Internal";

type PayloadOf<T extends BroadcastEvent["type"]> = Extract<BroadcastEvent, { type: T }>["payload"];
/** Listens for one kind of event from the background. Returns how to stop that. */
function listen<T extends BroadcastEvent["type"]>(
  type: T,
  listener: (payload: PayloadOf<T>) => void,
): () => void {
  const receive = (message: BroadcastEvent, sender: { readonly id?: string }) => {
    if (sender.id === browser.runtime.id && message.type === type) {
      listener(message.payload as PayloadOf<T>);
    }
    return undefined;
  };
  browser.runtime.onMessage.addListener(receive);
  return () => browser.runtime.onMessage.removeListener(receive);
}

export const client: Client = {
  async send<T extends MessageType>(type: T, payload: Payload<T>) {
    let reply: Reply<ReplyPayload<T>> | undefined;
    try {
      reply = await browser.runtime.sendMessage({ v: 1, id: crypto.randomUUID(), type, payload });
    } catch {
      // The background is starting again, for example after an update.
      throw new ProtocolError("Internal");
    }
    if (reply?.ok !== true) throw new ProtocolError(reply?.code ?? "Internal");
    return reply.payload;
  },
  onSessionChanged: (listener) => listen("session/changed", listener),
  onDesktopChanged: (listener) => listen("desktop/changed", listener),
};
