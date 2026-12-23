import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBridge, type NativeListeners } from "@/src/bridge/client.ts";
import type { FromDesktop } from "@/src/bridge/messages.ts";
import { connectNative } from "@/src/bridge/port.ts";
import type { DesktopState } from "@/src/protocol/messages.ts";
import { createIdentity } from "../mock-host/responder.ts";
import { attacks, type Connection, type Desktop, startDesktop } from "../mock-host/scenarios.ts";
import { loadCore } from "./support/core.ts";
import { closeAll, connectTo, createDevice } from "./support/desktop.ts";

// The extension's end of the channel, against a desktop app that uses other cryptographic code.

let desktop: Desktop;
beforeEach(async () => {
  desktop = await startDesktop();
});
afterEach(async () => {
  closeAll();
  await desktop.stop();
});

function createExtension(device = createDevice()) {
  const states: DesktopState[] = [];
  const messages: FromDesktop[] = [];
  const bridge = createBridge({
    ...{ loadCore, pairings: device.pairings, version: "1.0" },
    connect: connectTo(desktop.socketPath),
    onState: (it) => states.push(it),
    onMessage: (it) => messages.push(it),
  });
  const becomes = (state: Partial<DesktopState> & object) =>
    vi.waitFor(() => expect(bridge.state()).toMatchObject(state), 3_000);
  return { ...device, bridge, states, messages, becomes };
}
type Extension = ReturnType<typeof createExtension>;

async function pair(extension: Extension): Promise<Connection> {
  await extension.bridge.pair();
  const connection = await desktop.connection();
  await extension.becomes({ status: "comparing" });
  await extension.bridge.confirm();
  connection.hello();
  await extension.becomes({ status: "connected" });
  desktop.paired = connection.peer;
  return connection;
}
/** The browser starts again, and both sides remember each other. */
async function reconnect(before: Extension): Promise<[Extension, Connection]> {
  before.bridge.disconnect();
  const extension = createExtension(before);
  const isConnected = extension.bridge.connect();
  const connection = await desktop.connection();
  connection.hello();
  expect(await isConnected).toBe(true);
  return [extension, connection];
}
const LOCK = { "lock/broadcast": { reason: "idle" } };

describe("bridge pairing", () => {
  it("shows the same words on both sides and connects after both users have confirmed", async () => {
    const extension = createExtension();
    const { bridge, pairings } = extension;
    await bridge.pair();
    const connection = await desktop.connection();
    await extension.becomes({ status: "comparing", isConfirmed: false });
    expect(bridge.state()).toMatchObject({ words: connection.fingerprint });
    expect(connection.fingerprint.split("-")).toHaveLength(5);
    expect(connection.received).toEqual([]);
    expect(bridge.send({ "lock/broadcast": { reason: "x" } })).toBe(false);

    await bridge.confirm();
    expect(await connection.next("bridge/hello")).toEqual({
      ...{ client_name: "oriel-extension", client_version: "1.0" },
    });
    expect(bridge.state()).toMatchObject({ status: "comparing", isConfirmed: true });
    expect(await pairings.isPaired()).toBe(false);
    connection.hello();
    await extension.becomes({ status: "connected" });
    expect(await pairings.isPaired()).toBe(true);
  });

  it("also takes the desktop app's yes first, and what it sends right after ours", async () => {
    const extension = createExtension();
    await extension.bridge.pair();
    const connection = await desktop.connection();
    connection.hello();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(extension.bridge.state()).toMatchObject({ status: "comparing", isConfirmed: false });
    const confirmed = extension.bridge.confirm();
    connection.send(LOCK);
    await confirmed;
    await extension.becomes({ status: "connected" });
    await vi.waitFor(() =>
      expect(extension.messages).toEqual([["lock/broadcast", { reason: "idle" }]]),
    );
  });

  it("needs no confirmation later, and keeps no readable key", async () => {
    const first = createExtension();
    const connection = await pair(first);
    const [, again] = await reconnect(first);
    expect(again.peer).toEqual(connection.peer);
    expect(again.fingerprint).not.toBe(connection.fingerprint);
    const key = first.keys.get("bridge");
    expect(key?.extractable).toBe(false);
    expect(Object.keys((await first.area.get("bridge"))["bridge"] as object).sort()).toEqual([
      ...["iv", "peer", "seeds", "v"],
    ]);
  });

  it("keeps nothing if the user cancels or the words differ", async () => {
    const extension = createExtension();
    await extension.bridge.pair();
    const connection = await desktop.connection();
    await extension.becomes({ status: "comparing" });
    extension.bridge.disconnect();
    await connection.closed;
    expect([extension.area.text(), extension.keys.size]).toEqual(["[]", 0]);
    expect(await extension.bridge.connect()).toBe(false);
  });

  it("forgets the desktop app, and pairs with new keys afterwards", async () => {
    const extension = createExtension();
    const before = await pair(extension);
    await extension.bridge.unpair();
    await before.closed;
    expect([extension.area.text(), extension.keys.size]).toEqual(["[]", 0]);
    desktop.paired = null;
    expect((await pair(extension)).peer).not.toEqual(before.peer);
  });
});

