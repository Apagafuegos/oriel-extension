import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAccount } from "../../src/vault/account.ts";
import type { Core } from "../../src/vault/core.ts";
import { createNet } from "../../src/vault/net.ts";
import { createSession } from "../../src/vault/session.ts";
import { type MockServer, type MockUser, startMockServer } from "../mock-server/server.ts";
import { memoryArea } from "./support/background.ts";
import { loadCore, loadPasswordCore } from "./support/core.ts";
import { withFakeSignIn } from "./support/opaque.ts";

// Most of these derive a key from a password, which takes long on a busy machine.
vi.setConfig({ testTimeout: 20_000 });

const KEY = new Uint8Array(32).fill(7);
const PASSWORD = "correct horse";
const MINUTE = 60_000;
const refresh = "auth/token/refresh";
const anything = v.unknown();

let core: Core;
/** The copy for the master password. */
let other: Core;
let server: MockServer;
let user: MockUser;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T12:00:00Z") });
  core = await loadCore();
  other ??= await loadPasswordCore();
  user = {
    ...{ email: "jane@pk.test", password: PASSWORD, accountWrap: btoa("wrap") },
    kdfParams: Buffer.from(core.default_kdf_params()).toString("base64"),
  };
  server = await startMockServer(user);
});
afterEach(async () => {
  vi.useRealTimers();
  await server.stop();
});

/** A browser profile. `wake` starts a background, which only knows what was stored. */
function createProfile() {
  const local = memoryArea();
  const fake = withFakeSignIn(other, KEY);
  const canReach = vi.fn(async (_: string) => true);
  const onReplaced = vi.fn(async () => {});
  const onSignedOut = vi.fn(async () => {});
  function wake() {
    const session = createSession<Core>({
      ...{ area: memoryArea(), now: () => Date.now(), idleMs: async () => 60 * MINUTE },
      ...{ loadCore: async () => core, wakeAt: () => {} },
      ...{ onLocked: async () => {}, onUnlocked: async () => {} },
      keys: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    });
    const account = createAccount({
      ...{ loadPasswordCore: async () => fake.core, session, area: local, onReplaced, canReach },
      ...{ now: () => Date.now(), onSignedOut },
      device: async () => ({ name: "Test browser", platform: "chrome" }),
    });
    const signIn = (change: object = {}) =>
      account.signIn({ serverUrl: server.url, email: user.email, password: PASSWORD, ...change });
    const sync = () => account.request({ method: "GET", path: "/api/v1/sync", reply: anything });
    return { session, account, signIn, sync };
  }
  return { local, fake, onReplaced, onSignedOut, canReach, wake };
}

const wrong = { code: "AuthenticationFailed" };

