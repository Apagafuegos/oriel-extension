import { browser } from "wxt/browser";
import type { FromFrame, ToFrame } from "@/src/overlay/token.ts";
import type { MenuEvent, MenuView, Payload, Reply } from "@/src/protocol/messages.ts";

// Connects this document to the background. It shows nothing until its token was accepted.

export interface Session {
  readonly view: MenuView;
  activate(payload: Payload<"menu/activate">): void;
  handoff(optionId: string): void;
  tell(message: FromFrame): void;
  /** Messages that arrive before this is called are kept. */
  listen(on: {
    readonly key: (key: Payload<"menu/key">["key"]) => void;
    readonly filter: (text: string) => void;
    readonly around: (message: ToFrame) => void;
  }): void;
}

type Outgoing = "menu/claim" | "menu/activate" | "menu/handoff";

/** Waits for the token that the content script sends. A page can send one too, to no effect. */
export function receiveToken(claim: (token: string, line: MessagePort) => void): void {
  const onMessage = ({ source, data, ports: [line] }: MessageEvent) => {
    if (source !== parent || typeof data !== "string" || line === undefined) return;
    removeEventListener("message", onMessage);
    claim(data, line);
  };
  addEventListener("message", onMessage);
}

export const connect = (onSession: (session: Session) => void): void =>
  receiveToken((token, line) => claim(token, line, onSession));

function claim(token: string, line: MessagePort, onSession: (session: Session) => void): void {
  const port = browser.runtime.connect();
  let count = 0;
  const send = <T extends Outgoing>(type: T, payload: Payload<T>): string => {
    const id = `f${++count}`;
    port.postMessage({ v: 1, id, type, payload });
    return id;
  };
  let handlers: Parameters<Session["listen"]>[0] | undefined;
  const claimId = send("menu/claim", { token });
  port.onMessage.addListener((message: Reply<MenuView> | MenuEvent) => {
    if ("ok" in message) {
      if (message.id !== claimId || !message.ok) return;
      onSession({
        view: message.payload,
        activate: (payload) => void send("menu/activate", payload),
        handoff: (optionId) => void send("menu/handoff", { optionId }),
        tell: (it) => line.postMessage(it),
        listen(on) {
          handlers = on;
          // Starts the delivery of what is waiting.
          line.onmessage = ({ data }) => on.around(data as ToFrame);
        },
      });
    } else if (message.type === "menu/key") handlers?.key(message.payload.key);
    else if (message.type === "menu/filter") handlers?.filter(message.payload.text);
  });
}
