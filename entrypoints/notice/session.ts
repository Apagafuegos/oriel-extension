import { browser } from "wxt/browser";
import type { FromFrame, ToFrame } from "@/src/overlay/token.ts";
import type { NoticeEvent, NoticeView, Payload, Reply } from "@/src/protocol/messages.ts";
import { receiveToken } from "../menu/session.ts";

// Connects this document to the background. It shows nothing until its token was accepted.

export interface Session {
  readonly view: NoticeView;
  /** Resolves to whether the background could do it. */
  respond(response: Payload<"notice/respond">): Promise<boolean>;
  /** The user sees it. */
  seen(): void;
  tell(message: FromFrame): void;
  listen(on: {
    readonly view: (view: NoticeView) => void;
    readonly around: (message: ToFrame) => void;
  }): void;
}

export const connect = (onSession: (session: Session) => void): void =>
  receiveToken((token, line) => {
    const port = browser.runtime.connect();
    const waiting = new Map<string, (isDone: boolean) => void>();
    let count = 0;
    const send = (
      type: "notice/claim" | "notice/seen" | "notice/respond",
      payload: object,
    ): string => {
      const id = `n${++count}`;
      port.postMessage({ v: 1, id, type, payload });
      return id;
    };
    let onView = (_: NoticeView) => {};
    const claimId = send("notice/claim", { token });
    port.onMessage.addListener((message: Reply<NoticeView | null> | NoticeEvent) => {
      if (!("ok" in message)) {
        onView(message.payload);
        return;
      }
      if (message.id === claimId && message.ok && message.payload !== null) {
        onSession({
          view: message.payload,
          respond: (response) =>
            new Promise((resolve) => waiting.set(send("notice/respond", response), resolve)),
          seen: () => void send("notice/seen", {}),
          tell: (it) => line.postMessage(it),
          listen(on) {
            onView = on.view;
            line.onmessage = ({ data }) => on.around(data as ToFrame);
          },
        });
      }
      waiting.get(message.id)?.(message.ok);
      waiting.delete(message.id);
    });
  });
