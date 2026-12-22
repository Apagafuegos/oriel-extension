// The private line between this script and one menu frame. The page cannot reach the frame, because
// it is in a closed shadow root, and it cannot read the token, because the browser delivers it only
// to a document of the extension.

/** What the frame has to know about its surroundings, which it cannot see itself. */
export type ToFrame = "moved" | "tampered";
/** What this script has to know about the frame. */
export type FromFrame =
  /** Whether Enter would choose something. */
  | { readonly active: boolean }
  /** The user left the menu with the keyboard, or has moved the pointer to the notice. */
  | { readonly leave: true };

export interface Line {
  tell(message: ToFrame): void;
  close(): void;
}

/**
 * Hands over the token. A frame takes the first one it gets and never another. `origin` is where
 * the document really is: the address of the frame has another host with `use_dynamic_url`.
 */
export function connectFrame(
  frame: HTMLIFrameElement,
  origin: string,
  token: string,
  receive: (message: FromFrame) => void,
): Line {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = ({ data }) => receive(data as FromFrame);
  frame.contentWindow?.postMessage(token, origin, [port2]);
  return {
    tell: (message) => port1.postMessage(message),
    close: () => port1.close(),
  };
}
