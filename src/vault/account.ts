import * as v from "valibot";
import { ProtocolError } from "@/src/protocol/errors.ts";
import type { Payload } from "@/src/protocol/messages.ts";
import { fromBase64, toBase64 } from "./base64.ts";
import type { Core } from "./core.ts";
import { createNet, type Net, NetError, type NetRequest } from "./net.ts";
import { parseServerUrl } from "./server-url.ts";
import type { Session } from "./session.ts";
import { createQueue, type StorageArea } from "./storage.ts";
import { createTokens, type Tokens } from "./tokens.ts";

// Signs in and unlocks. The server never gets the password: OPAQUE proves that both sides know
// their half. After the first time, the vault opens with a record on this device, without the
// server.

const ACCOUNT = "account";
const ATTEMPTS = "unlockAttempts";
/** The server forgets about a sign-in without a second factor after this time. */
const SECOND_FACTOR_MS = 5 * 60_000;
const FREE_ATTEMPTS = 3;
const MAX_DELAY_MS = 5 * 60_000;

const text = v.pipe(v.string(), v.minLength(1));
const uuid = v.pipe(v.string(), v.uuid(), v.toLowerCase());
const base64 = v.pipe(v.string(), v.base64());

const accountSchema = v.strictObject({
  v: v.literal(1),
  server: text,
  email: text,
  userId: text,
  deviceId: text,
  /** Opens the vault together with the password. */
  unlockRecord: text,
});
export type Account = v.InferOutput<typeof accountSchema>;
const attemptsSchema = v.strictObject({ count: v.number(), retryAt: v.number() });

const tokens = {
  access_token: text,
  refresh_token: text,
  expires_in_secs: v.pipe(v.number(), v.minValue(1)),
};
const signedIn = { user_id: uuid, device_id: uuid, account_wrap: base64, ...tokens };
const REPLIES = {
  kdfParams: v.object({ kdf_params: base64 }),
  start: v.object({ login_id: uuid, message: base64 }),
  finish: v.variant("status", [
    v.object({ status: v.literal("authenticated"), confirmed_message: base64, ...signedIn }),
    v.object({
      status: v.literal("mfa_required"),
      confirmed_message: base64,
      mfa_challenge_token: text,
    }),
  ]),
  secondFactor: v.object(signedIn),
  refresh: v.object(tokens),
};
type SignedIn = v.InferOutput<typeof REPLIES.secondFactor>;

/** A sign-in that the server has accepted, except for the second factor. */
interface Pending {
  /** The copy of the module that knows `login`. */
  readonly core: Core;
  readonly net: Net;
  readonly server: string;
  readonly email: string;
  readonly password: string;
  readonly kdfParams: Uint8Array;
  readonly deviceId: string;
  readonly discardUnsaved: boolean;
  /** What the module keeps about it. Unlocks the vault once. */
  readonly login: number;
}
/** An open vault, and the copy of the module that has it. */
interface Opened {
  readonly core: Core;
  readonly handle: number;
}
interface SecondFactor extends Pending {
  readonly challenge: string;
  readonly timer: ReturnType<typeof setTimeout>;
}

export interface AccountOptions {
  /** A new copy of the module at every call, see `src/vault/core.ts`. */
  readonly loadPasswordCore: () => Promise<Core>;
  readonly session: Pick<Session, "open" | "run">;
  /** `storage.local` */
  readonly area: StorageArea;
  readonly now: () => number;
  /** Whether the browser allows a connection to a server. */
  readonly canReach: (server: string) => Promise<boolean>;
  /** How the server lists this device. */
  readonly device: { readonly name: string; readonly platform: string };
  /**
   * Removes what belongs to the previous account. Throws if it has unsaved changes, unless they
   * may be discarded, which ends the sign-in.
   */
  readonly onReplaced: (discardUnsaved: boolean) => Promise<void>;
  /** The server became reachable, or stopped being so. */
  readonly onConnection?: () => void;
}

