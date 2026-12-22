import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProtocolError } from "../../src/protocol/errors.ts";
import type { AccountStore } from "../../src/vault/account.ts";
import type { CacheChange } from "../../src/vault/cache.ts";
import { NetError } from "../../src/vault/net.ts";
import { createSync } from "../../src/vault/sync.ts";
import { createLive } from "../../src/vault/ws.ts";

const TICKET = "t".repeat(43);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const folder = (n: number, revision: number) => ({
  id: uuid(n),
  envelope: "",
  revision_id: revision,
  schema_version: 1,
  deleted_at: null,
  updated_at: revision,
});
const page = (folders: unknown[], revision: number, hasMore: boolean) => ({
  items: [],
  folders,
  latest_revision: revision,
  has_more: hasMore,
});
const only = <T>(items: readonly T[]): T => {
  const [first] = items;
  if (first === undefined) throw new Error("Nothing here");
  return first;
};
const settle = () => vi.advanceTimersByTimeAsync(0);
type Socket = (path: string) => Promise<WebSocket>;
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
function syncHarness(pages: unknown[], flush = async () => undefined) {
  let cursor = 0;
  const paths: string[] = [];
  const commit = vi.fn(async (change: CacheChange) => {
    if (change.cursor !== undefined) cursor = Math.max(cursor, change.cursor);
  });
  const request = vi.fn(async (input: { path: string }) => {
    paths.push(input.path);
    const next = pages.shift();
    if (next === undefined) throw new Error("No page");
    return next;
  }) as unknown as AccountStore["request"];
  const onChanged = vi.fn();
  const flushed = vi.fn(flush);
  const cache = { cursor: async () => cursor, commit };
  return {
    sync: createSync({ cache, request, flush: flushed, onChanged }),
    commit,
    onChanged,
    flushed,
    paths,
  };
}

