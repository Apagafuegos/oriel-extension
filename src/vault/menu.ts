import { ProtocolError } from "@/src/protocol/errors.ts";
import type { ContentEvent, MenuEvent, MenuView, Payload } from "@/src/protocol/messages.ts";
import type { ClientPort, Handlers } from "@/src/protocol/router.ts";
import type { FillDocument } from "./fill.ts";
import { newToken } from "./token.ts";

// The background's side of the inline menu. A menu document shows something only after it presents
// the token that went to the content script of one document, once, within a few seconds, and from
// the same tab. A page can load the menu document too, but it has no token.

const CLAIM_MS = 5_000;
/** Never depends on what the menu offers, because the page can measure the element. */
const SIZE = { width: 320, height: 240 } as const;

export interface MenuRequest {
  readonly document: FillDocument;
  readonly fieldRef: string;
  readonly view: MenuView;
  /** The user chose an option, and the frame proved that they could see it. Called at most once. */
  readonly onChosen: (optionId: string) => void;
  /** The user chose an option in a browser that offers no such proof. Nothing may be filled. */
  readonly onHandoff?: (optionId: string) => void;
}
export interface MenusOptions {
  /** The page kept changing the menu, so this document gets no other. The popup takes over. */
  readonly onTampered?: (document: FillDocument) => void;
}

interface Session extends MenuRequest {
  readonly token: string;
  readonly timer: ReturnType<typeof setTimeout>;
  /** The port that claimed the token. */
  frame: ClientPort | null;
}

export function createMenus({ onTampered }: MenusOptions = {}) {
  /** At most one per document. */
  const byDocument = new Map<ClientPort, Session>();
  /** Token of the latest menu of a document, also after it ended. */
  const latest = new WeakMap<ClientPort, string>();
  const watched = new WeakSet<ClientPort>();
  const hostile = new WeakSet<ClientPort>();
  let messages = 0;

  function post(port: ClientPort, type: string, payload: object): boolean {
    const event = { v: 1, id: `m${++messages}`, type, payload } as ContentEvent | MenuEvent;
    try {
      port.postMessage(event);
      return true;
    } catch {
      return false;
    }
  }
  function onceGone(port: ClientPort, run: () => void): void {
    if (watched.has(port)) return;
    watched.add(port);
    port.onDisconnect.addListener(run);
  }

  /** Forgets a session. Whatever still arrives for it is refused. */
  function end(session: Session): void {
    clearTimeout(session.timer);
    const { port } = session.document;
    if (byDocument.get(port) === session) byDocument.delete(port);
  }
  function close(session: Session): void {
    end(session);
    post(session.document.port, "menu/close", { token: session.token });
  }

  const sessions = () => [...byDocument.values()];
  const claimedBy = (frame: ClientPort): Session => {
    const session = sessions().find((it) => it.frame === frame);
    if (session === undefined) throw new ProtocolError("Unauthorized");
    return session;
  };
  /** Messages about a menu that has just ended are normal and mean nothing. */
  const sessionOf = ({ port }: FillDocument, token: string) => {
    const session = byDocument.get(port);
    return session?.token === token ? session : undefined;
  };
  const forward = (document: FillDocument, token: string, type: string, payload: object) => {
    const frame = sessionOf(document, token)?.frame;
    if (frame) post(frame, type, payload);
    return null;
  };

  const handlers = {
    "menu/claim": ({ token }, { sender, port }) => {
      const session = sessions().find((it) => it.token === token);
      if (session === undefined) throw new ProtocolError("Unauthorized");
      // A second claim means that somebody else knows the token.
      if (session.frame !== null || sender.tabId !== session.document.sender.tabId) {
        close(session);
        throw new ProtocolError("Unauthorized");
      }
      clearTimeout(session.timer);
      session.frame = port;
      onceGone(port, () => {
        const own = sessions().find((it) => it.frame === port);
        if (own !== undefined) close(own);
      });
      return session.view;
    },
    "menu/activate": ({ optionId }, { port }) => {
      const session = claimedBy(port);
      if (!session.view.options.some((it) => it.optionId === optionId)) {
        throw new ProtocolError("NotFound");
      }
      // The menu may cover a field that is about to be filled, so it goes first.
      close(session);
      session.onChosen(optionId);
      return null;
    },
    "menu/handoff": ({ optionId }, { port }) => {
      const session = claimedBy(port);
      if (!session.view.options.some((it) => it.optionId === optionId)) {
        throw new ProtocolError("NotFound");
      }
      close(session);
      session.onHandoff?.(optionId);
      return null;
    },
    "menu/dismiss": (_, { port }) => {
      close(claimedBy(port));
      return null;
    },
    "menu/key": ({ token, key }, document) => forward(document, token, "menu/key", { key }),
    "menu/filter": ({ token, text }, document) => forward(document, token, "menu/filter", { text }),
    "menu/closed": ({ token, reason }: Payload<"menu/closed">, document) => {
      const session = sessionOf(document, token);
      if (session !== undefined) end(session);
      // The port of the frame may have closed first, which ends the session without a reason.
      if (reason === "tampered" && latest.get(document.port) === token) {
        hostile.add(document.port);
        onTampered?.(document);
      }
      return null;
    },
  } satisfies Handlers;

  return {
    handlers,
    /** The vault was locked. No name of an item may stay on the screen. */
    closeAll(): void {
      for (const session of sessions()) close(session);
    },
    close({ port }: FillDocument): void {
      const session = byDocument.get(port);
      if (session !== undefined) close(session);
    },
    isOpen: ({ port }: FillDocument): boolean => byDocument.has(port),
    /** Offers a menu to a document. It opens only if the user can see the field and wants it. */
    open(request: MenuRequest): boolean {
      const { document, fieldRef, view } = request;
      const { port, sender } = document;
      // A document without an origin matches no item, and the tab may not even show its address.
      if (hostile.has(port) || sender.origin === null) return false;
      const previous = byDocument.get(port);
      if (previous !== undefined) end(previous);
      onceGone(port, () => {
        const own = byDocument.get(port);
        if (own !== undefined) end(own);
      });
      const token = newToken();
      const session: Session = {
        ...request,
        ...{ token, frame: null },
        timer: setTimeout(() => close(session), CLAIM_MS),
      };
      byDocument.set(port, session);
      latest.set(port, token);
      const { accessible } = view;
      return post(port, "menu/open", { fieldRef, token, size: SIZE, accessible });
    },
  };
}