describe("bridge trust", () => {
  it.each([
    [
      "fill",
      { "fill/open": { request_id: "a", item_id: "b", uri: "https://a.test", expires_at: 1 } },
    ],
    ["lock", LOCK],
    [
      "unlock",
      { "unlock/response": { request_id: "a", account_id: "a", sealed_session_blob: [1] } },
    ],
  ])("closes when a %s message arrives before the pairing is confirmed", async (_, message) => {
    for (const isConfirmed of [false, true]) {
      const extension = createExtension();
      await extension.bridge.pair();
      const connection = await desktop.connection();
      await extension.becomes({ status: "comparing" });
      if (isConfirmed) await extension.bridge.confirm();
      connection.send(message);
      await connection.closed;
      expect(extension.bridge.state()).toEqual({ status: "off", problem: "failed" });
      expect(extension.messages).toEqual([]);
      expect(await extension.pairings.isPaired()).toBe(false);
    }
  });

  it("closes when a paired desktop app sends anything before its hello", async () => {
    const first = createExtension();
    await pair(first);
    first.bridge.disconnect();
    const extension = createExtension(first);
    const isConnected = extension.bridge.connect();
    (await desktop.connection()).send(LOCK);
    expect(await isConnected).toBe(false);
    expect(extension.messages).toEqual([]);
  });

  it("refuses another identity, sends it nothing, and stays paired with the first", async () => {
    const first = createExtension();
    await pair(first);
    first.bridge.disconnect();
    const own = desktop.identity;
    desktop.identity = createIdentity();
    const extension = createExtension(first);
    expect(await extension.bridge.connect()).toBe(false);
    expect(extension.bridge.state()).toEqual({ status: "off", problem: "identity-changed" });
    desktop.identity = own;
    // The refused handshake never got to its third message, so this is the first connection.
    await reconnect(extension);
  });

  it.each(["replay", "reorder", "tampered", "garbage", "unknown", "secondHello"] as const)(
    "closes the channel after: %s",
    async (attack) => {
      const extension = createExtension();
      const connection = await pair(extension);
      attacks[attack](connection);
      await connection.closed;
      expect(extension.bridge.state()).toEqual({ status: "off", problem: "failed" });
      // Of the two equal frames, the first one was right.
      expect(extension.messages).toHaveLength(attack === "replay" ? 1 : 0);
      expect(extension.bridge.send(LOCK)).toBe(false);
    },
  );

  it("closes on frames that are too long, or not a frame", async () => {
    for (const frame of [
      ...[null, 7, [], {}, { v: 2, data: "AAAA" }, { v: 1, data: "" }],
      ...[
        { v: 1, data: "AAAA", more: 1 },
        { v: 1, data: "A".repeat(1_398_120) },
      ],
    ]) {
      let listeners: NativeListeners | undefined;
      const sent: unknown[] = [];
      const close = vi.fn();
      const bridge = createBridge({
        ...{ loadCore, pairings: createDevice().pairings, version: "1.0" },
        connect: (it) => {
          listeners = it;
          return { close, send: (message) => sent.push(message) };
        },
        ...{ onState: () => {}, onMessage: () => {} },
      });
      await bridge.pair();
      expect(sent).toHaveLength(1);
      listeners?.onMessage(frame);
      expect(bridge.state()).toEqual({ status: "off", problem: "failed" });
      expect(close).toHaveBeenCalledOnce();
      // Nobody listens to a channel that has ended.
      listeners?.onMessage({ v: 1, error: "desktop-not-running" });
      expect(bridge.state()).toEqual({ status: "off", problem: "failed" });
      // Only the user may start another handshake.
      expect(sent).toHaveLength(1);
    }
  });
});

