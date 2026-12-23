import * as v from "valibot";
import { type ErrorCode, ProtocolError } from "@/src/protocol/errors.ts";
import type {
  Device,
  Payload,
  RecoveryCodes,
  TwoStep,
  TwoStepSetup,
} from "@/src/protocol/messages.ts";
import { fromBase64, toBase64 } from "./base64.ts";
import type { Core } from "./core.ts";
import { createNet, type Net, NetError, type NetRequest } from "./net.ts";
import { parseServerUrl } from "./server-url.ts";
import type { Session } from "./session.ts";
import { createQueue, type StorageArea } from "./storage.ts";
import { createTokens, type Tokens } from "./tokens.ts";

// Signs in and unlocks. The server never gets the password: OPAQUE proves that both sides know
// their half. After the first time, the vault opens with a record on this device, without the
// server. Everything that changes the account itself asks the server to check the password again.

const ACCOUNT = "account";
const ATTEMPTS = "unlockAttempts";
/** The server forgets about a sign-in without a second factor after this time. */
const SECOND_FACTOR_MS = 5 * 60_000;
const FREE_ATTEMPTS = 3;
const MAX_DELAY_MS = 5 * 60_000;
/** The browser suspends the background after half a minute without any event. */
const STAY_AWAKE_MS = 20_000;
/** Of 0 to 4. From here on, guessing takes long even with the data of the server. */
const MIN_STRENGTH = 3;

const text = v.pipe(v.string(), v.minLength(1));
const uuid = v.pipe(v.string(), v.uuid(), v.toLowerCase());
const base64 = v.pipe(v.string(), v.base64());

const accountSchema = v.strictObject({
  v: v.literal(1),
  server: text,
  email: text,
  userId: text,
  deviceId: text,
  /** Opens the vault together with the password. `null` after signing out. */
  unlockRecord: v.nullable(text),
});
type Stored = v.InferOutput<typeof accountSchema>;
export type Account = Stored & { readonly unlockRecord: string };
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
  message: v.object({ message: base64 }),
  registered: v.object({ user_id: uuid }),
  account: v.object({
    kdf_params: base64,
    two_step: v.nullable(v.object({ recovery_codes_remaining: v.number() })),
  }),
  proof: v.object({ confirmed_message: base64, proof: text }),
  twoStepSetup: v.object({ secret: text, uri: text }),
  recoveryCodes: v.object({ recovery_codes: v.array(text) }),
  devices: v.object({
    devices: v.array(
      v.object({ id: uuid, name: v.string(), last_seen_at: v.number(), current: v.boolean() }),
    ),
  }),
  nothing: v.object({}),
};
/** Why the server refused something, as far as the user can do something about it. */
const REASONS: Readonly<Record<string, ErrorCode>> = {
  account_already_exists: "AccountExists",
  registration_closed: "RegistrationClosed",
  wrong_password: "AuthenticationFailed",
  wrong_code: "WrongCode",
  proof_expired: "ConfirmationExpired",
};
const reasonSchema = v.object({ reason: v.string() });
function reasonOf(error: unknown): string | null {
  if (!(error instanceof NetError)) return null;
  const parsed = v.safeParse(reasonSchema, error.details);
  return parsed.success ? parsed.output.reason : null;
}
/** Runs a request, and says why the server refused it. */
const explained = <T>(request: Promise<T>): Promise<T> =>
  request.catch((error) => {
    const code = REASONS[reasonOf(error) ?? ""];
    throw code === undefined ? error : new ProtocolError(code);
  });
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
  readonly awake: ReturnType<typeof setInterval>;
}

export interface AccountOptions {
  /** A new copy of the module at every call, see `src/vault/core.ts`. */
  readonly loadPasswordCore: () => Promise<Core>;
  readonly session: Pick<Session, "open" | "run" | "lock">;
  /** `storage.local` */
  readonly area: StorageArea;
  readonly now: () => number;
  /** Whether the browser allows a connection to a server. */
  readonly canReach: (server: string) => Promise<boolean>;
  /** How the server lists this device. */
  readonly device: () => Promise<{ readonly name: string; readonly platform: string }>;
  /** Keeps the browser from suspending the background for a while. */
  readonly stayAwake?: () => void;
  /**
   * Removes what belongs to the previous account. Throws if it has unsaved changes, unless they
   * may be discarded, which ends the sign-in.
   */
  readonly onReplaced: (discardUnsaved: boolean) => Promise<void>;
  /** This device was signed out, here or on another one. The vault is locked already. */
  readonly onSignedOut: () => Promise<void>;
  /** The server became reachable, or stopped being so. */
  readonly onConnection?: () => void;
}

