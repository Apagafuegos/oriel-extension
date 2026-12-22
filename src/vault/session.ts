import * as v from "valibot";
import { ProtocolError } from "@/src/protocol/errors.ts";
import type { Core } from "./core.ts";
import type { KeyStore } from "./key-store.ts";
import { createQueue, type StorageArea } from "./storage.ts";

// The unlocked vault. Its key is only in the memory of the cryptographic module, behind a number.
//
// The browser suspends the background after half a minute, which clears that memory. So the key is
// also in `storage.session`, encrypted with a key that nobody can read and that every unlock
// replaces. The browser keeps that area in memory, so closing it locks the vault.

const NAME = "session";
/** The longest timeout that the settings offer. No activity extends a session beyond it. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Activity is written down this often. A suspended session may end this much too early. */
const PRECISION_MS = 10_000;

const storedSchema = v.strictObject({
  v: v.literal(1),
  accountId: v.string(),
  iv: v.string(),
  blob: v.string(),
  absoluteDeadline: v.number(),
  idleDeadline: v.number(),
});
type Stored = v.InferOutput<typeof storedSchema>;

interface Live<C> {
  readonly core: C;
  readonly handle: number;
  readonly accountId: string;
  /** Milliseconds since 1970, because timers and alarms run late after the computer slept. */
  readonly absoluteDeadline: number;
  idleDeadline: number;
}

type SessionCore = Pick<Core, "export_session_blob" | "unlock_with_session_blob" | "lock">;

export interface SessionOptions<C extends SessionCore> {
  readonly loadCore: () => Promise<C>;
  /** `storage.session` */
  readonly area: StorageArea;
  readonly keys: KeyStore;
  readonly now: () => number;
  /** How long the vault stays open without activity. */
  readonly idleMs: () => Promise<number>;
  /** Asks for a call of `sweep` at a time, also if the background is suspended until then. */
  readonly wakeAt: (name: string, time: number | null) => void;
  /** Removes everything that came from the vault. */
  readonly onLocked: () => Promise<void>;
  readonly onUnlocked: () => Promise<void>;
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (it) => it.charCodeAt(0));
const toSeconds = (milliseconds: number) => BigInt(Math.floor(milliseconds / 1000));

