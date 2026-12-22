import type { ContentEvent, Payload } from "@/src/protocol/messages.ts";
import { startGuard } from "./guard.ts";
import { createHost } from "./host.ts";
import { connectFrame } from "./token.ts";

// Shows a notice in the corner of the page, in the same kind of element as the menu. Knows
// nothing about what it says.

const EDGE = 8;

export interface NoticeOptions {
  readonly frameUrl: string;
  /** Any address on the origin of the extension. */
  readonly origin: string;
  readonly send: (type: "menu/closed", payload: Payload<"menu/closed">) => void;
  /** The user turns to the notice, which the browser reports as covered while a menu is open. */
  readonly onEntered: () => void;
}

export function createNotice({ frameUrl, origin, send, onEntered }: NoticeOptions) {
  let close = () => {};
  return {
    async open({
      token,
      size,
    }: Extract<ContentEvent, { type: "notice/open" }>["payload"]): Promise<void> {
      close();
      const listeners = new AbortController();
      const { signal } = listeners;
      const end = (reason?: Payload<"menu/closed">["reason"]) => {
        if (signal.aborted) return;
        listeners.abort();
        host.remove();
        if (reason !== undefined) send("menu/closed", { token, reason });
      };
      close = end;
      // Everything outside an open modal dialog is inert.
      const parent = [...document.querySelectorAll("dialog:modal")].at(-1);
      const host = createHost(frameUrl, parent ?? document.documentElement, () => end("removed"));
      await host.ready;
      if (signal.aborted) return;
      const show = () => {
        const width = Math.min(size.width, innerWidth - 2 * EDGE);
        const height = Math.min(size.height, innerHeight - 2 * EDGE);
        host.show({ x: innerWidth - EDGE - width, y: EDGE, width, height });
      };
      show();
      const line = connectFrame(host.frame, origin, token, onEntered);
      const guard = startGuard({
        host,
        onTampered: () => line.tell("tampered"),
        onHostile: () => end("tampered"),
        onRemoved: () => end("removed"),
      });
      signal.addEventListener("abort", () => {
        guard.stop();
        line.close();
      });
      addEventListener("resize", () => guard.exempt(show), { signal });
    },
    close: () => close(),
  };
}
