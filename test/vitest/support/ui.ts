import axe from "axe-core";
import type { JSX } from "solid-js";
import { render } from "solid-js/web";
import { expect } from "vitest";
import "@/src/ui/base.css";
import { type ErrorCode, ProtocolError } from "@/src/protocol/errors.ts";
import type {
  DesktopView,
  MessageType,
  Payload,
  ReplyPayload,
  SessionState,
} from "@/src/protocol/messages.ts";
import type { Client } from "@/src/ui/client.ts";

// Shows parts of the extension's pages with a background that the test plays.

export type Answers = {
  readonly [T in MessageType]?: (payload: Payload<T>) => ReplyPayload<T> | Promise<ReplyPayload<T>>;
};
export interface Sent {
  readonly type: MessageType;
  readonly payload: unknown;
}

/** Requests without an answer fail with `Unsupported`, so that no test misses one. */
export function fakeClient(answers: Answers = {}) {
  const sent: Sent[] = [];
  const listeners = new Set<(state: SessionState) => void>();
  const desktopListeners = new Set<(view: DesktopView) => void>();
  const client: Client = {
    async send<T extends MessageType>(type: T, payload: Payload<T>) {
      sent.push({ type, payload });
      const answer = answers[type] as ((payload: Payload<T>) => ReplyPayload<T>) | undefined;
      if (answer === undefined) throw new ProtocolError("Unsupported");
      return answer(payload);
    },
    onSessionChanged(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onDesktopChanged(listener) {
      desktopListeners.add(listener);
      return () => desktopListeners.delete(listener);
    },
  };
  /** Payloads of one type, in order. */
  const payloads = (type: MessageType) =>
    sent.filter((it) => it.type === type).map(({ payload }) => payload);
  const announce = (state: SessionState) => {
    for (const listener of listeners) listener(state);
  };
  const announceDesktop = (view: DesktopView) => {
    for (const listener of desktopListeners) listener(view);
  };
  return { client, sent, payloads, announce, announceDesktop };
}
export const fails = (code: ErrorCode) => () => {
  throw new ProtocolError(code);
};

const mounted: (() => void)[] = [];
/** Call `unmount` after each test. */
export function mount(view: () => JSX.Element): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  mounted.push(render(view, host));
  return host;
}
export function unmount(): void {
  for (const dispose of mounted.splice(0)) dispose();
  document.body.replaceChildren();
}

/** In every theme. */
export async function expectAccessible(host: HTMLElement): Promise<void> {
  const root = document.documentElement;
  // Otherwise the colors are still on their way from one theme to the next.
  const still = document.createElement("style");
  still.textContent = "* { transition: none !important; }";
  document.head.append(still);
  try {
    for (const theme of ["light", "dark", "high-contrast"]) {
      root.dataset["pkTheme"] = theme;
      const { violations } = await axe.run(host, {
        runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"],
      });
      const found = violations.map(({ id, nodes }) => [id, nodes.map((it) => it.html)]);
      expect(found, theme).toEqual([]);
    }
  } finally {
    delete root.dataset["pkTheme"];
    still.remove();
  }
}