export function createSession<C extends SessionCore>(options: SessionOptions<C>) {
  const { loadCore, area, keys, now, idleMs, wakeAt, onLocked, onUnlocked } = options;
  /** Writes happen in the order in which they were decided, so locking always has the last word. */
  const enqueue = createQueue();
  let live: Live<C> | null = null;
  let restoring: Promise<Live<C> | null> | null = null;
  /**
   * Whether a stored session may come back. Only the first use after a suspension needs that. So
   * nothing can open the vault again after it was locked, not even a deletion that failed.
   */
  let canRestore = true;
  /** Counts requests to lock. Work that began before one must not open the vault afterwards. */
  let locks = 0;

  const deadline = (it: Pick<Stored, "absoluteDeadline" | "idleDeadline">) =>
    Math.min(it.absoluteDeadline, it.idleDeadline);
  const isExpired = (it: Pick<Stored, "absoluteDeadline" | "idleDeadline">) =>
    now() >= deadline(it);

  /** Whatever is stored, or `null` if it is not a session. */
  async function read(): Promise<Stored | null | undefined> {
    const value = (await area.get(NAME))[NAME];
    if (value === undefined) return undefined;
    const parsed = v.safeParse(storedSchema, value);
    return parsed.success ? parsed.output : null;
  }

  /** Either of the two is enough to make the other useless. */
  async function erase(): Promise<void> {
    const results = await Promise.allSettled([area.remove(NAME), keys.delete(NAME)]);
    if (results.every(({ status }) => status === "rejected")) {
      throw new Error("The stored session could not be deleted");
    }
  }

  async function end(): Promise<void> {
    live?.core.lock(live.handle);
    live = null;
    canRestore = false;
    wakeAt(NAME, null);
    // Neither waits for the other: views have to close at once, also if the storage is slow.
    const results = await Promise.allSettled([enqueue(erase), onLocked()]);
    for (const result of results) if (result.status === "rejected") throw result.reason;
  }

  async function store(it: Live<C>): Promise<void> {
    if (live !== it) return;
    const { core, handle, accountId, absoluteDeadline } = it;
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    if (live !== it) return;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    // The server's epoch is not known offline, and nothing reads it back.
    const raw = core.export_session_blob(
      ...([handle, accountId, toSeconds(now()), toSeconds(absoluteDeadline), 0n] as const),
    ) as Uint8Array<ArrayBuffer>;
    try {
      const sealed = crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, raw);
      const blob = toBase64(new Uint8Array(await sealed));
      await keys.set(NAME, key);
      const stored: Stored = {
        ...{ v: 1, accountId, iv: toBase64(iv), blob, absoluteDeadline },
        idleDeadline: it.idleDeadline,
      };
      await area.set({ [NAME]: stored });
    } finally {
      raw.fill(0);
    }
  }

  async function restore(): Promise<Live<C> | null> {
    const before = locks;
    const stored = await enqueue(read);
    if (stored === undefined) return live;
    /** No second attempt and no way around the wrapping: what cannot be restored is deleted. */
    const giveUp = async () => {
      if (live === null) await end();
      return live;
    };
    if (stored === null || isExpired(stored)) return giveUp();

    const [core, key] = await Promise.all([loadCore(), keys.get(NAME).catch(() => undefined)]);
    if (key === undefined) return giveUp();
    let raw: Uint8Array<ArrayBuffer>;
    try {
      const algorithm = { name: "AES-GCM", iv: fromBase64(stored.iv) };
      raw = new Uint8Array(await crypto.subtle.decrypt(algorithm, key, fromBase64(stored.blob)));
    } catch {
      return giveUp();
    }
    // Nothing below waits, so nothing can come between these checks and the open vault.
    try {
      if (locks !== before || live !== null) return live;
      const { accountId, absoluteDeadline, idleDeadline } = stored;
      const handle = core.unlock_with_session_blob(accountId, raw, toSeconds(now()));
      live = { core, handle, accountId, absoluteDeadline, idleDeadline };
      canRestore = false;
      return live;
    } catch {
      return giveUp();
    } finally {
      raw.fill(0);
    }
  }

  async function current(): Promise<Live<C> | null> {
    if (live !== null && isExpired(live)) await end();
    if (live !== null || !canRestore) return live;
    // Several frames can wake the background at once.
    restoring ??= restore().finally(() => {
      restoring = null;
    });
    return restoring;
  }

  return {
    /**
     * Opens the vault. `unlock` returns the handle of a new session, and may ask the server for it.
     * A request to lock that arrives meanwhile wins.
     */
    async open(accountId: string, unlock: (core: C) => Promise<number>): Promise<void> {
      const before = locks;
      const [core, idle] = await Promise.all([loadCore(), idleMs()]);
      const handle = await unlock(core);
      if (locks !== before) {
        core.lock(handle);
        throw new ProtocolError("VaultLocked");
      }
      live?.core.lock(live.handle);
      const opened: Live<C> = {
        ...{ core, handle, accountId },
        ...{ absoluteDeadline: now() + MAX_AGE_MS, idleDeadline: now() + idle },
      };
      live = opened;
      canRestore = false;
      wakeAt(NAME, deadline(opened));
      // Without storage, the session ends when the browser suspends the background. An older one
      // must not come back then.
      try {
        await enqueue(() => store(opened).catch(erase));
      } catch (error) {
        await end().catch(() => {});
        throw error;
      }
      if (live === opened) await onUnlocked();
    },

    /** Runs with the open vault, or throws `VaultLocked`. Do not keep the handle. */
    async run<T>(use: (core: C, handle: number, accountId: string) => T | Promise<T>): Promise<T> {
      const it = await current();
      if (it === null) throw new ProtocolError("VaultLocked");
      return use(it.core, it.handle, it.accountId);
    },

    isLocked: async (): Promise<boolean> => (await current()) === null,

    /** The user did something, or changed the timeout. */
    async touch(): Promise<void> {
      const idle = await idleMs();
      if (live !== null && isExpired(live)) return end();
      const idleDeadline = now() + idle;
      if (live !== null) live.idleDeadline = idleDeadline;
      await enqueue(async () => {
        const stored = await read();
        if (!stored || isExpired(stored)) return;
        const change = idleDeadline - stored.idleDeadline;
        if (change >= 0 && change < PRECISION_MS) return;
        await area.set({ [NAME]: { ...stored, idleDeadline } });
        wakeAt(NAME, deadline({ ...stored, idleDeadline }));
      });
    },

    lock(): Promise<void> {
      locks++;
      return end();
    },

    /** Locks if a deadline has passed. For the alarm that `wakeAt` has asked for. */
    sweep: {
      name: NAME,
      async run(): Promise<void> {
        const it = live ?? (await enqueue(read));
        if (it === undefined) return;
        if (it === null || isExpired(it)) await end();
        else wakeAt(NAME, deadline(it));
      },
    },
  };
}
export type Session = ReturnType<typeof createSession<Core>>;
