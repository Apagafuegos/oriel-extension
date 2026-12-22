import { browser } from "wxt/browser";
import { type ErrorCode, ProtocolError } from "@/src/protocol/errors.ts";
import type {
  BroadcastEvent,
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
}

export const codeOf = (error: unknown): ErrorCode =>
  error instanceof ProtocolError ? error.code : "Internal";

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
  onSessionChanged(listener) {
    const receive = (message: BroadcastEvent, sender: { readonly id?: string }) => {
      if (sender.id === browser.runtime.id && message.type === "session/changed") {
        listener(message.payload);
      }
      return undefined;
    };
    browser.runtime.onMessage.addListener(receive);
    return () => browser.runtime.onMessage.removeListener(receive);
  },
};