/** Has to give the same result as the server, which only changes ASCII letters. */
const normalizeEmail = (email: string) =>
  email.trim().replace(/[A-Z]/g, (letter) => letter.toLowerCase());

const delayAfter = (failures: number) =>
  failures < FREE_ATTEMPTS ? 0 : Math.min(2 ** (failures - FREE_ATTEMPTS) * 1000, MAX_DELAY_MS);

export function createAccount(options: AccountOptions) {
  const { loadPasswordCore, session, area, now, device, canReach, onReplaced } = options;
  /** One password at a time, so that parallel attempts are delayed too. */
  const enqueue = createQueue();
  let pending: SecondFactor | null = null;
  let isOffline = false;
  /** Goes up when another account takes over, so that late answers to the previous one are lost. */
  let epoch = 0;
  let isReplacing = false;

  const toTokens = (it: v.InferOutput<typeof REPLIES.refresh>): Tokens => ({
    ...{ access: it.access_token, refresh: it.refresh_token },
    expiresAt: now() + it.expires_in_secs * 1000,
  });

  async function read(): Promise<Account | null> {
    const parsed = v.safeParse(accountSchema, (await area.get(ACCOUNT))[ACCOUNT]);
    return parsed.success ? parsed.output : null;
  }
  function setOffline(value: boolean): void {
    if (isOffline === value) return;
    isOffline = value;
    options.onConnection?.();
  }
  async function send<S extends v.GenericSchema>(net: Net, request: NetRequest<S>) {
    // A refused connection looks like a server that is down, which the user cannot do much about.
    if (!(await canReach(net.server))) throw new ProtocolError("AccessNeeded");
    try {
      const reply = await net.request(request);
      setOffline(false);
      return reply;
    } catch (error) {
      if (error instanceof NetError) setOffline(error.status === 0);
      throw error;
    }
  }
  const post = <S extends v.GenericSchema>(net: Net, path: string, body: object, reply: S) =>
    send(net, { method: "POST", path: `/api/v1/auth/${path}`, body, reply });

  const tokenStore = createTokens({
    ...{ session, area, now },
    async refresh(token) {
      const account = await read();
      if (account === null) throw new ProtocolError("SignInNeeded");
      const net = createNet(account.server);
      return toTokens(await post(net, "token/refresh", { refresh_token: token }, REPLIES.refresh));
    },
  });

  /**
   * Opens the vault of `handle` in another copy of the module, like the session does after the
   * browser has suspended the background. The key is outside of both for that moment.
   */
  function transfer(from: Core, handle: number, to: Core, userId: string): number {
    const seconds = BigInt(Math.floor(now() / 1000));
    const raw = from.export_session_blob(handle, userId, seconds, seconds + 60n, 0n);
    try {
      return to.unlock_with_session_blob(userId, raw, seconds);
    } finally {
      raw.fill(0);
    }
  }

  /** Every handle that the module gives out has to be used or dropped. */
  function dropPending(): void {
    if (pending === null) return;
    clearTimeout(pending.timer);
    pending.core.opaque_cancel(pending.login);
    pending = null;
  }

  async function finish(it: Pending, reply: SignedIn): Promise<void> {
    const { core, server, email, password, kdfParams, deviceId, login } = it;
    const { user_id: userId, device_id, account_wrap } = reply;
    if (device_id !== deviceId) {
      core.opaque_cancel(login);
      throw new ProtocolError("ServerError");
    }
    await session.open(userId, async (main) => {
      const opened = await core.unlock_with_account_wrap(login, fromBase64(account_wrap));
      let record: Uint8Array;
      let handle: number;
      try {
        record = await core.create_unlock_record(
          ...([opened, email, deviceId, password, kdfParams] as const),
        );
        handle = transfer(core, opened, main, userId);
      } finally {
        core.lock(opened);
      }
      try {
        const before = await read();
        if (before !== null && (before.userId !== userId || before.server !== server)) {
          epoch += 1;
          isReplacing = true;
          await onReplaced(it.discardUnsaved);
        }
        // The account comes last. Until then, the next start would still know the previous one.
        await tokenStore.replace(main, handle, userId, toTokens(reply));
        const unlockRecord = toBase64(record);
        const account: Account = { v: 1, server, email, userId, deviceId, unlockRecord };
        await area.set({ [ACCOUNT]: account });
        await area.remove(ATTEMPTS);
        return handle;
      } catch (error) {
        main.lock(handle);
        throw error;
      } finally {
        isReplacing = false;
      }
    });
  }

  async function signIn(payload: Payload<"auth/sign-in">): Promise<"second-factor" | "done"> {
    const server = parseServerUrl(payload.serverUrl);
    const email = normalizeEmail(payload.email);
    const { password, discardUnsaved = false } = payload;
    dropPending();
    const [core, before] = await Promise.all([loadPasswordCore(), read()]);
    // The server refuses a device that already belongs to another user.
    const isSame = before?.server === server && before.email === email;
    const deviceId = isSame ? before.deviceId : crypto.randomUUID();
    const net = createNet(server);

    /** Runs one step of the module, and tells it when the server does not answer. */
    const step = async <T>(
      result: Promise<{ handle: number; message: Uint8Array; free(): void }>,
      ask: (message: string) => Promise<T>,
    ) => {
      const it = await result.catch(() => {
        throw new ProtocolError("AuthenticationFailed");
      });
      const { handle, message } = it;
      it.free();
      try {
        return { handle, reply: await ask(toBase64(message)) };
      } catch (error) {
        core.opaque_cancel(handle);
        throw error;
      }
    };

    const params = await post(net, "kdf-params", { email }, REPLIES.kdfParams);
    const kdfParams = fromBase64(params.kdf_params);
    const started = await step(core.opaque_login_start(email, password, kdfParams), (message) =>
      post(
        ...([net, "login/start"] as const),
        {
          ...{ email, message, device_id: deviceId },
          ...{ device_name: device.name, device_platform: device.platform },
        },
        REPLIES.start,
      ),
    );
    const finished = await step(
      core.opaque_login_finish(started.handle, fromBase64(started.reply.message)),
      (message) =>
        post(net, "login/finish", { login_id: started.reply.login_id, message }, REPLIES.finish),
    );
    const { reply } = finished;
    // Proves that the server knows the account, and is not somebody who only claims to.
    const login = await core
      .opaque_login_confirm(finished.handle, fromBase64(reply.confirmed_message))
      .catch(() => {
        throw new ProtocolError("AuthenticationFailed");
      });
    const accepted = {
      ...{ core, net, server, email, password, kdfParams, deviceId, login },
      discardUnsaved,
    };
    if (reply.status === "authenticated") {
      await finish(accepted, reply);
      return "done";
    }
    dropPending();
    const timer = setTimeout(dropPending, SECOND_FACTOR_MS);
    pending = { ...accepted, challenge: reply.mfa_challenge_token, timer };
    return "second-factor";
  }

  async function secondFactor(payload: Payload<"auth/second-factor">): Promise<void> {
    const it = pending;
    if (it === null) throw new ProtocolError("SignInNeeded");
    const code =
      payload.method === "totp" ? { totp_code: payload.code } : { recovery_code: payload.code };
    // After a wrong code, the user can try another one.
    const reply = await post(
      ...([it.net, "mfa/verify"] as const),
      { mfa_challenge_token: it.challenge, ...code },
      REPLIES.secondFactor,
    );
    if (pending !== it) throw new ProtocolError("SignInNeeded");
    clearTimeout(it.timer);
    pending = null;
    await finish(it, reply);
  }

  async function readAttempts() {
    const parsed = v.safeParse(attemptsSchema, (await area.get(ATTEMPTS))[ATTEMPTS]);
    const { count, retryAt } = parsed.success ? parsed.output : { count: 0, retryAt: 0 };
    // The clock may have been wrong when this was written.
    return { count, retryAt: Math.min(retryAt, now() + MAX_DELAY_MS) };
  }

  /**
   * Opens the vault with the password. Wrong ones make the next attempt wait, whatever they were
   * for. `use` gets how to open it, in a copy of the module that is only for this attempt, and has
   * to lock it there.
   */
  async function attempt(
    password: string,
    use: (userId: string, open: () => Promise<Opened>) => Promise<void>,
  ): Promise<void> {
    const account = await read();
    if (account === null) throw new ProtocolError("SignInNeeded");
    const { count, retryAt } = await readAttempts();
    if (retryAt > now()) throw new ProtocolError("TooManyAttempts");
    // Counted before the attempt, so that stopping the background does not make it free.
    const next = { count: count + 1, retryAt: now() + delayAfter(count + 1) };
    await area.set({ [ATTEMPTS]: next });
    const { userId, email, deviceId, unlockRecord } = account;
    await use(userId, async () => {
      const core = await loadPasswordCore();
      const handle = await core
        .unlock_with_password(email, deviceId, password, fromBase64(unlockRecord))
        .catch(() => {
          throw new ProtocolError("AuthenticationFailed");
        });
      await area.remove(ATTEMPTS).catch(() => {});
      return { core, handle };
    });
  }
  const unlock = (password: string) =>
    attempt(password, (userId, open) =>
      session.open(userId, async (main) => {
        const { core, handle } = await open();
        try {
          return transfer(core, handle, main, userId);
        } finally {
          core.lock(handle);
        }
      }),
    );
  async function check(password: string): Promise<void> {
    // Before anything is counted as an attempt.
    await session.run(() => {});
    await attempt(password, (userId, open) =>
      session.run(async (_core, _handle, accountId) => {
        if (accountId !== userId) throw new ProtocolError("VaultLocked");
        const { core, handle } = await open();
        core.lock(handle);
      }),
    );
  }

  return {
    read,
    signIn: (payload: Payload<"auth/sign-in">) => enqueue(() => signIn(payload)),
    secondFactor: (payload: Payload<"auth/second-factor">) => enqueue(() => secondFactor(payload)),
    /** Opens the vault on this device. Works without the server. */
    unlock: (password: string) => enqueue(() => unlock(password)),
    /** Whether this is the master password of the vault, which is already open. Throws if not. */
    check: (password: string) => enqueue(() => check(password)),
    /** Forgets a sign-in that still needs its second factor, for example when the vault locks. */
    cancel: dropPending,

    /** A request in the name of the user. Needs the unlocked vault. */
    async request<S extends v.GenericSchema>(request: Omit<NetRequest<S>, "token">) {
      const started = epoch;
      /**
       * The cache would mix up two vaults, and a server would get the token of another one. Looks
       * like a server that does not answer, so that the caller tries again later.
       */
      const sameAccount = <T>(value: T): T => {
        if (isReplacing || epoch !== started) throw new NetError(0);
        return value;
      };
      const account = sameAccount(await read());
      if (account === null) throw new ProtocolError("SignInNeeded");
      const net = createNet(account.server);
      const token = sameAccount(await tokenStore.access());
      try {
        return sameAccount(await send(net, { ...request, token }));
      } catch (error) {
        if (!(error instanceof NetError) || error.status !== 401) throw error;
        const renewed = sameAccount(await tokenStore.access(token));
        return sameAccount(await send(net, { ...request, token: renewed }));
      }
    },
    /** A connection to a path with a ticket. */
    async socket(path: string): Promise<WebSocket> {
      const account = await read();
      if (account === null) throw new ProtocolError("SignInNeeded");
      return createNet(account.server).socket(path);
    },

    async state() {
      const [account, hasTokens, { retryAt }] = await Promise.all([
        ...([read(), tokenStore.exist(), readAttempts()] as const),
      ]);
      return {
        isSignedOut: account === null,
        offline: isOffline,
        signInNeeded: account !== null && !hasTokens,
        retryAt: retryAt > now() ? retryAt : null,
      };
    },
  };
}
export type AccountStore = ReturnType<typeof createAccount>;