/** Has to give the same result as the server, which only changes ASCII letters. */
const normalizeEmail = (email: string) =>
  email.trim().replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/** What an attacker would try first. */
const guessesFrom = (email: string) => [email, ...email.split(/[@.+_-]/)].filter((it) => it !== "");

/** The server cannot check this, because it never sees the password. */
function assertStrong(core: Core, password: string, email: string): void {
  const report = JSON.parse(core.strength(password, JSON.stringify(guessesFrom(email))));
  if (!(report.score >= MIN_STRENGTH)) throw new ProtocolError("WeakPassword");
}

/** Runs one step of the module, and tells it when the server does not answer. */
async function step<T>(
  core: Core,
  result: Promise<{ handle: number; message: Uint8Array; free(): void }>,
  ask: (message: string) => Promise<T>,
) {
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
}
/** Proves that the server knows the account, and is not somebody who only claims to. */
const confirmLogin = (core: Core, handle: number, confirmation: string) =>
  core.opaque_login_confirm(handle, fromBase64(confirmation)).catch(() => {
    throw new ProtocolError("AuthenticationFailed");
  });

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

  /** Also after signing out, so that signing in again finds what this device still has. */
  async function readStored(): Promise<Stored | null> {
    const parsed = v.safeParse(accountSchema, (await area.get(ACCOUNT))[ACCOUNT]);
    return parsed.success ? parsed.output : null;
  }
  async function read(): Promise<Account | null> {
    const stored = await readStored();
    if (stored === null || stored.unlockRecord === null) return null;
    return { ...stored, unlockRecord: stored.unlockRecord };
  }
  async function readSignedIn(): Promise<Account> {
    const account = await read();
    if (account === null) throw new ProtocolError("SignInNeeded");
    return account;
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
      const net = createNet((await readSignedIn()).server);
      return toTokens(await post(net, "token/refresh", { refresh_token: token }, REPLIES.refresh));
    },
    onEnded(error) {
      if (reasonOf(error) === "device_revoked") void enqueue(endRevoked).catch(() => {});
    },
  });

  /** Without the record, the password no longer opens anything on this device. */
  async function forget(): Promise<void> {
    const stored = await readStored();
    if (stored === null) return;
    epoch += 1;
    await area.set({ [ACCOUNT]: { ...stored, unlockRecord: null } satisfies Stored });
    await tokenStore.clear();
    await area.remove(ATTEMPTS);
    await session.lock();
    await options.onSignedOut();
  }
  async function endRevoked(): Promise<void> {
    // The user may have signed in again meanwhile.
    if (!(await tokenStore.exist())) await forget();
  }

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

  function stopTimers(it: SecondFactor): void {
    clearTimeout(it.timer);
    clearInterval(it.awake);
  }
  /** Every handle that the module gives out has to be used or dropped. */
  function dropPending(): void {
    if (pending === null) return;
    stopTimers(pending);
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
        const before = await readStored();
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

  async function register(payload: Payload<"auth/register">): Promise<void> {
    const server = parseServerUrl(payload.serverUrl);
    const email = normalizeEmail(payload.email);
    const { password } = payload;
    const core = await loadPasswordCore();
    assertStrong(core, password, email);
    const net = createNet(server);
    const { handle, reply } = await step(
      core,
      core.opaque_register_start(email, password, core.default_kdf_params()),
      (message) => explained(post(net, "register/start", { email, message }, REPLIES.message)),
    );
    const made = await core.opaque_register_finish(handle, fromBase64(reply.message));
    // Signing in opens the vault from what the server has stored, which proves that it can.
    core.lock(made.session);
    const body = {
      ...{ email, message: toBase64(made.message), account_wrap: toBase64(made.account_wrap) },
      public_xwing: toBase64(made.public_xwing),
      public_ed25519: toBase64(made.public_ed25519),
      public_mldsa65: toBase64(made.public_mldsa65),
      wrapped_keypair: toBase64(made.wrapped_keypair),
    };
    made.free();
    await explained(post(net, "register/finish", body, REPLIES.registered));
    await signIn(payload);
  }

  async function signIn(payload: Payload<"auth/sign-in">): Promise<"second-factor" | "done"> {
    const server = parseServerUrl(payload.serverUrl);
    const email = normalizeEmail(payload.email);
    const { password, discardUnsaved = false } = payload;
    dropPending();
    const [core, before, { name, platform }] = await Promise.all([
      ...([loadPasswordCore(), readStored(), device()] as const),
    ]);
    // The server refuses a device that already belongs to another user.
    const isSame = before?.server === server && before.email === email;
    const deviceId = isSame ? before.deviceId : crypto.randomUUID();
    const net = createNet(server);

    const params = await post(net, "kdf-params", { email }, REPLIES.kdfParams);
    const kdfParams = fromBase64(params.kdf_params);
    const started = await step(
      core,
      core.opaque_login_start(email, password, kdfParams),
      (message) =>
        post(
          ...([net, "login/start"] as const),
          {
            ...{ email, message, device_id: deviceId },
            ...{ device_name: name, device_platform: platform },
          },
          REPLIES.start,
        ),
    );
    const finished = await step(
      core,
      core.opaque_login_finish(started.handle, fromBase64(started.reply.message)),
      (message) =>
        post(net, "login/finish", { login_id: started.reply.login_id, message }, REPLIES.finish),
    );
    const { reply } = finished;
    const login = await confirmLogin(core, finished.handle, reply.confirmed_message);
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
    // The user looks for the code in another application, and that is no event.
    const awake = setInterval(() => options.stayAwake?.(), STAY_AWAKE_MS);
    pending = { ...accepted, challenge: reply.mfa_challenge_token, timer, awake };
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
    stopTimers(it);
    pending = null;
    await finish(it, reply);
  }

  async function readAttempts() {
    const parsed = v.safeParse(attemptsSchema, (await area.get(ATTEMPTS))[ATTEMPTS]);
    const { count, retryAt } = parsed.success ? parsed.output : { count: 0, retryAt: 0 };
    // The clock may have been wrong when this was written.
    return { count, retryAt: Math.min(retryAt, now() + MAX_DELAY_MS) };
  }

  /** Counted before the attempt, so that stopping the background does not make it free. */
  async function countAttempt(): Promise<{ readonly undo: () => Promise<void> }> {
    const before = await readAttempts();
    if (before.retryAt > now()) throw new ProtocolError("TooManyAttempts");
    const count = before.count + 1;
    await area.set({ [ATTEMPTS]: { count, retryAt: now() + delayAfter(count) } });
    return { undo: () => area.set({ [ATTEMPTS]: before }) };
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
    const { userId, email, deviceId, unlockRecord } = await readSignedIn();
    await countAttempt();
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

  /** A request in the name of the user. Needs the unlocked vault. */
  async function request<S extends v.GenericSchema>(request: Omit<NetRequest<S>, "token">) {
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
  }

  const get = <S extends v.GenericSchema>(path: string, reply: S) =>
    request({ method: "GET", path: `/api/v1/${path}`, reply });
  const change = <S extends v.GenericSchema>(path: string, body: object, reply: S) =>
    explained(request({ method: "POST", path: `/api/v1/account/${path}`, body, reply }));

  /**
   * Has the server check the password of the open account. The answer goes with a request that
   * changes the account. Wrong passwords count like those for the vault.
   */
  async function prove(core: Core, email: string, password: string): Promise<string> {
    const { undo } = await countAttempt();
    try {
      const { kdf_params } = await get("account", REPLIES.account);
      const started = await step(
        core,
        core.opaque_login_start(email, password, fromBase64(kdf_params)),
        (message) => change("reauth/start", { message }, REPLIES.start),
      );
      const { login_id, message } = started.reply;
      const { handle, reply } = await step(
        core,
        core.opaque_login_finish(started.handle, fromBase64(message)),
        (it) => change("reauth/finish", { login_id, message: it }, REPLIES.proof),
      );
      core.opaque_cancel(await confirmLogin(core, handle, reply.confirmed_message));
      await area.remove(ATTEMPTS);
      return reply.proof;
    } catch (error) {
      const isWrong = error instanceof ProtocolError && error.code === "AuthenticationFailed";
      if (!isWrong) await undo();
      throw error;
    }
  }
  /** Runs `use` with the proof that this is the password. */
  async function proven<T>(password: string, use: (proof: string) => Promise<T>): Promise<T> {
    const { email } = await readSignedIn();
    // Before anything is counted as an attempt.
    await session.run(() => {});
    return use(await prove(await loadPasswordCore(), email, password));
  }

  /** The vault keeps its key. Only what protects the key changes, on the server and here. */
  async function changePassword({ password, next }: Payload<"account/change-password">) {
    const account = await readSignedIn();
    const { email, deviceId, userId, server } = account;
    await session.run(() => {});
    const core = await loadPasswordCore();
    assertStrong(core, next, email);
    const proof = await prove(core, email, password);
    const kdfParams = core.default_kdf_params();
    const { handle, reply } = await step(
      core,
      core.opaque_register_start(email, next, kdfParams),
      (message) => change("password/start", { message }, REPLIES.message),
    );
    const opened = await session.run((main, live, accountId) => {
      if (accountId !== userId) throw new ProtocolError("VaultLocked");
      return transfer(main, live, core, userId);
    });
    let body: object;
    let unlockRecord: string;
    try {
      const made = await core.opaque_password_change_finish(
        ...([handle, fromBase64(reply.message), opened] as const),
      );
      const { message, account_wrap } = made;
      made.free();
      body = { proof, message: toBase64(message), account_wrap: toBase64(account_wrap) };
      // Made before the server is told, because after that nothing may fail any more.
      unlockRecord = toBase64(
        await core.create_unlock_record(...([opened, email, deviceId, next, kdfParams] as const)),
      );
    } finally {
      core.lock(opened);
    }
    await tokenStore.exchange(async (token) => {
      const path = "/api/v1/account/password/finish";
      const sent = send(createNet(server), {
        ...{ method: "POST", path, body, token, reply: REPLIES.refresh },
      });
      const tokens = await explained(sent).catch((error) => {
        // Without a clear no, the server may have changed it.
        const isUnclear = error instanceof NetError && (error.status < 400 || error.status >= 500);
        if (isUnclear) throw new ProtocolError("PasswordUncertain");
        const isEnded = error instanceof NetError && error.status === 401;
        throw isEnded ? new ProtocolError("SignInNeeded") : error;
      });
      await area.set({ [ACCOUNT]: { ...account, unlockRecord } satisfies Account });
      return toTokens(tokens);
    });
  }

  const toCodes = (it: v.InferOutput<typeof REPLIES.recoveryCodes>): RecoveryCodes => ({
    codes: it.recovery_codes,
  });
  async function startTwoStep(password: string): Promise<TwoStepSetup> {
    return proven(password, async (proof) => {
      const { secret, uri } = await change("mfa/totp/setup", { proof }, REPLIES.twoStepSetup);
      return { key: secret, uri, proof };
    });
  }

  async function signOutDevice(deviceId: string): Promise<void> {
    const account = await readSignedIn();
    const path = `/api/v1/account/devices/${deviceId}`;
    try {
      await request({ method: "DELETE", path, reply: REPLIES.nothing });
    } catch (error) {
      // Signed out already, for example by itself.
      if (!(error instanceof NetError) || error.status !== 404) throw error;
    }
    if (deviceId === account.deviceId) await forget();
  }

  return {
    read,
    /** The account in use, or the last one after signing out. */
    remembered: readStored,
    register: (payload: Payload<"auth/register">) => enqueue(() => register(payload)),
    changePassword: (payload: Payload<"account/change-password">) =>
      enqueue(() => changePassword(payload)),
    async twoStep(): Promise<TwoStep> {
      const { two_step: it } = await get("account", REPLIES.account);
      return { isOn: it !== null, codesLeft: it?.recovery_codes_remaining ?? 0 };
    },
    startTwoStep: (password: string) => enqueue(() => startTwoStep(password)),
    enableTwoStep: async ({ proof, key, code }: Payload<"two-step/enable">) =>
      toCodes(await change("mfa/totp/enable", { proof, secret: key, code }, REPLIES.recoveryCodes)),
    newRecoveryCodes: (password: string) =>
      enqueue(() =>
        proven(password, async (proof) =>
          toCodes(await change("mfa/recovery-codes", { proof }, REPLIES.recoveryCodes)),
        ),
      ),
    disableTwoStep: (password: string) =>
      enqueue(() => proven(password, (proof) => change("mfa/disable", { proof }, REPLIES.nothing))),
    async devices(): Promise<readonly Device[]> {
      const { devices } = await get("account/devices", REPLIES.devices);
      return devices.map(({ id, name, last_seen_at, current }) => ({
        ...{ id, name, lastSeenAt: last_seen_at, isCurrent: current },
      }));
    },
    /** Signing out this one also locks the vault, which then opens only after signing in. */
    signOutDevice: (deviceId: string) => enqueue(() => signOutDevice(deviceId)),
    signIn: (payload: Payload<"auth/sign-in">) => enqueue(() => signIn(payload)),
    secondFactor: (payload: Payload<"auth/second-factor">) => enqueue(() => secondFactor(payload)),
    /** Opens the vault on this device. Works without the server. */
    unlock: (password: string) => enqueue(() => unlock(password)),
    /** Whether this is the master password of the vault, which is already open. Throws if not. */
    check: (password: string) => enqueue(() => check(password)),
    /** Forgets a sign-in that still needs its second factor, for example when the vault locks. */
    cancel: dropPending,

    request,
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