describe("bridge lifecycle", () => {
  it("tells why there is no connection", async () => {
    const extension = createExtension();
    const connection = await pair(extension);
    connection.close();
    await extension.becomes({ status: "off", problem: "closed" });
    // The host reports a desktop app that is not running in clear text.
    const port = { onMessage: vi.fn(), onDisconnect: vi.fn() };
    const runtime = {
      lastError: { message: "Specified native messaging host not found." },
      connectNative: () => ({
        onMessage: { addListener: port.onMessage },
        onDisconnect: { addListener: port.onDisconnect },
        ...{ postMessage: vi.fn(), disconnect: vi.fn() },
      }),
    };
    const states: DesktopState[] = [];
    const bridge = createBridge({
      ...{ loadCore, pairings: createDevice().pairings, version: "1.0" },
      connect: connectNative(runtime),
      ...{ onState: (it) => states.push(it), onMessage: () => {} },
    });
    await bridge.pair();
    port.onDisconnect.mock.calls[0]?.[0]({ error: null });
    expect(bridge.state()).toEqual({ status: "off", problem: "not-installed" });
    await bridge.pair();
    port.onDisconnect.mock.calls[1]?.[0]({ error: { message: "The host has crashed" } });
    expect(bridge.state()).toEqual({ status: "off", problem: "closed" });
    await bridge.pair();
    port.onMessage.mock.calls[2]?.[0]({ v: 1, error: "desktop-not-running" });
    expect(bridge.state()).toEqual({ status: "off", problem: "not-running" });
  });

  it("tells an agent that comes before the pairing that it is not trusted", async () => {
    const extension = createExtension();
    await extension.bridge.pair();
    const connection = await desktop.connection();
    const policy = "fill-and-submit";
    connection.send({
      "agent/fill": {
        ...{ request_id: "r", pk_ref: "p", item_id: "a", fields: [], policy },
        ...{ target_tab_selector: "active", grant_cbor: [], grant_signature: [] },
      },
    });
    expect(await connection.next("agent/fill-result")).toEqual({ Err: { code: "UntrustedPeer" } });
    await connection.closed;
    expect(extension.bridge.state().status).toBe("off");
  });

  it("gives up when nobody answers", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const close = vi.fn();
      const bridge = createBridge({
        ...{ loadCore, pairings: createDevice().pairings, version: "1.0" },
        connect: () => ({ close, send: () => {} }),
        ...{ onState: () => {}, onMessage: () => {} },
      });
      await bridge.pair();
      vi.advanceTimersByTime(9_999);
      expect(bridge.state()).toEqual({ status: "connecting" });
      vi.advanceTimersByTime(1);
      expect(bridge.state()).toEqual({ status: "off", problem: "failed" });
      expect(close).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens one connection for several requests at once", async () => {
    const first = createExtension();
    await pair(first);
    first.bridge.disconnect();
    const extension = createExtension(first);
    const all = Promise.all([extension.bridge.connect(), extension.bridge.connect()]);
    const connection = await desktop.connection();
    connection.hello();
    expect(await all).toEqual([true, true]);
    expect(await extension.bridge.connect()).toBe(true);
    expect(extension.states.filter(({ status }) => status === "connecting")).toHaveLength(1);
  });
});
