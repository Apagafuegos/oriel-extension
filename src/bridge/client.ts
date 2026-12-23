import type { DesktopProblem, DesktopState } from "@/src/protocol/messages.ts";
import type { Core } from "@/src/vault/core.ts";
import { readFrame, toFrame } from "./frame.ts";
import type { PairingStore } from "./identity.ts";
import { type FromDesktop, readMessage, type ToDesktop } from "./messages.ts";

// The extension's end of the encrypted channel to the desktop app. The native host in between is a
// relay that anybody can start, so nothing it says is trusted. Any frame that is not exactly the
// next one ends the channel: a new one costs a second, and guessing what happened costs more.

const HANDSHAKE_MS = 10_000;
/** How long the user may compare the words. */
const COMPARE_MS = 5 * 60_000;

/** A connection to the native host. It reports its end once, unless `close` was called. */
export interface NativePort {
  send(message: unknown): void;
  close(): void;
}
export interface NativeListeners {
  readonly onMessage: (message: unknown) => void;
  readonly onClose: (reason: "not-installed" | "closed") => void;
}

type BridgeCore = Pick<
  Core,
  | ("bridge_identity_create" | "bridge_identity_export" | "bridge_identity_import")
  | ("bridge_handshake_start" | "bridge_handshake_finish" | "bridge_close")
  | ("bridge_fingerprint" | "bridge_peer_identity")
  | ("bridge_seal" | "bridge_open" | "bridge_encode" | "bridge_decode")
  | ("bridge_unlock_start" | "bridge_unlock_finish")
>;

export interface BridgeOptions {
  readonly loadCore: () => Promise<BridgeCore>;
  readonly pairings: PairingStore;
  readonly connect: (listeners: NativeListeners) => NativePort;
  readonly version: string;
  readonly onState: (state: DesktopState) => void;
  /** Only from the paired desktop app. `reply` reaches the same connection, or nobody. */
  readonly onMessage: (
    message: FromDesktop,
    reply: (message: ToDesktop) => boolean,
    /** The keys of the desktop app, which are the pinned ones. */
    peer: Uint8Array,
  ) => void;
}