describe("signing in", () => {
  it("opens the vault, and later without the server", async () => {
    const profile = createProfile();
    const { account, session, signIn } = profile.wake();
    expect(await account.state()).toMatchObject({ isSignedOut: true, signInNeeded: false });
    expect(await signIn({ email: " Jane@PK.test " })).toBe("done");
    expect(await session.isLocked()).toBe(false);
    const ciphertext = await session.run((it, handle, id) =>
      it.encrypt_item(handle, "text", id, "a", "item"),
    );
    await server.stop();

    const later = profile.wake();
    expect(await later.session.isLocked()).toBe(true);
    expect(await later.account.state()).toMatchObject({ isSignedOut: false, signInNeeded: false });
    await later.account.unlock(PASSWORD);
    const read = later.session.run((it, handle, id) =>
      it.decrypt_text(handle, ciphertext, id, "a", "item"),
    );
    expect(await read).toBe("text");
    await expect(later.sync()).rejects.toMatchObject({ code: "Offline" });
    expect(await later.account.state()).toMatchObject({ offline: true });
  });

  it("leaves nothing in the copy of the module that saw the password", async () => {
    const profile = createProfile();
    const { core: copy } = profile.fake;
    const opened = [
      vi.spyOn(copy, "unlock_with_account_wrap"),
      vi.spyOn(copy, "unlock_with_password"),
    ];
    const moved = vi.spyOn(copy, "export_session_blob");
    const { account, session, signIn } = profile.wake();
    const works = () =>
      session.run((it, handle, id) => {
        expect(it).toBe(core);
        return it.decrypt_text(handle, it.encrypt_item(handle, "x", id, "a", "b"), id, "a", "b");
      });
    await signIn();
    expect(await works()).toBe("x");
    await account.unlock(PASSWORD);
    expect(await works()).toBe("x");
    const results = opened.flatMap((it) => it.mock.settledResults);
    expect(results).toHaveLength(2);
    // Locking says whether there was something to lock.
    for (const { value } of results) expect(other.lock(value as number)).toBe(false);
    expect(moved.mock.results).toHaveLength(2);
    for (const { value } of moved.mock.results) expect(new Set(value)).toEqual(new Set([0]));
  });

  it("leaves nothing open when the vault cannot move to the usual copy", async () => {
    const profile = createProfile();
    await profile.wake().signIn();
    const opened = vi.spyOn(profile.fake.core, "unlock_with_password");
    vi.spyOn(profile.fake.core, "export_session_blob").mockImplementationOnce(() => {
      throw new Error("Out of memory");
    });
    const { account, session } = profile.wake();
    await expect(account.unlock(PASSWORD)).rejects.toThrow("Out of memory");
    expect(await session.isLocked()).toBe(true);
    expect(other.lock((await opened.mock.results[0]?.value) as number)).toBe(false);
  });

  it("neither sends nor stores a secret", async () => {
    // The fake sign-in sends the password as its proof, which the real one does not.
    const profile = createProfile();
    await profile.wake().signIn();
    const stored = profile.local.text();
    const tokens = [server.state.access, "refresh_token", PASSWORD, btoa(PASSWORD)];
    for (const secret of tokens) expect(stored).not.toContain(secret);
    expect(stored).not.toContain(Buffer.from(KEY).toString("base64"));
    for (const { path, headers } of server.requests) {
      expect(path).not.toContain("jane");
      expect(headers).not.toHaveProperty("cookie");
    }
  });

  it("does not say what was wrong, and leaves no handle", async () => {
    const profile = createProfile();
    const { signIn, account, session } = profile.wake();
    await expect(signIn({ password: "wrong" })).rejects.toMatchObject(wrong);
    await expect(signIn({ email: "nobody@pk.test" })).rejects.toMatchObject(wrong);
    expect(profile.fake.open()).toBe(0);
    expect(await session.isLocked()).toBe(true);
    expect(await account.state()).toMatchObject({ isSignedOut: true });
  });

  it("refuses a server that cannot prove that it knows the account", async () => {
    const profile = createProfile();
    server.state.overrides.set("/api/v1/auth/login/finish", (usual) => ({
      body: { ...(usual().body as object), confirmed_message: btoa("trust me") },
    }));
    const { signIn, session } = profile.wake();
    await expect(signIn()).rejects.toMatchObject(wrong);
    expect(await session.isLocked()).toBe(true);
    expect(profile.local.text()).toBe("[]");
  });

  it("says when the browser does not allow the connection", async () => {
    const profile = createProfile();
    profile.canReach.mockResolvedValue(false);
    await expect(profile.wake().signIn()).rejects.toMatchObject({ code: "AccessNeeded" });
    expect(profile.canReach).toHaveBeenCalledWith(server.url);
    expect(server.requests).toEqual([]);
  });

  it("drops the handles when the server fails in the middle", async () => {
    const profile = createProfile();
    for (const [step, override, code] of [
      ["login/start", () => "disconnect" as const, "Offline"],
      ["login/finish", () => ({ status: 500, body: "<h1>Proxy</h1>" }), "ServerError"],
      ["login/finish", () => ({ status: 429, body: {} }), "TooManyAttempts"],
      ["login/finish", () => ({ body: { status: "authenticated" } }), "ServerError"],
    ] as const) {
      server.state.overrides.set(`/api/v1/auth/${step}`, override);
      await expect(profile.wake().signIn()).rejects.toMatchObject({ code });
      server.state.overrides.clear();
      expect(profile.fake.open()).toBe(0);
    }
  });

  it("keeps the device for the same account and replaces it for another one", async () => {
    const profile = createProfile();
    const device = async () => (await profile.wake().account.read())?.deviceId;
    await profile.wake().signIn();
    const first = await device();
    await profile.wake().signIn();
    expect(await device()).toBe(first);
    expect(profile.onReplaced).not.toHaveBeenCalled();

    const old = server;
    server = await startMockServer(user);
    profile.onReplaced.mockRejectedValueOnce(new Error("Unsaved changes"));
    const { signIn, session } = profile.wake();
    await expect(signIn()).rejects.toThrow("Unsaved changes");
    expect([await device(), await session.isLocked()]).toEqual([first, true]);
    await signIn();
    expect(profile.onReplaced).toHaveBeenCalledTimes(2);
    expect(await device()).not.toBe(first);
    await old.stop();
  });
});

