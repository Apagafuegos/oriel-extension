import { ProtocolError } from "@/src/protocol/errors.ts";
import type { NoticeEvent, NoticeView, Payload } from "@/src/protocol/messages.ts";
import type { ClientPort, Handlers } from "@/src/protocol/router.ts";
import type { Documents } from "./documents.ts";
import type { FillDocument } from "./fill.ts";
import { newToken } from "./token.ts";

// The background's side of the notice in the corner of a page. Works like the inline menu: the
// document gets a token, and only the frame of the extension that presents it learns the content.

const CLAIM_MS = 5_000;
/** Notices that only tell something. */
const BRIEF_MS = 6_000;
/** How long the frame of a notice may take to prove that the user sees it. */
const SEEN_MS = 5_000;
/** Depends on the type of the notice and on nothing else. */
const sizeOf = ({ type }: NoticeView) => ({ width: 360, height: type === "save" ? 340 : 148 });

type Response = Payload<"notice/respond">;
export interface NoticeRequest {
  readonly tabId: number;
  readonly view: NoticeView;
  /** Returns what to show next, or nothing to close the notice. */
  readonly onResponse?: (response: Response) => Promise<NoticeView | undefined>;
  /** Shows the notice again on the next page, because sites often move on after a sign-in. */
  readonly follows?: boolean;
  /** The user sees it. `isUp` tells whether it is still there. */
  readonly onSeen?: (isUp: () => boolean) => void;
}
interface Session {
  readonly request: NoticeRequest;
  view: NoticeView;
  readonly document: FillDocument;
  readonly token: string;
  timer: ReturnType<typeof setTimeout>;
  frame: ClientPort | null;
  isBusy: boolean;
}

/** What each notice lets the user do. Nothing else is accepted from its frame. */
const ACTIONS: Readonly<Record<NoticeView["type"], readonly Response["action"][]>> = {
  save: ["save", "update", "never", "dismiss"],
  result: ["copy", "dismiss"],
  ...{ saved: ["dismiss"], continued: ["dismiss"], message: ["dismiss"] },
  "code-copied": ["dismiss"],
  // Stays for its time, so that the user can stop the agent.
  agent: ["stop-agent"],
  "passkey-added": ["undo", "dismiss"],
};

export function createNotices(documents: Documents) {
  /** At most one per tab, by tab. */
  const sessions = new Map<number, Session>();
  /** The latest request of each tab, to notice when a newer one overtakes it. */
  const latest = new Map<number, NoticeRequest>();
  let messages = 0;

  function end(session: Session): void {
    clearTimeout(session.timer);
    const { tabId } = session.request;
    if (sessions.get(tabId) === session) sessions.delete(tabId);
  }
  function close(tabId: number): void {
    latest.delete(tabId);
    const session = sessions.get(tabId);
    if (session === undefined) return;
    end(session);
    documents.post(session.document, {
      ...{ type: "notice/close", payload: { token: session.token } },
    });
  }
  const isBrief = ({ type }: NoticeView) => !["save", "result", "passkey-added"].includes(type);
  const closeLater = (session: Session) =>
    setTimeout(() => {
      if (sessions.get(session.request.tabId) === session) close(session.request.tabId);
    }, BRIEF_MS);

  async function show(request: NoticeRequest): Promise<void> {
    const { tabId, view } = request;
    close(tabId);
    latest.set(tabId, request);
    const document = await documents.top(tabId);
    if (document === null || latest.get(tabId) !== request) return;
    const token = newToken();
    const session: Session = {
      ...{ request, view, document, token, frame: null, isBusy: false },
      timer: setTimeout(() => close(tabId), CLAIM_MS),
    };
    sessions.set(tabId, session);
    documents.post(document, { type: "notice/open", payload: { token, size: sizeOf(view) } });
  }

  /** Shows a notice and waits until the user sees it. `null` if that cannot be proved. */
  const showProven = (request: Omit<NoticeRequest, "onSeen">): Promise<(() => boolean) | null> =>
    new Promise((resolve) => {
      const { tabId } = request;
      const timer = setTimeout(() => {
        if (latest.get(tabId) === proven) close(tabId);
        resolve(null);
      }, SEEN_MS);
      const proven: NoticeRequest = {
        ...request,
        onSeen(isUp) {
          clearTimeout(timer);
          resolve(isUp);
        },
      };
      void show(proven);
    });

  documents.onGone((document) => {
    for (const session of sessions.values()) {
      if (session.document.port !== document.port) continue;
      end(session);
      const { request, view } = session;
      if (request.follows === true) void show({ ...request, view });
    }
  });

  const claimedBy = (port: ClientPort): Session => {
    const session = [...sessions.values()].find((it) => it.frame === port);
    if (session === undefined) throw new ProtocolError("Unauthorized");
    return session;
  };

  const handlers = {
    "notice/claim": ({ token }, { sender, port }) => {
      const session = [...sessions.values()].find((it) => it.token === token);
      if (session === undefined) throw new ProtocolError("Unauthorized");
      // A second claim means that somebody else knows the token.
      if (session.frame !== null || sender.tabId !== session.request.tabId) {
        close(session.request.tabId);
        throw new ProtocolError("Unauthorized");
      }
      clearTimeout(session.timer);
      session.frame = port;
      if (isBrief(session.view)) session.timer = closeLater(session);
      return session.view;
    },
    "notice/seen": (_, { port }) => {
      const session = claimedBy(port);
      // The time counts from when the user could see it.
      clearTimeout(session.timer);
      if (isBrief(session.view)) session.timer = closeLater(session);
      session.request.onSeen?.(() => sessions.get(session.request.tabId) === session);
      return null;
    },
    "notice/respond": async (response, { port }) => {
      const session = claimedBy(port);
      if (!ACTIONS[session.view.type].includes(response.action))
        throw new ProtocolError("NotFound");
      if (session.isBusy) return null;
      const { tabId, onResponse } = session.request;
      if (response.action === "dismiss" && session.view.type !== "save") {
        close(tabId);
        return null;
      }
      session.isBusy = true;
      const next = await onResponse?.(response).finally(() => {
        session.isBusy = false;
      });
      if (sessions.get(tabId) !== session) return null;
      if (next === undefined) {
        close(tabId);
        return null;
      }
      session.view = next;
      const event: NoticeEvent = { v: 1, id: `n${++messages}`, type: "notice/view", payload: next };
      try {
        port.postMessage(event);
      } catch {
        // The frame is gone, and `onGone` or the content script takes care of the rest.
      }
      if (isBrief(next)) session.timer = closeLater(session);
      return null;
    },
  } satisfies Handlers;

  return {
    handlers,
    show,
    showProven,
    close,
    /** The credentials that a tab was asked about are gone. */
    closeOffer(tabId: number): void {
      const session = sessions.get(tabId);
      // The answer is being carried out, and decides itself what comes next.
      if (session?.isBusy === true) return;
      if ((session?.view ?? latest.get(tabId)?.view)?.type === "save") close(tabId);
    },
    closeAll(): void {
      for (const tabId of [...latest.keys(), ...sessions.keys()]) close(tabId);
    },
    /** The content script lost the element, for example because the page removed it. */
    lost(document: FillDocument, token: string): void {
      const session = sessions.get(document.sender.tabId);
      if (session?.token === token && session.document.port === document.port) end(session);
    },
  };
}