/** One connection from its first to its last frame. */
interface Channel {
  readonly port: NativePort;
  readonly core: BridgeCore;
  /** Missing while pairing. */
  readonly pinned: Uint8Array | null;
  readonly identity: number;
  /** Of the module: first the handshake, then the transport. */
  handle: number;
  step: "handshake" | "comparing" | "hello" | "open";
  /** The desktop app says hello when its user has confirmed. */
  hasHello: boolean;
  isConfirmed: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export function createBridge(options: BridgeOptions) {
  const { loadCore, pairings, connect, version, onState, onMessage } = options;
  let state: DesktopState = { status: "off", problem: null };
  let channel: Channel | null = null;
  /** Goes up with every new attempt, so that a slower earlier one gives up. */
  let attempt = 0;
  const waiting = new Set<(isConnected: boolean) => void>();

  function setState(next: DesktopState): void {
    state = next;
    if (next.status === "connected" || next.status === "off") {
      const isConnected = next.status === "connected";
      for (const tell of waiting) tell(isConnected);
      waiting.clear();
    }
    onState(next);
  }

  function end(problem: DesktopProblem | null): void {
    attempt += 1;
    const it = channel;
    channel = null;
    if (it !== null) {
      clearTimeout(it.timer);
      it.core.bridge_close(it.handle);
      it.core.bridge_close(it.identity);
      it.port.close();
    }
    if (it !== null || state.status !== "off") setState({ status: "off", problem });
  }

  function limit(it: Channel, milliseconds: number): void {
    clearTimeout(it.timer);
    it.timer = setTimeout(() => {
      if (channel === it) end("failed");
    }, milliseconds);
  }

  function post(it: Channel, message: ToDesktop): void {
    const sealed = it.core.bridge_seal(it.handle, it.core.bridge_encode(JSON.stringify(message)));
    it.port.send(toFrame(sealed));
  }
  const sayHello = (it: Channel) =>
    post(it, { "bridge/hello": { client_name: "oriel-extension", client_version: version } });

  function opened(it: Channel): void {
    clearTimeout(it.timer);
    it.step = "open";
    setState({ status: "connected" });
  }

  /** Both users have said yes. From now on, only this desktop app is accepted. */
  async function pin(it: Channel): Promise<void> {
    // Before the first wait, because the desktop app may go on at once.
    it.step = "open";
    clearTimeout(it.timer);
    const peer = it.core.bridge_peer_identity(it.handle);
    await pairings.save(it.core, { identity: it.identity, peer });
    // The user may have cancelled meanwhile. Then this pairing must not stay.
    if (channel === it) setState({ status: "connected" });
    else await pairings.remove();
  }

  function onFrame(it: Channel, content: Uint8Array): void {
    const { core, pinned } = it;
    if (it.step === "handshake") {
      const step = core.bridge_handshake_finish(it.handle, it.identity, content, pinned);
      it.handle = step.handle;
      it.port.send(toFrame(step.message));
      if (pinned === null) {
        it.step = "comparing";
        limit(it, COMPARE_MS);
        const words = core.bridge_fingerprint(it.handle);
        setState({ status: "comparing", words, isConfirmed: false });
      } else {
        it.step = "hello";
        sayHello(it);
      }
      return;
    }
    const message = readMessage(core.bridge_decode(core.bridge_open(it.handle, content)));
    if (it.step === "open") {
      if (message[0] === "bridge/hello") throw new Error("A second hello");
      const reply = (answer: ToDesktop) => {
        if (channel !== it) return false;
        post(it, answer);
        return true;
      };
      onMessage(message, reply, core.bridge_peer_identity(it.handle));
      return;
    }
    // Whoever asks for anything before both users have confirmed is not trusted.
    if (message[0] === "agent/fill") {
      post(it, { "agent/fill-result": { Err: { code: "UntrustedPeer" } } });
    }
    if (message[0] !== "bridge/hello" || it.hasHello) throw new Error("Not paired yet");
    it.hasHello = true;
    if (it.step === "hello") opened(it);
    else if (it.isConfirmed) void pin(it).catch(() => channel === it && end("failed"));
  }

  async function open(isPairing: boolean): Promise<void> {
    end(null);
    const own = attempt;
    setState({ status: "connecting" });
    let identity: number | null = null;
    try {
      const core = await loadCore();
      const pairing = isPairing ? null : await pairings.load(core);
      identity = pairing?.identity ?? null;
      if (attempt !== own) {
        if (identity !== null) core.bridge_close(identity);
        return;
      }
      if (!isPairing && pairing === null) return end(null);
      identity ??= core.bridge_identity_create();
      const first = core.bridge_handshake_start(identity);
      const port = connect({
        onMessage: (message) => receive(message),
        onClose: (reason) => {
          if (channel === it) end(reason);
        },
      });
      const it: Channel = {
        ...{ port, core, identity, handle: first.handle, pinned: pairing?.peer ?? null },
        ...{ step: "handshake", hasHello: false, isConfirmed: false, timer: undefined },
      };
      const receive = (message: unknown) => {
        if (channel !== it) return;
        try {
          const content = readFrame(message);
          if (content === null) end("not-running");
          else onFrame(it, content);
        } catch (error) {
          end(String(error).includes("untrusted peer") ? "identity-changed" : "failed");
        }
      };
      channel = it;
      limit(it, HANDSHAKE_MS);
      port.send(toFrame(first.message));
    } catch {
      if (attempt === own) end("failed");
    }
  }

  return {
    state: () => state,
    isPaired: pairings.isPaired,
    /**
     * Starts a pairing. The words follow in the state. An earlier pairing stays until the end.
     *
     * Only the user may cause this, and nothing here tries again after a failure: every handshake
     * gives an attacker in the middle one more guess at the words.
     */
    pair: () => open(true),
    /** The user says that both applications show the same words. */
    async confirm(): Promise<void> {
      const it = channel;
      if (it?.step !== "comparing" || it.isConfirmed) return;
      it.isConfirmed = true;
      sayHello(it);
      if (it.hasHello) return pin(it);
      if (state.status === "comparing") setState({ ...state, isConfirmed: true });
    },
    /** Resolves to whether the paired desktop app is connected. */
    async connect(): Promise<boolean> {
      if (state.status === "connected") return true;
      // Nothing else may end a pairing that the user is in the middle of.
      if (state.status === "comparing" || !(await pairings.isPaired())) return false;
      return new Promise((resolve) => {
        waiting.add(resolve);
        if (state.status === "off") void open(false);
      });
    },
    disconnect: () => end(null),
    async unpair(): Promise<void> {
      end(null);
      await pairings.remove();
    },
    /** Returns whether it was sent. */
    send(message: ToDesktop): boolean {
      if (channel?.step !== "open") return false;
      post(channel, message);
      return true;
    },
  };
}
export type Bridge = ReturnType<typeof createBridge>;