describe("another account", () => {
  it("never gets an answer or a request of the previous one", async () => {
    const profile = createProfile();
    const { account, signIn, sync, session } = profile.wake();
    await signIn();
    const old = server;
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const fetched = globalThis.fetch;
    let isAsked = () => {};
    const asked = new Promise<void>((resolve) => {
      isAsked = resolve;
    });
    vi.stubGlobal("fetch", async (...input: Parameters<typeof fetch>) => {
      const reply = await fetched(...input);
      if (String(input[0]).endsWith("/sync")) {
        isAsked();
        await held;
      }
      return reply;
    });
    try {
      const late = sync().catch((error) => error);
      await asked;
      server = await startMockServer(user);
      let during: unknown;
      profile.onReplaced.mockImplementationOnce(async () => {
        during = await sync().catch((error) => error);
      });
      await signIn();
      answer();
      expect(await late).toMatchObject({ code: "Offline" });
      expect(during).toMatchObject({ code: "Offline" });
      expect(old.count("sync")).toBe(1);
      await sync();
      expect(server.count("sync")).toBe(1);
      expect([(await account.read())?.server, await session.isLocked()]).toEqual([
        ...[server.url, false],
      ]);
    } finally {
      vi.unstubAllGlobals();
      await old.stop();
    }
  });
});

describe("second factor", () => {
  it("is asked for before anything opens", async () => {
    user.codes = ["123456", "ABCD-EFGH-JKMN"];
    const profile = createProfile();
    const { account, session, signIn } = profile.wake();
    expect(await signIn()).toBe("second-factor");
    expect(await session.isLocked()).toBe(true);
    expect(profile.local.text()).toBe("[]");
    const answer = (method: "totp" | "recovery-code", code: string) =>
      account.secondFactor({ method, code });
    await expect(answer("totp", "000000")).rejects.toMatchObject(wrong);
    await answer("recovery-code", "ABCD-EFGH-JKMN");
    expect(await session.isLocked()).toBe(false);
    await expect(answer("totp", "123456")).rejects.toMatchObject({ code: "SignInNeeded" });
    expect(profile.fake.open()).toBe(0);
  });

  it("can be given up", async () => {
    user.codes = ["123456"];
    const profile = createProfile();
    const { account, signIn } = profile.wake();
    await signIn();
    await signIn();
    expect(profile.fake.open()).toBe(1);
    account.cancel();
    expect(profile.fake.open()).toBe(0);
    const late = account.secondFactor({ method: "totp", code: "123456" });
    await expect(late).rejects.toMatchObject({ code: "SignInNeeded" });
  });
});

