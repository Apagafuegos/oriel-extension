import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDesktop } from "@/src/bridge/desktop.ts";
import { createRestart } from "@/src/bridge/restart.ts";
import type { DesktopView } from "@/src/protocol/messages.ts";
import type { Core } from "@/src/vault/core.ts";
import { createSession, type Session } from "@/src/vault/session.ts";
import { type Connection, type Desktop, startDesktop } from "../mock-host/scenarios.ts";
import { sealSession } from "../mock-host/unlock.ts";
import { memoryArea } from "./support/background.ts";
import { loadCore } from "./support/core.ts";
import { closeAll, connectTo, createDevice } from "./support/desktop.ts";
import { sessionBlob } from "./support/session-blob.ts";

const KEY = new Uint8Array(32).fill(7);
const RECORD = ["jane", "a", "item"] as const;
const BLOB = sessionBlob("jane", KEY);
/** The answer of the desktop app to the key of a request. */
const sealedTo = (key: number[], account = "jane") =>
  sealSession(key, account, sessionBlob(account, KEY));
const LOCK = { "lock/broadcast": { reason: "sleep" } };

let core: Core;
/** What the extension calls. A test can watch it. */
let watched: Core;
let desktop: Desktop;
beforeEach(async () => {
  core = await loadCore();
  watched = { ...core };
  desktop = await startDesktop();
});
afterEach(async () => {
  closeAll();
  await desktop.stop();
});

function createExtension() {
  const device = createDevice();
  const state = {
    ...{ isAllowed: true, canConnect: true, locksTogether: true, isAway: false },
    account: "jane" as string | null,
  };
  const views: DesktopView[] = [];
  const errors: unknown[] = [];
  const opened: object[] = [];
  /** Whether each restart was for a pairing. */
  const restarts: boolean[] = [];
  const session: Session = createSession<Core>({
    ...{ loadCore, area: memoryArea(), keys: device.store, now: () => Date.now() },
    ...{ idleMs: async () => 60_000, wakeAt: () => {}, onUnlocked: async () => {} },
    onLocked: () => bridge.locked("extension"),
  });
  const bridge = createDesktop({
    ...{
      session,
      loadCore: async () => watched,
      pairings: device.pairings,
      version: "1.0",
      now: () => Date.now(),
    },
    connect: connectTo(desktop.socketPath),
    accountId: async () => state.account,
    isAllowed: async () => state.isAllowed,
    canConnect: () => state.canConnect,
    restart: async (isPairing) => void restarts.push(isPairing),
    locksTogether: async () => state.locksTogether,
    onOpen: async (it) => void opened.push(it),
    onAgentFill: async () => ({ Err: { code: "PolicyDenied" } }),
    onView: (view) => views.push(view),
    onAway: (isAway) => {
      state.isAway = isAway;
    },
    onError: (error) => errors.push(error),
  });
  const { handlers } = bridge;
  const unlock = () => handlers["desktop/unlock"]();
  /** Opens the vault without the desktop app. */
  const openHere = () =>
    session.open("jane", async (it) => it.unlock_with_session_blob("jane", BLOB, 100n));
  return { state, views, errors, opened, restarts, session, bridge, handlers, unlock, openHere };
}
type Extension = ReturnType<typeof createExtension>;
async function pair({ handlers }: Extension): Promise<Connection> {
  await handlers["desktop/pair"]();
  const connection = await desktop.connection();
  connection.hello();
  await vi.waitFor(async () =>
    expect((await handlers["desktop/state"]()).state.status).toBe("comparing"),
  );
  await handlers["desktop/confirm"]();
  await connection.next("bridge/hello");
  await vi.waitFor(async () =>
    expect(await handlers["desktop/state"]()).toEqual({
      ...{ isPaired: true, state: { status: "connected" } },
    }),
  );
  desktop.paired = connection.peer;
  return connection;
}
async function paired(): Promise<[Extension, Connection]> {
  const extension = createExtension();
  return [extension, await pair(extension)];
}

