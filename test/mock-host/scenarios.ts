import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Core } from "@/src/vault/core.ts";
import { loadCore } from "../vitest/support/core.ts";
import { createReader, encodeMessage } from "./main.ts";
import { type Answer, createIdentity, type Identity, type Transport } from "./responder.ts";

// The mock desktop app. It runs inside the test process and listens on a unix socket, so that a
// test holds the other end of the relay in its own hands and can make it do anything. The crypto
// is `responder.ts`, written with other libraries than the extension, so a mistake there shows.

/** One decoded message: its name and its body. */
export interface FromExtension {
  readonly [name: string]: unknown;
}

export interface Connection {
  /** The five words that the desktop shows. */
  readonly fingerprint: string;
  /** Public keys of the extension, as the transport proved them. */
  readonly peer: Uint8Array;
  /** Every decoded message, in the order it arrived. */
  readonly received: FromExtension[];
  /** The body of the next message of that name that no caller has taken yet. */
  // biome-ignore lint/suspicious/noExplicitAny: A test reads a body whose type it knows itself.
  next(name: string): Promise<any>;
  /** Seals and sends. */
  send(message: object): void;
  /** Writes any JSON as it is. */
  sendRaw(message: unknown): void;
  /** Seals without sending. */
  sealed(message: object): { v: 1; data: string };
  /** Says hello, as the desktop does once its user has confirmed the pairing. */
  hello(): void;
  close(): void;
  readonly closed: Promise<void>;
}

export interface Desktop {
  readonly socketPath: string;
  /** The keys that it answers with. Assign another one for "identity changed". */
  identity: Identity;
  /** Public keys of the paired extension. Another one is refused by closing the connection. */
  paired: Uint8Array | null;
  /** The next connection whose handshake is complete. Connections queue up. */
  connection(): Promise<Connection>;
  /** Closes everything and removes the socket file. */
  stop(): Promise<void>;
}

const TIMEOUT_MS = 5_000;
const HELLO = { client_name: "oriel-mock-desktop", client_version: "0.0.0" };

interface InternalConnection extends Connection {
  receive(sealed: Uint8Array): void;
}

const sealBase64 = (sealed: Uint8Array) => Buffer.from(sealed).toString("base64");

/** The desktop's end after the handshake: it opens what comes in and seals what goes out. */
function createConnection(socket: Socket, transport: Transport, core: Core): InternalConnection {
  const received: FromExtension[] = [];
  const consumed = new Set<number>();
  const waiters: { name: string; give: (body: unknown) => void }[] = [];
  let resolveClosed = () => {};
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });
  socket.on("close", resolveClosed);

  const frame = (message: object) => ({
    v: 1 as const,
    data: sealBase64(transport.seal(core.bridge_encode(JSON.stringify(message)))),
  });

  function receive(sealed: Uint8Array): void {
    const plain = core.bridge_decode(transport.open(sealed));
    const entries = Object.entries(JSON.parse(plain) as Record<string, unknown>);
    const [name, body] = entries[0] ?? [];
    if (typeof name !== "string") return;
    received.push({ [name]: body });
    const at = waiters.findIndex((it) => it.name === name);
    if (at < 0) return;
    consumed.add(received.length - 1);
    const [waiter] = waiters.splice(at, 1);
    waiter?.give(body);
  }

  /** Takes the oldest message of that name that nobody has taken yet. */
  function take(name: string): { body: unknown } | null {
    for (let at = 0; at < received.length; at += 1) {
      if (consumed.has(at)) continue;
      const message = received[at] as Record<string, unknown>;
      if (Object.hasOwn(message, name)) {
        consumed.add(at);
        return { body: message[name] };
      }
    }
    return null;
  }

  return {
    fingerprint: transport.fingerprint,
    peer: transport.peer,
    received,
    closed,
    receive,
    // biome-ignore lint/suspicious/noExplicitAny: A test reads a body whose type it knows itself.
    next(name: string): Promise<any> {
      const found = take(name);
      if (found) return Promise.resolve(found.body);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const at = waiters.indexOf(waiter);
          if (at >= 0) waiters.splice(at, 1);
          reject(new Error(`No "${name}" message arrived`));
        }, TIMEOUT_MS);
        const waiter = {
          name,
          give: (body: unknown) => {
            clearTimeout(timer);
            resolve(body);
          },
        };
        waiters.push(waiter);
      });
    },
    send: (message) => socket.write(encodeMessage(frame(message))),
    sendRaw: (message) => socket.write(encodeMessage(message)),
    sealed: (message) => frame(message),
    hello: () => socket.write(encodeMessage(frame({ "bridge/hello": HELLO }))),
    close: () => socket.destroy(),
  };
}