describe("wrong passwords", () => {
  it("are delayed more and more, also in a new background", async () => {
    const profile = createProfile();
    await profile.wake().signIn();
    const attempt = (password = "wrong") => profile.wake().account.unlock(password);
    for (let count = 0; count < 3; count++) await expect(attempt()).rejects.toMatchObject(wrong);
    await expect(attempt(PASSWORD)).rejects.toMatchObject({ code: "TooManyAttempts" });
    expect((await profile.wake().account.state()).retryAt).toBe(Date.now() + 1000);
    for (const seconds of [1, 2, 4]) {
      vi.advanceTimersByTime(seconds * 1000 - 1);
      await expect(attempt()).rejects.toMatchObject({ code: "TooManyAttempts" });
      vi.advanceTimersByTime(1);
      await expect(attempt()).rejects.toMatchObject(wrong);
    }
    // A clock that was set back does not lock the user out.
    vi.setSystemTime(new Date("2020-01-01"));
    expect((await profile.wake().account.state()).retryAt).toBe(Date.now() + 5 * MINUTE);
    vi.advanceTimersByTime(5 * MINUTE);
    vi.setSystemTime(new Date("2027-01-01"));
    await attempt(PASSWORD);
    expect((await profile.wake().account.state()).retryAt).toBeNull();
    await expect(attempt()).rejects.toMatchObject(wrong);
  });

  it("are tried one after the other", async () => {
    const profile = createProfile();
    const { account, signIn } = profile.wake();
    await signIn();
    const attempts = [1, 2, 3, 4, 5].map(() => account.unlock("wrong").catch((it) => it.code));
    const codes = await Promise.all(attempts);
    expect(codes.filter((it) => it === "TooManyAttempts")).toHaveLength(2);
  });
});

describe("the password of the open vault", () => {
  it("is checked without closing the vault or leaving a handle", async () => {
    const profile = createProfile();
    const { account, session, signIn } = profile.wake();
    await signIn();
    const read = () => session.run((_, handle) => handle);
    const handle = await read();
    const opened = vi.spyOn(profile.fake.core, "unlock_with_password");
    const locked = vi.spyOn(profile.fake.core, "lock");
    await account.check(PASSWORD);
    const other = await opened.mock.results[0]?.value;
    expect(other).not.toBe(handle);
    expect(locked.mock.calls).toEqual([[other]]);
    await expect(account.check("wrong")).rejects.toMatchObject(wrong);
    expect(await read()).toBe(handle);
  });

  it("makes the next attempt wait like unlocking does", async () => {
    const profile = createProfile();
    const { account, signIn } = profile.wake();
    await signIn();
    for (const attempt of [account.check, account.unlock, account.check]) {
      await expect(attempt("wrong")).rejects.toMatchObject(wrong);
    }
    const tooMany = { code: "TooManyAttempts" };
    await expect(account.check(PASSWORD)).rejects.toMatchObject(tooMany);
    await expect(account.unlock(PASSWORD)).rejects.toMatchObject(tooMany);
  });

  it("says nothing while the vault is locked", async () => {
    const profile = createProfile();
    await profile.wake().signIn();
    const { account } = profile.wake();
    for (const password of [PASSWORD, "wrong"]) {
      await expect(account.check(password)).rejects.toMatchObject({ code: "VaultLocked" });
    }
    expect((await account.state()).retryAt).toBeNull();
  });
});

