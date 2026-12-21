import type { ContentEvent } from "@/src/protocol/messages.ts";
import type { ClientPort } from "@/src/protocol/router.ts";
import type { FillDocument } from "./fill.ts";

// The documents that are connected now. A content script connects when the user is in a field, when
// the page has a login field, or when it is told to. The port stands for the document, so nothing
// here can reach another one that takes its place.

/** How long a new page may take until its script answers. */
const CONNECT_MS = 10_000;
const RETRY_MS = 200;

export interface DocumentsOptions {
  /** Tells the content scripts of a tab to connect. Resolves to whether there was one. */
  readonly wake: (tabId: number) => Promise<boolean>;
}

export type NewContentEvent = ContentEvent extends infer E
  ? E extends { type: infer T; payload: infer P }
    ? { readonly type: T; readonly payload: P }
    : never
  : never;

export function createDocuments({ wake }: DocumentsOptions) {
  const open = new Map<ClientPort, FillDocument>();
  const paths = new WeakMap<ClientPort, string>();
  const goneListeners = new Set<(document: FillDocument) => void>();
  const readyListeners = new Set<(document: FillDocument) => void>();
  let messages = 0;

  /** Has to be called with every message, because the first may be of any type. */
  function seen(document: FillDocument): void {
    const { port } = document;
    if (open.has(port)) return;
    open.set(port, document);
    port.onDisconnect.addListener(() => {
      open.delete(port);
      for (const run of goneListeners) run(document);
    });
  }
  const inTab = (tabId: number) => [...open.values()].filter((it) => it.sender.tabId === tabId);
  /** A document that may still have to connect, also one of a page that is still loading. */
  async function frame(tabId: number, frameId: number, timeout = 2_000) {
    const end = Date.now() + timeout;
    while (true) {
      const document = inTab(tabId).findLast((it) => it.sender.frameId === frameId);
      if (document !== undefined) return document;
      if (Date.now() >= end) return null;
      const isListening = await wake(tabId);
      // The message and the answer travel separately.
      await new Promise((resolve) => setTimeout(resolve, isListening ? 20 : RETRY_MS));
    }
  }

  return {
    seen,
    inTab,
    wake,
    pathOf: ({ port }: FillDocument) => paths.get(port) ?? "/",
    isOpen: ({ port }: FillDocument) => open.has(port),
    all: () => [...open.values()],
    ready(document: FillDocument, path: string): void {
      seen(document);
      paths.set(document.port, path);
      for (const run of readyListeners) run(document);
    },
    onReady: (run: (document: FillDocument) => void) => void readyListeners.add(run),
    onGone: (run: (document: FillDocument) => void) => void goneListeners.add(run),
    frame,
    /** The top document of a tab. */
    top: (tabId: number, timeout = CONNECT_MS) => frame(tabId, 0, timeout),
    post({ port }: FillDocument, event: NewContentEvent): boolean {
      try {
        port.postMessage({ v: 1, id: `b${++messages}`, ...event });
        return true;
      } catch {
        return false;
      }
    },
  };
}
export type Documents = ReturnType<typeof createDocuments>;