export async function startDesktop(): Promise<Desktop> {
  const core = await loadCore();
  const dir = await mkdtemp(join(tmpdir(), "oriel-mock-desktop-"));
  const socketPath = join(dir, "desktop.sock");
  const queued: Connection[] = [];
  const waiting: { give: (it: Connection) => void }[] = [];
  const sockets = new Set<Socket>();

  const desktop: Desktop = {
    socketPath,
    identity: createIdentity(),
    paired: null,
    connection() {
      const first = queued.shift();
      if (first) return Promise.resolve(first);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const at = waiting.indexOf(waiter);
          if (at >= 0) waiting.splice(at, 1);
          reject(new Error("No connection completed its handshake"));
        }, TIMEOUT_MS);
        const waiter = {
          give: (it: Connection) => {
            clearTimeout(timer);
            resolve(it);
          },
        };
        waiting.push(waiter);
      });
    },
    async stop() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    },
  };

  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    let answer: Answer | null = null;
    let transport: Transport | null = null;
    let connection: InternalConnection | null = null;
    const reader = createReader((message) => {
      try {
        const frame = message as { data?: unknown };
        if (typeof frame?.data !== "string") return void socket.destroy();
        const content = Buffer.from(frame.data, "base64");
        if (transport !== null) return void connection?.receive(content);
        if (answer === null) {
          // First message of the handshake: answer with the second.
          answer = desktop.identity.answer(content);
          const second = { v: 1, data: sealBase64(answer.message) };
          return void socket.write(encodeMessage(second));
        }
        // Third message: the pairing is checked here, and a stranger is dropped.
        transport = answer.finish(content, desktop.paired ?? undefined);
        connection = createConnection(socket, transport, core);
        const waiter = waiting.shift();
        if (waiter) waiter.give(connection);
        else queued.push(connection);
      } catch {
        socket.destroy();
      }
    });
    socket.on("data", reader);
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  return desktop;
}

/** What a hostile or broken desktop does on a connection after both sides said hello. */
export const attacks: Record<
  "replay" | "reorder" | "tampered" | "garbage" | "unknown" | "secondHello",
  (it: Connection) => void
> = {
  // The same sealed frame twice: the extension must refuse the second one.
  replay: (it) => {
    const frame = it.sealed({ "lock/broadcast": { reason: "idle" } });
    it.sendRaw(frame);
    it.sendRaw(frame);
  },
  // Two frames out of order: the counters no longer line up.
  reorder: (it) => {
    const first = it.sealed({ "lock/broadcast": { reason: "one" } });
    const second = it.sealed({ "lock/broadcast": { reason: "two" } });
    it.sendRaw(second);
    it.sendRaw(first);
  },
  // One byte of the sealed data changed: the tag no longer checks out.
  tampered: (it) => {
    const frame = it.sealed({ "lock/broadcast": { reason: "idle" } });
    const bytes = Buffer.from(frame.data, "base64");
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    it.sendRaw({ v: 1, data: bytes.toString("base64") });
  },
  // Not base64 at all.
  garbage: (it) => it.sendRaw({ v: 1, data: "!!" }),
  // A message that only an extension may send.
  unknown: (it) =>
    it.send({ "unlock/request": { request_id: "x", reason: "x", response_key: [] } }),
  secondHello: (it) => it.hello(),
};