it("sync sends queued changes first and a failure there stops the pull", async () => {
  const { sync, flushed, paths } = syncHarness([], async () => {
    throw new ProtocolError("Offline");
  });
  await expect(sync.run()).rejects.toThrow("Offline");
  expect(flushed).toHaveBeenCalledOnce();
  expect(paths).toEqual([]);
});
it("sync stores every page, moves the cursor on and says once that something changed", async () => {
  const quiet = syncHarness([page([], 1, false)]);
  await quiet.sync.run();
  expect(quiet.onChanged).not.toHaveBeenCalled();
  const { sync, commit, onChanged, paths } = syncHarness([
    page([folder(1, 1)], 1, true),
    page([], 2, false),
  ]);
  await sync.run();
  expect(paths).toEqual(["/api/v1/sync?since=0&limit=500", "/api/v1/sync?since=1&limit=500"]);
  expect(commit).toHaveBeenCalledTimes(2);
  expect(commit).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 2 }));
  expect(onChanged).toHaveBeenCalledOnce();
  const endless = syncHarness([page([], 0, true)]);
  await expect(endless.sync.run()).rejects.toMatchObject({ status: 502 });
  const later = syncHarness([page([folder(1, 1)], 1, true)]);
  await expect(later.sync.run()).rejects.toThrow("No page");
  expect(later.onChanged).toHaveBeenCalledOnce();
});
it("sync shares one further run, also after the current one failed", async () => {
  const ok = syncHarness([page([], 0, false), page([], 0, false)]);
  const first = ok.sync.run();
  const second = ok.sync.run();
  expect(ok.sync.run()).toBe(second);
  await Promise.all([first, second]);
  expect(ok.flushed).toHaveBeenCalledTimes(2);
  let calls = 0;
  const request = vi.fn(async () => {
    calls += 1;
    if (calls === 1) throw new NetError(0);
    return page([], 0, false);
  }) as unknown as AccountStore["request"];
  const sync = createSync({
    cache: { cursor: async () => 0, commit: async () => undefined },
    request,
    flush: async () => undefined,
    onChanged: () => {},
  });
  const failed = sync.run();
  const again = sync.run();
  await expect(failed).rejects.toBeInstanceOf(NetError);
  await expect(again).resolves.toBeUndefined();
  expect(calls).toBe(2);
});
it("sync never runs twice at the same time, also for a call right after a run", async () => {
  let active = 0;
  let most = 0;
  const { sync } = syncHarness(
    Array.from({ length: 9 }, () => page([], 0, false)),
    async () => {
      most = Math.max(most, ++active);
      await settle();
      active -= 1;
      return undefined;
    },
  );
  const first = sync.run();
  const calls = [first, sync.run()];
  // Calls at every step while the first run hands over to the second.
  await first;
  for (let step = 0; step < 6; step++) {
    calls.push(sync.run());
    await Promise.resolve();
  }
  await Promise.all(calls);
  expect(most).toBe(1);
});
class FakeSocket extends EventTarget {
  path = "";
  readonly close = vi.fn(() => {
    this.dispatchEvent(new Event("close"));
  });
  open() {
    this.dispatchEvent(new Event("open"));
  }
  message(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

type LiveOptions = {
  sync?: () => Promise<void>;
  random?: () => number;
  socket?: Socket;
  request?: AccountStore["request"];
};
function liveHarness(options: LiveOptions = {}) {
  const sockets: FakeSocket[] = [];
  const ticket = vi.fn(async () => ({ ticket: TICKET }));
  const socket =
    options.socket ??
    (vi.fn(async (path: string) => {
      const made = new FakeSocket();
      made.path = path;
      sockets.push(made);
      return made as unknown as WebSocket;
    }) as unknown as Socket);
  const sync = vi.fn(options.sync ?? (async () => undefined));
  const onError = vi.fn();
  const live = createLive({
    request: options.request ?? (ticket as unknown as AccountStore["request"]),
    socket,
    sync,
    ...(options.random !== undefined && { random: options.random }),
    onError,
  });
  return { live, ticket, sync, onError, sockets };
}

it("live opens one socket, syncs on open and on vault_changed, and ignores the rest", async () => {
  const { live, ticket, sync, sockets } = liveHarness();
  live.start();
  live.start();
  await settle();
  expect(ticket).toHaveBeenCalledOnce();
  const socket = only(sockets);
  expect(socket.path).toBe(`/api/v1/sync/ws?ticket=${TICKET}`);
  socket.open();
  await settle();
  expect(sync).toHaveBeenCalledOnce();
  socket.message(JSON.stringify({ type: "vault_changed", revision_id: 1 }));
  await settle();
  expect(sync).toHaveBeenCalledTimes(2);
  for (const data of [
    "not json",
    JSON.stringify({ type: "agent_revoked", seq: 1 }),
    JSON.stringify({ type: "something_else" }),
    JSON.stringify({ type: "vault_changed" }),
    "x".repeat(4097),
    new Uint8Array([1, 2, 3]),
  ]) {
    socket.message(data);
  }
  await settle();
  expect(sync).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(1);
  live.stop();
  expect(socket.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
it("live waits longer after every failure, with jitter, up to a cap", async () => {
  const half = vi.fn(async () => {
    throw new NetError(0);
  });
  const first = liveHarness({ socket: half as unknown as Socket, random: () => 0 });
  first.live.start();
  await settle();
  await vi.advanceTimersByTimeAsync(999);
  expect(half).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(half).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1999);
  expect(half).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(half).toHaveBeenCalledTimes(3);
  first.live.stop();
  const full = vi.fn(async () => {
    throw new NetError(0);
  });
  const second = liveHarness({ socket: full as unknown as Socket, random: () => 1 });
  second.live.start();
  await settle();
  await vi.advanceTimersByTimeAsync(1999);
  expect(full).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(full).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(807_999);
  expect(full).toHaveBeenCalledTimes(9);
  await vi.advanceTimersByTimeAsync(1);
  expect(full).toHaveBeenCalledTimes(10);
  await vi.advanceTimersByTimeAsync(299_999);
  expect(full).toHaveBeenCalledTimes(10);
  await vi.advanceTimersByTimeAsync(1);
  expect(full).toHaveBeenCalledTimes(11);
  second.live.stop();
  const boom = liveHarness({
    random: () => 0,
    sync: async () => {
      throw new Error("boom");
    },
  });
  boom.live.start();
  await settle();
  const third = only(boom.sockets);
  third.open();
  await settle();
  expect(boom.sync).toHaveBeenCalledOnce();
  expect(boom.onError).toHaveBeenCalledOnce();
  expect(third.close).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1000);
  expect(boom.sockets).toHaveLength(2);
  boom.live.stop();
});
it("live starts the wait over after a connection stayed open for 30 seconds", async () => {
  const { live, ticket, sockets } = liveHarness({ random: () => 0 });
  ticket.mockRejectedValueOnce(new NetError(0));
  live.start();
  await settle();
  await vi.advanceTimersByTimeAsync(1000);
  const socket = only(sockets);
  socket.open();
  await settle();
  await vi.advanceTimersByTimeAsync(30_000);
  socket.close();
  await settle();
  await vi.advanceTimersByTimeAsync(999);
  expect(ticket).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(ticket).toHaveBeenCalledTimes(3);
  live.stop();
});
it.each(["SignInNeeded", "VaultLocked"] as const)("live ends on %s", async (code) => {
  const { live, sync, sockets } = liveHarness({
    sync: async () => {
      throw new ProtocolError(code);
    },
  });
  live.start();
  await settle();
  const socket = only(sockets);
  socket.open();
  await settle();
  expect(sync).toHaveBeenCalledOnce();
  expect(socket.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  live.stop();
});
it("live ignores a socket that it has replaced", async () => {
  const sync = vi.fn(async (): Promise<void> => {});
  const { live, sockets, ticket } = liveHarness({ sync, random: () => 0 });
  live.start();
  await settle();
  const old = only(sockets);
  // Closing takes a while when the network is gone.
  old.close.mockImplementation(() => undefined);
  sync.mockRejectedValueOnce(new NetError(0));
  old.open();
  await vi.advanceTimersByTimeAsync(1000);
  expect(sockets).toHaveLength(2);
  sockets[1]?.open();
  await settle();
  old.message(JSON.stringify({ type: "vault_changed", revision_id: 1 }));
  old.dispatchEvent(new Event("close"));
  await vi.advanceTimersByTimeAsync(600_000);
  expect(ticket).toHaveBeenCalledTimes(2);
  expect(sync).toHaveBeenCalledTimes(2);
  live.stop();
});
it("live starts nothing after stop, with a ticket or a socket under way", async () => {
  let giveTicket: (reply: { ticket: string }) => void = () => undefined;
  const request = () =>
    new Promise<{ ticket: string }>((resolve) => {
      giveTicket = resolve;
    });
  const first = liveHarness({ request: request as unknown as AccountStore["request"] });
  first.live.start();
  await settle();
  first.live.stop();
  giveTicket({ ticket: TICKET });
  await settle();
  expect(first.sockets).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  let giveSocket: (socket: WebSocket) => void = () => undefined;
  const late = new FakeSocket();
  const waiting = vi.fn(
    () =>
      new Promise<WebSocket>((resolve) => {
        giveSocket = resolve;
      }),
  );
  const second = liveHarness({ socket: waiting as unknown as Socket });
  second.live.start();
  await settle();
  second.live.stop();
  giveSocket(late as unknown as WebSocket);
  await settle();
  expect(late.close).toHaveBeenCalledOnce();
});