describe("the account", () => {
  const NEXT = "velvet anchor mosaic thunder";
  const finish = "/api/v1/account/password/finish";
  const change = (password = PASSWORD, next = NEXT) => ({ password, next });

  it("changes the password on the server and on this device", async () => {
    const profile = createProfile();
    const { account, session, signIn, sync } = profile.wake();
    await signIn();
    await account.changePassword(change());
    expect(user.password).toBe(NEXT);
    expect(profile.fake.open()).toBe(0);
    await sync();
    expect(server.count(refresh)).toBe(0);
    await session.lock();
    await expect(account.unlock(PASSWORD)).rejects.toMatchObject(wrong);
    await account.unlock(NEXT);
  });

  it("refuses a weak password before it asks the server", async () => {
    const { account, signIn } = createProfile().wake();
    await signIn();
    const before = server.requests.length;
    for (const next of ["password", "jane@pk.test", "Jane2026!"]) {
      await expect(account.changePassword(change(PASSWORD, next))).rejects.toMatchObject({
        code: "WeakPassword",
      });
    }
    const created = { serverUrl: server.url, email: "new@pk.test", password: "password" };
    await expect(account.register(created)).rejects.toMatchObject({ code: "WeakPassword" });
    expect(server.requests).toHaveLength(before);
  });

  it("says when the answer to a change got lost, and lets either password in", async () => {
    const { account, signIn, sync } = createProfile().wake();
    await signIn();
    server.state.overrides.set(finish, (usual) => {
      usual();
      return "disconnect";
    });
    const uncertain = { code: "PasswordUncertain" };
    await expect(account.changePassword(change())).rejects.toMatchObject(uncertain);
    // This device still opens with the old one, until the user signs in with the new one.
    await account.unlock(PASSWORD);
    server.state.isRevoked = true;
    await expect(sync()).rejects.toMatchObject({ code: "SignInNeeded" });
    server.state.isRevoked = false;
    await signIn({ password: NEXT });
    await account.unlock(NEXT);
  });

  it("changes nothing here when the server clearly refuses", async () => {
    const { account, signIn, sync } = createProfile().wake();
    await signIn();
    server.state.overrides.set(finish, () => ({
      ...{ status: 403, body: { error: { details: { reason: "proof_expired" } } } },
    }));
    const expired = { code: "ConfirmationExpired" };
    await expect(account.changePassword(change())).rejects.toMatchObject(expired);
    await account.unlock(PASSWORD);
    await sync();
  });

  it("delays wrong passwords like the vault does, but not failures of the network", async () => {
    const { account, signIn } = createProfile().wake();
    await signIn();
    server.state.overrides.set("/api/v1/account/reauth/start", () => "disconnect");
    for (let count = 0; count < 4; count++) {
      await expect(account.startTwoStep(PASSWORD)).rejects.toMatchObject({ code: "Offline" });
    }
    server.state.overrides.clear();
    for (let count = 0; count < 3; count++) {
      await expect(account.startTwoStep("wrong")).rejects.toMatchObject(wrong);
    }
    const tooMany = { code: "TooManyAttempts" };
    await expect(account.startTwoStep(PASSWORD)).rejects.toMatchObject(tooMany);
    await expect(account.unlock(PASSWORD)).rejects.toMatchObject(tooMany);
  });

  it("can no longer be opened here after another device has signed this one out", async () => {
    const profile = createProfile();
    const { account, session, signIn, sync } = profile.wake();
    await signIn();
    server.state.isSignedOut = true;
    await expect(sync()).rejects.toMatchObject({ code: "SignInNeeded" });
    await expect.poll(() => profile.onSignedOut.mock.calls.length).toBe(1);
    expect(await session.isLocked()).toBe(true);
    expect(await account.state()).toMatchObject({ isSignedOut: true, signInNeeded: false });
    await expect(profile.wake().account.unlock(PASSWORD)).rejects.toMatchObject({
      code: "SignInNeeded",
    });
    expect(await account.remembered()).toMatchObject({ email: user.email, unlockRecord: null });

    // The same account finds what is still here.
    server.state.isSignedOut = false;
    await signIn();
    expect(profile.onReplaced).not.toHaveBeenCalled();
    expect(await account.state()).toMatchObject({ isSignedOut: false });
  });

  it("says when there is one with this email already", async () => {
    const profile = createProfile();
    const { account } = profile.wake();
    const created = { serverUrl: server.url, email: user.email, password: NEXT };
    await expect(account.register(created)).rejects.toMatchObject({ code: "AccountExists" });
    expect(profile.fake.open()).toBe(0);
  });
});

