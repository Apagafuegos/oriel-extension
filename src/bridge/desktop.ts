import { ProtocolError } from "@/src/protocol/errors.ts";
import type { DesktopState, DesktopUnlock, DesktopView } from "@/src/protocol/messages.ts";
import type { Session } from "@/src/vault/session.ts";
import { type BridgeOptions, createBridge } from "./client.ts";
import type { AgentFillResult, FromDesktop, ToDesktop } from "./messages.ts";

// What the extension and the paired desktop app do for each other: unlock on request, lock together,
// and open the login that the user chose in the launcher. Losing the connection changes nothing about the vault.

/** How long the user has for the question of the desktop app. */
const ANSWER_MS = 2 * 60_000;

type Bodies = { [M in FromDesktop as M[0]]: M[1] };
export interface DesktopOptions extends Omit<BridgeOptions, "onState" | "onMessage"> {
  readonly session: Pick<Session, "open" | "lock" | "isLocked">;
  /** `null` before the first sign-in. */
  readonly accountId: () => Promise<string | null>;
  readonly isAllowed: () => Promise<boolean>;
  /** Whether this background can start the native host, once it is allowed. */
  readonly canConnect: () => boolean;
  /** Starts the extension again, and then goes on with what the user has asked for. */
  readonly restart: (isPairing: boolean) => Promise<void>;
  readonly locksTogether: () => Promise<boolean>;
  readonly now: () => number;
  /** The user has chosen a login in the launcher. The time is in milliseconds. */
  readonly onOpen: (it: { itemId: string; uri: string; expiresAt: number }) => Promise<void>;
  /** An agent wants a login to be filled. `peer` are the keys of the paired desktop app. */
  readonly onAgentFill: (
    request: Bodies["agent/fill"],
    peer: Uint8Array,
  ) => Promise<AgentFillResult>;
  readonly onView: (view: DesktopView) => void;
  /** Whether to call `open` from time to time, because the paired desktop app is not running. */
  readonly onAway: (isAway: boolean) => void;
  readonly onError: (error: unknown) => void;
}

export function createDesktop(options: DesktopOptions) {
  const {
    session,
    accountId,
    isAllowed,
    canConnect,
    restart,
    locksTogether,
    now,
    onView,
    onAway,
    onError,
    onOpen,
    onAgentFill,
  } = options;
  const { loadCore, pairings, connect, version } = options;
  const waiting = new Map<string, (reply: Bodies["unlock/response"] | null) => void>();
  /** The desktop app has asked for the lock that is going on, so it needs no message about it. */
  let isLockingForDesktop = false;

  const view = async (state: DesktopState): Promise<DesktopView> => {
    const isPaired = await pairings.isPaired();
    // The user can take the permission back in the browser at any time.
    if (isPaired && state.status === "off" && !(await isAllowed())) {
      return { isPaired, state: { status: "off", problem: "not-allowed" } };
    }
    return { isPaired, state };
  };
  const report = (work: Promise<unknown>) => void work.catch(onError);
  const bridge = createBridge({
    ...{ loadCore, pairings, connect, version },
    onState(state) {
      if (state.status === "off") {
        for (const answer of waiting.values()) answer(null);
        waiting.clear();
      }
      report(announce());
    },
    onMessage(message, reply, peer) {
      const [type, body] = message;
      if (type === "lock/broadcast") report(lockForDesktop());
      // An answer that comes too late has nobody waiting for it.
      if (type === "unlock/response") waiting.get(body.request_id)?.(body);
      if (type === "agent/fill") {
        report(onAgentFill(body, peer).then((it) => reply({ "agent/fill-result": it })));
      }
      if (type === "fill/open") {
        const { item_id: itemId, uri, expires_at } = body;
        report(onOpen({ itemId, uri, expiresAt: expires_at * 1000 }));
      }
    },
  });
  /** Always the state of now, because the views are read one after the other. */
  const announce = async () => {
    const now = await view(bridge.state());
    onView(now);
    if (now.state.status === "off") {
      const { problem } = now.state;
      onAway(now.isPaired && (problem === "closed" || problem === "not-running"));
    } else if (now.state.status === "connected") onAway(false);
  };

  async function lockForDesktop(): Promise<void> {
    if (!(await locksTogether())) return;
    isLockingForDesktop = true;
    try {
      await session.lock();
    } finally {
      isLockingForDesktop = false;
    }
  }

  function request(id: string, message: ToDesktop): Promise<Bodies["unlock/response"] | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => answer(null), ANSWER_MS);
      const answer = (reply: Bodies["unlock/response"] | null) => {
        clearTimeout(timer);
        waiting.delete(id);
        resolve(reply);
      };
      waiting.set(id, answer);
      if (!bridge.send(message)) answer(null);
    });
  }

  async function unlock(): Promise<DesktopUnlock> {
    const account = await accountId();
    if (account === null || !(await isAllowed()) || !(await bridge.connect())) return "unavailable";
    const core = await loadCore();
    // Several views may ask at the same time, but the user should answer only once.
    if (waiting.size > 0) return "denied";
    const { handle: key, message: responseKey } = core.bridge_unlock_start();
    try {
      const id = crypto.randomUUID();
      const reply = await request(id, {
        "unlock/request": { request_id: id, reason: "unlock", response_key: [...responseKey] },
      });
      if (reply === null) return bridge.state().status === "connected" ? "denied" : "unavailable";
      if (reply.sealed_session_blob === null) return "denied";
      if (reply.account_id !== account) return "other-account";
      const sealed = Uint8Array.from(reply.sealed_session_blob);
      let isRefused = false;
      await session
        .open(account, async () => {
          try {
            const time = BigInt(Math.floor(now() / 1000));
            return core.bridge_unlock_finish(key, account, sealed, time);
          } catch (error) {
            // Damaged, expired, sealed to another key, or not of the account that the answer names.
            isRefused = true;
            throw error;
          }
        })
        .catch((error) => {
          if (!isRefused) throw error;
        });
      return isRefused ? "failed" : "unlocked";
    } finally {
      // Nothing is left of it after an answer. Without one, nobody may use it later.
      core.bridge_close(key);
    }
  }

  async function open(): Promise<void> {
    if (await isAllowed()) await bridge.connect();
  }

  /** Only for a click, because a restart locks the vault. */
  async function connectAgain(): Promise<void> {
    if ((await isAllowed()) && !canConnect()) await restart(false);
    else await open();
  }

  return {
    /** Connects to the paired desktop app, if there is one and it is not connected yet. */
    open,
    /** After a restart that the user has caused by pairing. Never restarts again. */
    pair: bridge.pair,
    /** Call this whenever the vault was locked. */
    async locked(reason: string): Promise<void> {
      if (isLockingForDesktop || !(await locksTogether())) return;
      bridge.send({ "lock/broadcast": { reason } });
    },
    handlers: {
      "desktop/state": () => view(bridge.state()),
      "desktop/pair": async () => {
        if (!(await isAllowed())) throw new ProtocolError("Unauthorized");
        await (canConnect() ? bridge.pair() : restart(true));
        return null;
      },
      "desktop/confirm": async () => {
        await bridge.confirm();
        return null;
      },
      // The views follow the state, so nobody has to wait for the end of it.
      "desktop/connect": () => {
        report(connectAgain());
        return null;
      },
      "desktop/disconnect": async () => {
        bridge.disconnect();
        return null;
      },
      "desktop/unpair": async () => {
        await bridge.unpair();
        await announce();
        return null;
      },
      "desktop/unlock": unlock,
    },
  };
}
