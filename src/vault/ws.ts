import * as v from "valibot";
import { ProtocolError } from "@/src/protocol/errors.ts";
import type { AccountStore } from "./account.ts";
import { NetError } from "./net.ts";

// Keeps a socket open and runs a sync whenever the server says that the vault changed.

const TICKET_PATH = "/api/v1/sync/ws-ticket";
const SOCKET_PATH = "/api/v1/sync/ws?ticket=";
const MAX_MESSAGE = 4096;
const OPEN_STABLE_MS = 30_000;
const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 300_000;

const ticketSchema = v.object({
  ticket: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{1,128}$/)),
});
const messageSchema = v.variant("type", [
  v.object({ type: v.literal("vault_changed"), revision_id: v.number() }),
  v.object({ type: v.literal("agent_revoked"), seq: v.number() }),
]);

interface Session {
  stopped: boolean;
  failures: number;
  socket: WebSocket | null;
  timer: ReturnType<typeof setTimeout> | null;
  stable: ReturnType<typeof setTimeout> | null;
}

const ends = (error: unknown) =>
  error instanceof ProtocolError && (error.code === "SignInNeeded" || error.code === "VaultLocked");

export function createLive(options: {
  readonly request: AccountStore["request"];
  readonly socket: (path: string) => Promise<WebSocket>;
  /** Runs a sync. Its errors decide whether to go on. */
  readonly sync: () => Promise<void>;
  /** From 0 to 1, for the delay. Default Math.random */
  readonly random?: () => number;
  readonly onError: (error: unknown) => void;
}) {
  const { request, socket, sync, random = Math.random, onError } = options;
  let live: Session | null = null;

  function stop(): void {
    const session = live;
    live = null;
    if (session === null) return;
    session.stopped = true;
    if (session.timer !== null) clearTimeout(session.timer);
    if (session.stable !== null) clearTimeout(session.stable);
    session.timer = session.stable = null;
    session.socket?.close();
    session.socket = null;
  }

  function retry(session: Session): void {
    if (session.stopped || session.timer !== null) return;
    if (session.stable !== null) clearTimeout(session.stable);
    session.stable = null;
    session.failures += 1;
    const base = Math.min(BASE_DELAY_MS * 2 ** session.failures, MAX_DELAY_MS);
    const delay = base * (0.5 + 0.5 * random());
    session.timer = setTimeout(() => {
      session.timer = null;
      if (!session.stopped) void connect(session);
    }, delay);
  }

  async function runSync(session: Session, open: WebSocket): Promise<void> {
    try {
      await sync();
    } catch (error) {
      // Another failed sync may have closed this socket already, and a new one may be open.
      if (session.stopped || session.socket !== open) return;
      if (ends(error)) return stop();
      if (!(error instanceof NetError)) onError(error);
      session.socket = null;
      open.close();
      retry(session);
    }
  }

  function received(session: Session, open: WebSocket, data: unknown): void {
    if (session.stopped || session.socket !== open) return;
    if (typeof data !== "string" || data.length > MAX_MESSAGE) return;
    let value: unknown;
    try {
      value = JSON.parse(data);
    } catch {
      return;
    }
    const parsed = v.safeParse(messageSchema, value);
    // "agent_revoked" is ignored for now.
    if (parsed.success && parsed.output.type === "vault_changed") void runSync(session, open);
  }

  async function connect(session: Session): Promise<void> {
    let open: WebSocket;
    try {
      const { ticket } = await request({ method: "POST", path: TICKET_PATH, reply: ticketSchema });
      if (session.stopped) return;
      // The ticket is a secret for one use. It never goes into an error or a log.
      open = await socket(SOCKET_PATH + ticket);
    } catch (error) {
      if (session.stopped) return;
      if (ends(error)) return stop();
      if (!(error instanceof NetError)) onError(error);
      return retry(session);
    }
    if (session.stopped) return open.close();
    session.socket = open;
    open.addEventListener("open", () => {
      if (session.stopped || session.socket !== open) return;
      session.stable = setTimeout(() => {
        session.stable = null;
        session.failures = 0;
      }, OPEN_STABLE_MS);
      void runSync(session, open);
    });
    open.addEventListener("message", (event) => received(session, open, event.data));
    open.addEventListener("close", () => {
      // The answer to our own `close` may come when the next socket is already open.
      if (session.stopped || session.socket !== open) return;
      session.socket = null;
      retry(session);
    });
  }

  function start(): void {
    if (live !== null) return;
    const session = { stopped: false, failures: 0, socket: null, timer: null, stable: null };
    live = session;
    void connect(session);
  }

  return { start, stop };
}
export type Live = ReturnType<typeof createLive>;