describe("bridge-unlock", () => {
  it("opens the vault with the session of the desktop app", async () => {
    const [{ session, unlock, errors }, connection] = await paired();
    const outcome = unlock();
    const { request_id, reason, response_key } = await connection.next("unlock/request");
    expect(reason).toBe("unlock");
    expect(await session.isLocked()).toBe(true);
    const sealed_session_blob = sealedTo(response_key);
    connection.send({ "unlock/response": { request_id, account_id: "jane", sealed_session_blob } });
    expect(await outcome).toBe("unlocked");
    // The same key as in the desktop app.
    const handle = core.unlock_with_session_blob("jane", BLOB, 100n);
    const sealed = core.encrypt_item(handle, "text", ...RECORD);
    const opened = session.run((it, own) => it.decrypt_text(own, sealed, ...RECORD));
    expect(await opened).toBe("text");
    core.lock(handle);
    expect(errors).toEqual([]);
  });

  it("stays locked when the user says no, or the desktop app has another account", async () => {
    const [{ session, unlock, state }, connection] = await paired();
    const denied = unlock();
    const first = await connection.next("unlock/request");
    connection.send({
      "unlock/response": {
        request_id: first.request_id,
        account_id: null,
        sealed_session_blob: null,
      },
    });
    expect(await denied).toBe("denied");

    const other = unlock();
    const second = await connection.next("unlock/request");
    const blob = sealedTo(second.response_key, "john");
    connection.send({
      "unlock/response": {
        request_id: second.request_id,
        account_id: "john",
        sealed_session_blob: blob,
      },
    });
    expect(await other).toBe("other-account");
    expect(await session.isLocked()).toBe(true);

    state.account = null;
    expect(await unlock()).toBe("unavailable");
    expect(connection.received).toHaveLength(3);
  });

  it("ignores a session that nobody asked for, an old one, and a second one", async () => {
    const [{ session, unlock }, connection] = await paired();
    let sealed_session_blob = [1];
    const answer = (request_id: string) =>
      connection.send({
        "unlock/response": { request_id, account_id: "jane", sealed_session_blob },
      });
    answer("made-up");
    const outcome = unlock();
    const { request_id, response_key } = await connection.next("unlock/request");
    sealed_session_blob = sealedTo(response_key);
    answer("made-up");
    // While one question is open, there is no second one.
    expect(await unlock()).toBe("denied");
    answer(request_id);
    expect(await outcome).toBe("unlocked");
    await session.lock();
    await connection.next("lock/broadcast");
    answer(request_id);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await session.isLocked()).toBe(true);
  });

  it("takes only a session that is sealed to the key of this request", async () => {
    const [{ session, unlock }, connection] = await paired();
    const denied = unlock();
    const first = await connection.next("unlock/request");
    connection.send({
      "unlock/response": {
        request_id: first.request_id,
        account_id: null,
        sealed_session_blob: null,
      },
    });
    expect(await denied).toBe("denied");
    const changed = (sealed: number[]) => [...sealed.slice(0, -1), (sealed.at(-1) ?? 0) ^ 1];
    for (const answer of [
      () => sealedTo(first.response_key),
      () => [...BLOB],
      (key: number[]) => sealedTo(key, "john"),
      (key: number[]) => changed(sealedTo(key)),
    ]) {
      const outcome = unlock();
      const { request_id, response_key } = await connection.next("unlock/request");
      expect(response_key).not.toEqual(first.response_key);
      const sealed_session_blob = answer(response_key);
      connection.send({
        "unlock/response": { request_id, account_id: "jane", sealed_session_blob },
      });
      expect(await outcome).toBe("failed");
      expect(await session.isLocked()).toBe(true);
    }
  });

  it("keeps no key of a request, however it ends", async () => {
    const [{ unlock }, connection] = await paired();
    const start = vi.spyOn(watched, "bridge_unlock_start");
    const denied = unlock();
    const { request_id } = await connection.next("unlock/request");
    connection.send({
      "unlock/response": { request_id, account_id: null, sealed_session_blob: null },
    });
    expect(await denied).toBe("denied");
    const lost = unlock();
    await connection.next("unlock/request");
    connection.close();
    expect(await lost).toBe("unavailable");
    expect(start).toHaveBeenCalledTimes(2);
    for (const { value } of start.mock.results) expect(core.bridge_close(value.handle)).toBe(false);
  });

  it("gives up when the connection ends, or was never possible", async () => {
    const [{ session, unlock, state, handlers }, connection] = await paired();
    const outcome = unlock();
    await connection.next("unlock/request");
    connection.close();
    expect(await outcome).toBe("unavailable");
    expect(await session.isLocked()).toBe(true);
    state.isAllowed = false;
    expect(await unlock()).toBe("unavailable");
    expect(await handlers["desktop/state"]()).toEqual({
      ...{ isPaired: true, state: { status: "off", problem: "not-allowed" } },
    });
    await expect(handlers["desktop/pair"]()).rejects.toThrow("Unauthorized");
  });

  it("connects again by itself when the user wants to unlock", async () => {
    const [{ unlock, bridge }, before] = await paired();
    before.close();
    await before.closed;
    await vi.waitFor(async () =>
      expect((await bridge.handlers["desktop/state"]()).state.status).toBe("off"),
    );
    const outcome = unlock();
    const connection = await desktop.connection();
    connection.hello();
    const { request_id, response_key } = await connection.next("unlock/request");
    const sealed_session_blob = sealedTo(response_key);
    connection.send({ "unlock/response": { request_id, account_id: "jane", sealed_session_blob } });
    expect(await outcome).toBe("unlocked");
  });
});