describe("tokens", () => {
  it("are renewed once for several requests, and survive a new background", async () => {
    const profile = createProfile();
    const { signIn, sync } = profile.wake();
    await signIn();
    await sync();
    expect(server.count(refresh)).toBe(0);
    vi.advanceTimersByTime(15 * MINUTE);
    await Promise.all([sync(), sync(), sync()]);
    expect(server.count(refresh)).toBe(1);
    const later = profile.wake();
    await expect(later.sync()).rejects.toMatchObject({ code: "VaultLocked" });
    await later.account.unlock(PASSWORD);
    await later.sync();
    expect(server.count(refresh)).toBe(1);
  });

  it("are renewed when the server refuses one early", async () => {
    const { signIn, sync } = createProfile().wake();
    await signIn();
    server.state.access = "another";
    await Promise.all([sync(), sync()]);
    expect(server.count(refresh)).toBe(1);
  });

  it("are stored when the vault gets locked during the request", async () => {
    const profile = createProfile();
    const { signIn, sync, session, account } = profile.wake();
    await signIn();
    vi.advanceTimersByTime(15 * MINUTE);
    let locking: Promise<void> | undefined;
    server.state.overrides.set("/api/v1/auth/token/refresh", (usual) => {
      locking = session.lock();
      return usual();
    });
    await sync();
    await locking;
    server.state.overrides.clear();
    expect(await session.isLocked()).toBe(true);
    await account.unlock(PASSWORD);
    await sync();
    expect(server.state.isRevoked).toBe(false);
  });

  it("are gone when the server has ended the session, and the vault still opens", async () => {
    const profile = createProfile();
    const { signIn, sync } = profile.wake();
    await signIn();
    server.state.isRevoked = true;
    await expect(sync()).rejects.toMatchObject({ code: "SignInNeeded" });
    const later = profile.wake();
    expect(await later.account.state()).toMatchObject({ isSignedOut: false, signInNeeded: true });
    await later.account.unlock(PASSWORD);
    expect(await later.session.isLocked()).toBe(false);
    server.state.isRevoked = false;
    await later.signIn();
    await later.sync();
    expect(await later.account.state()).toMatchObject({ signInNeeded: false });
  });

  it("stay when the server cannot be reached", async () => {
    const { signIn, sync, account } = createProfile().wake();
    await signIn();
    vi.advanceTimersByTime(15 * MINUTE);
    server.state.overrides.set("/api/v1/auth/token/refresh", () => ({ status: 503, body: {} }));
    await expect(sync()).rejects.toMatchObject({ code: "ServerError" });
    server.state.overrides.clear();
    await sync();
    expect(await account.state()).toMatchObject({ signInNeeded: false, offline: false });
  });
});

describe("network", () => {
  const get = (path: string) => ({ method: "GET", path, reply: anything }) as const;

  it("only reaches the interface of the server", async () => {
    const net = createNet(server.url);
    for (const path of ["//evil.example/api/v1/a", "https://evil.example/api/v1/a", "/a"]) {
      await expect(net.request(get(path))).rejects.toThrow("Not an address of the server");
      expect(() => net.socket(path)).toThrow("Not an address of the server");
    }
    await expect(net.request(get("/api/v1/../../a"))).rejects.toThrow("Not an address");
    expect(server.requests).toEqual([]);
  });

  it("does not follow a redirect", async () => {
    const other = await startMockServer(user);
    server.state.overrides.set("/api/v1/sync", () => ({
      ...{ status: 307, body: {}, headers: { location: `${other.url}/api/v1/sync` } },
    }));
    const request = createNet(server.url).request({ ...get("/api/v1/sync"), token: "secret" });
    await expect(request).rejects.toMatchObject({ code: "Offline" });
    expect(other.requests).toEqual([]);
    await other.stop();
  });
});
