import * as v from "valibot";
import { type ErrorCode, ProtocolError } from "./errors.ts";
import {
  envelopeSchema,
  MESSAGES,
  type MessageType,
  type Payload,
  PROTOCOL_VERSION,
  type Reply,
  type ReplyPayload,
  type SendersOf,
} from "./messages.ts";
import {
  type BrowserSender,
  type ContentSender,
  type ExtensionIdentity,
  type FrameClass,
  type FrameSender,
  identifySender,
  type PageSender,
  type Sender,
  type SenderClass,
} from "./sender.ts";

/** The part of `runtime.Port` that the background needs. */
export interface ClientPort {
  readonly sender?: BrowserSender | undefined;
  postMessage(message: unknown): void;
  disconnect(): void;
  readonly onMessage: { addListener(listener: (message: unknown) => void): void };
  /** The document or the frame is gone. */
  readonly onDisconnect: { addListener(listener: () => void): void };
}

type ContextOf<C extends SenderClass> = C extends "content"
  ? { readonly sender: ContentSender; readonly port: ClientPort }
  : C extends FrameClass
    ? { readonly sender: FrameSender & { readonly class: C }; readonly port: ClientPort }
    : { readonly sender: PageSender };

export type Handlers = {
  readonly [T in MessageType]?: (
    payload: Payload<T>,
    context: ContextOf<SendersOf<T>>,
  ) => ReplyPayload<T> | Promise<ReplyPayload<T>>;
};

/** Safe to log. Holds nothing that the sender wrote, except the name of a known message. */
export interface Rejection {
  readonly code: ErrorCode;
  readonly type: MessageType | null;
  readonly senderClass: SenderClass | null;
}

export interface RouterOptions {
  readonly extension: ExtensionIdentity;
  readonly handlers: Handlers;
  readonly onRejected: (rejection: Rejection) => void;
}

const MAX_CHARACTERS = 256 * 1024;
/** The largest valid message, a passkey creation that excludes 64 credentials, has about 900. */
const MAX_VALUES = 2048;

/** Bounds the size before any schema runs. Also ends on cyclic data, which Firefox can deliver. */
function isTooLarge(message: unknown): boolean {
  const pending = [message];
  let characters = 0;
  for (let count = 0; pending.length > 0; count++) {
    if (count + pending.length > MAX_VALUES) return true;
    const value = pending.pop();
    if (typeof value === "string") {
      characters += value.length;
    } else if (typeof value === "object" && value !== null) {
      for (const [key, child] of Object.entries(value)) {
        characters += key.length;
        pending.push(child);
        if (pending.length > MAX_VALUES) return true;
      }
    }
    if (characters > MAX_CHARACTERS) return true;
  }
  return false;
}

const isMessageType = (type: string): type is MessageType => Object.hasOwn(MESSAGES, type);
const PAGE_CLASSES: readonly SenderClass[] = ["popup", "sidepanel", "options", "confirm"];
const isPage = (sender: Sender): sender is PageSender => PAGE_CLASSES.includes(sender.class);

/**
 * Single entry for messages to the background. Checks run in a fixed order: sender, size,
 * envelope, message type, sender class, payload. A handler runs only after all of them.
 */
export function createRouter({ extension, handlers, onRejected }: RouterOptions) {
  async function dispatch(
    message: unknown,
    sender: Sender | null,
    port?: ClientPort,
  ): Promise<Reply<unknown>> {
    let id = "";
    let type: MessageType | null = null;
    try {
      if (sender === null || isPage(sender) !== (port === undefined)) {
        throw new ProtocolError("Unauthorized");
      }
      if (isTooLarge(message)) throw new ProtocolError("TooLarge");
      const envelope = v.safeParse(envelopeSchema, message, { abortEarly: true });
      if (!envelope.success) throw new ProtocolError("Malformed");
      id = envelope.output.id;
      if (!isMessageType(envelope.output.type)) throw new ProtocolError("UnknownType");
      type = envelope.output.type;
      const allowed: readonly SenderClass[] = MESSAGES[type].from;
      if (!allowed.includes(sender.class)) throw new ProtocolError("Unauthorized");
      const payload = v.safeParse(MESSAGES[type].payload, envelope.output.payload, {
        abortEarly: true,
      });
      if (!payload.success) throw new ProtocolError("Malformed");
      const handler = Object.hasOwn(handlers, type) ? handlers[type] : undefined;
      if (handler === undefined) throw new ProtocolError("Unsupported");
      // The table lookup and both checks above tie payload and sender to this handler.
      const run = handler as (payload: unknown, context: unknown) => unknown;
      const result = await run(payload.output, { sender, port });
      return { v: PROTOCOL_VERSION, id, ok: true, payload: result };
    } catch (error) {
      // Other errors may quote the data they failed on, so nothing of them is passed on.
      const code = error instanceof ProtocolError ? error.code : "Internal";
      onRejected({ code, type, senderClass: sender?.class ?? null });
      return { v: PROTOCOL_VERSION, id, ok: false, code };
    }
  }

  return {
    /** One-off messages. Only for extension pages. */
    onMessage(message: unknown, browserSender: BrowserSender): Promise<Reply<unknown>> {
      return dispatch(message, identifySender(browserSender, extension));
    },

    /**
     * Everything that lives in a web page uses a port. The browser closes it together with the
     * document, so a reply can never reach the next document in the same frame.
     */
    onConnect(port: ClientPort): void {
      const sender = identifySender(port.sender, extension);
      if (sender === null || isPage(sender)) {
        onRejected({ code: "Unauthorized", type: null, senderClass: sender?.class ?? null });
        port.disconnect();
        return;
      }
      port.onMessage.addListener(async (message) => {
        const reply = await dispatch(message, sender, port);
        try {
          port.postMessage(reply);
        } catch {
          // The document is gone, and the reply with it.
        }
      });
    },
  };
}