describe("bridge-unlock lock", () => {
  it("looks for the desktop app only while a paired one is not running", async () => {
    const [{ state, bridge, handlers }, connection] = await paired();
    expect(state.isAway).toBe(false);
    connection.close();
    await vi.waitFor(() => expect(state.isAway).toBe(true));
    const open = bridge.open();
    (await desktop.connection()).hello();
    await open;
    await vi.waitFor(() => expect(state.isAway).toBe(false));
    // The user has ended it.
    await handlers["desktop/disconnect"]();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(state.isAway).toBe(false);
  });

  it("locks when the desktop app does, within a second and without an echo", async () => {
    const [{ session, openHere }, connection] = await paired();
    await openHere();
    connection.send(LOCK);
    await vi.waitFor(async () => expect(await session.isLocked()).toBe(true), 1_000);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(connection.received).toHaveLength(1);
  });

  it("tells the desktop app when the extension locks", async () => {
    const [{ session, openHere }, connection] = await paired();
    await openHere();
    await session.lock();
    expect(await connection.next("lock/broadcast")).toEqual({ reason: "extension" });
  });

  it("does neither if the user has turned it off", async () => {
    const [{ session, openHere, state }, connection] = await paired();
    state.locksTogether = false;
    await openHere();
    connection.send(LOCK);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await session.isLocked()).toBe(false);
    await session.lock();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(connection.received).toHaveLength(1);
  });

  it("changes nothing about the vault when the connection is lost", async () => {
    const [{ session, openHere, bridge }, connection] = await paired();
    await openHere();
    connection.close();
    await vi.waitFor(async () =>
      expect((await bridge.handlers["desktop/state"]()).state.status).toBe("off"),
    );
    expect(await session.isLocked()).toBe(false);
    await session.lock();
    expect(await session.isLocked()).toBe(true);
  });
});

describe("bridge fill/open", () => {
  it("passes on what the user chose in the launcher", async () => {
    const [{ opened }, connection] = await paired();
    const body = { request_id: "r", item_id: "a", uri: "https://shop.example", expires_at: 100 };
    connection.send({ "fill/open": body });
    await vi.waitFor(() =>
      expect(opened).toEqual([{ itemId: "a", uri: body.uri, expiresAt: 100_000 }]),
    );
  });
});

describe("bridge restart", () => {
  it("is caused by a click, and by nothing else", async () => {
    const { state, bridge, handlers, restarts } = createExtension();
    state.canConnect = false;
    await handlers["desktop/pair"]();
    handlers["desktop/connect"]();
    await vi.waitFor(() => expect(restarts).toEqual([true, false]));
    await bridge.open();
    state.isAllowed = false;
    await expect(handlers["desktop/pair"]()).rejects.toThrow();
    expect(restarts).toHaveLength(2);
    // If the restart has not helped, another one would not either.
    await bridge.pair();
    expect(restarts).toHaveLength(2);
  });

  it("goes on once with what the user has asked for just before", async () => {
    let time = 1_000_000;
    const reload = vi.fn();
    const restart = createRestart({ area: memoryArea(), now: () => time, reload });
    expect(await restart.resume()).toBeNull();
    await restart.start(true);
    expect(reload).toHaveBeenCalledOnce();
    expect(await restart.resume()).toEqual({ isPairing: true });
    expect(await restart.resume()).toBeNull();
    await restart.start(true);
    time += 60_000;
    expect(await restart.resume()).toBeNull();
  });
});
