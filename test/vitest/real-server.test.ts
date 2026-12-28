import { randomUUID } from "node:crypto";
import * as v from "valibot";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createAccount } from "../../src/vault/account.ts";
import type { CacheChange } from "../../src/vault/cache.ts";
import type { Core } from "../../src/vault/core.ts";
import { createItems } from "../../src/vault/items.ts";
import { createMutations } from "../../src/vault/mutations.ts";
import { createOrganizer } from "../../src/vault/organizer.ts";
import { itemSchema } from "../../src/vault/records.ts";
import { createSession } from "../../src/vault/session.ts";
import { createSync } from "../../src/vault/sync.ts";
import { createLive } from "../../src/vault/ws.ts";
import { memoryArea } from "./support/background.ts";
import { memoryCache } from "./support/cache.ts";
import { loadCore, loadPasswordCore } from "./support/core.ts";

// Checks the interface that `test/mock-server` imitates. CI has no server, so this runs only with
// ORIEL_SERVER_URL=http://127.0.0.1:8080, which may be any server that accepts registrations.

const url = process.env["ORIEL_SERVER_URL"];
const PASSWORD = "correct horse battery staple";
const NEXT = "velvet anchor mosaic thunder";
const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

// Every request comes from another address, because the server only answers a few in a minute.
// It believes this with ORIEL_TRUSTED_PROXIES=127.0.0.1/32.
const SECRETS = new RegExp([PASSWORD, NEXT].flatMap((it) => [it, btoa(it)]).join("|"));
const actualFetch = globalThis.fetch;
let address = 0;
beforeAll(() => {
  vi.stubGlobal("fetch", (target: URL, init: RequestInit) => {
    // The one thing that must never leave this device.
    expect(String(init.body)).not.toMatch(SECRETS);
    const headers = new Headers(init.headers);
    address += 1;
    headers.set("x-forwarded-for", `10.1.${address >> 8}.${address & 255}`);
    return actualFetch(target, { ...init, headers });
  });
});
afterAll(() => vi.unstubAllGlobals());

/** A browser profile with its own device. */
async function createProfile(email: string, now = () => Date.now()) {
  const core = await loadCore();
  const session = createSession<Core>({
    ...{ area: memoryArea(), now, idleMs: async () => 3_600_000 },
    ...{ loadCore: async () => core, wakeAt: () => {} },
    ...{ onLocked: async () => {}, onUnlocked: async () => {} },
    keys: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  });
  const account = createAccount({
    ...{ loadPasswordCore, session, area: memoryArea(), now },
    ...{ canReach: async () => true, onReplaced: async () => {}, onSignedOut: async () => {} },
    device: async () => ({ name: "Test", platform: "chrome" }),
  });
  const credentials = (password: string) => ({ serverUrl: url as string, email, password });
  return {
    ...{ core, session, account },
    signIn: (password: string) => account.signIn(credentials(password)),
    register: (password: string) => account.register(credentials(password)),
    sync: () => account.request({ method: "GET", path: "/api/v1/sync", reply: v.unknown() }),
  };
}

it.skipIf(url === undefined)(
  "signs in, renews its tokens and unlocks",
  async () => {
    const email = `${randomUUID()}@pk.test`;
    let shift = 0;
    const profile = await createProfile(email, () => Date.now() + shift);
    const { session, account, signIn, sync } = profile;
    await profile.register(PASSWORD);
    await expect(profile.register(PASSWORD)).rejects.toMatchObject({ code: "AccountExists" });

    await expect(signIn("wrong")).rejects.toMatchObject({ code: "AuthenticationFailed" });
    expect(await signIn(PASSWORD)).toBe("done");
    expect(await sync()).toMatchObject({ items: [], has_more: false });
    shift = 20 * 60_000;
    await sync();
    await session.lock();
    await account.unlock(PASSWORD);
    await sync();

    // Items, conflicts, the pull and the socket.
    const id = randomUUID();
    const path = `/api/v1/vault/items/${id}`;
    const put = (expected_revision: number, byte: number) =>
      account.request({
        ...{ method: "PUT", path, reply: itemSchema },
        body: {
          ...{ folder_id: null, collection_id: null, expected_revision, schema_version: 1 },
          envelope: toBase64(new Uint8Array(200).fill(byte)),
        },
      });
    const changes: CacheChange[] = [];
    const pull = createSync({
      cache: {
        cursor: async () => changes.at(-1)?.cursor ?? 0,
        commit: async (change) => void changes.push(change),
      },
      ...{ request: account.request, flush: async () => {}, onChanged: () => {} },
    });
    const errors: unknown[] = [];
    const live = createLive({
      ...{ request: account.request, socket: account.socket, sync: pull.run },
      onError: (error) => errors.push(error),
    });
    live.start();
    try {
      await expect.poll(() => changes.length, { timeout: 5000 }).toBe(1);
      const created = await put(0, 1);
      expect(created).toMatchObject({ id, deletedAt: null });
      const items = () => changes.flatMap((change) => change.items ?? []);
      await expect.poll(items, { timeout: 5000 }).toEqual([created]);
      await expect(put(0, 2)).rejects.toMatchObject({
        status: 409,
        details: { current_revision: created.revision, current_envelope: expect.any(String) },
      });
      const url = `${path}?expected_revision=${created.revision}`;
      await account.request({ method: "DELETE", path: url, reply: v.unknown() });
      await expect
        .poll(() => items().at(-1), { timeout: 5000 })
        .toMatchObject({ id, deletedAt: expect.any(Number) });
      expect(errors).toEqual([]);
    } finally {
      live.stop();
    }
  },
  60_000,
);

it.skipIf(url === undefined)(
  "changes the password, and signs the other devices out",
  async () => {
    const email = `${randomUUID()}@pk.test`;
    const [first, second] = [await createProfile(email), await createProfile(email)];
    await first.register(PASSWORD);
    expect(await second.signIn(PASSWORD)).toBe("done");
    const ciphertext = await first.session.run((core, handle, id) =>
      core.encrypt_item(handle, "text", id, "a", "item"),
    );
    const change = (password: string, next: string) =>
      first.account.changePassword({ password, next });
    await expect(change(PASSWORD, "password")).rejects.toMatchObject({ code: "WeakPassword" });
    await expect(change("wrong", NEXT)).rejects.toMatchObject({ code: "AuthenticationFailed" });
    await change(PASSWORD, NEXT);
    await first.sync();

    // The new one opens the same vault on this device.
    await first.session.lock();
    await expect(first.account.unlock(PASSWORD)).rejects.toThrow();
    await first.account.unlock(NEXT);
    const read = first.session.run((core, handle, id) =>
      core.decrypt_text(handle, ciphertext, id, "a", "item"),
    );
    expect(await read).toBe("text");
    await first.sync();

    await expect(second.sync()).rejects.toMatchObject({ code: "SignInNeeded" });
    await expect.poll(async () => (await second.account.state()).isSignedOut).toBe(true);
    await expect(second.signIn(PASSWORD)).rejects.toMatchObject({ code: "AuthenticationFailed" });
    expect(await second.signIn(NEXT)).toBe("done");
    const readElsewhere = second.session.run((core, handle, id) =>
      core.decrypt_text(handle, ciphertext, id, "a", "item"),
    );
    expect(await readElsewhere).toBe("text");
  },
  60_000,
);

it.skipIf(url === undefined)(
  "turns the second step on and off, and signs devices out",
  async () => {
    const email = `${randomUUID()}@pk.test`;
    const [first, second] = [await createProfile(email), await createProfile(email)];
    const { account, core } = first;
    await first.register(PASSWORD);
    expect(await account.twoStep()).toEqual({ isOn: false, codesLeft: 0 });
    const { key, uri, proof } = await account.startTwoStep(PASSWORD);
    const code = (): string =>
      JSON.parse(core.totp_now(uri, BigInt(Math.floor(Date.now() / 1000)))).code;
    const enable = (typed: string) => account.enableTwoStep({ key, proof, code: typed });
    await expect(enable("12345")).rejects.toMatchObject({ code: "WrongCode" });
    const { codes } = await enable(code());
    expect(codes).toHaveLength(10);
    expect(await account.twoStep()).toEqual({ isOn: true, codesLeft: 10 });

    expect(await second.signIn(PASSWORD)).toBe("second-factor");
    // As somebody may type it.
    const typed = codes[0]?.toLowerCase() ?? "";
    await second.account.secondFactor({ method: "recovery-code", code: typed });
    await second.sync();
    expect(await account.twoStep()).toEqual({ isOn: true, codesLeft: 9 });
    const renewed = await account.newRecoveryCodes(PASSWORD);
    expect(renewed.codes).not.toContain(codes[1]);

    const devices = await account.devices();
    expect(devices.map(({ name, isCurrent }) => [name, isCurrent]).sort()).toEqual([
      ["Test", false],
      ["Test", true],
    ]);
    const other = devices.find((it) => !it.isCurrent)?.id ?? "";
    await account.signOutDevice(other);
    expect(await account.devices()).toHaveLength(1);
    await expect(second.sync()).rejects.toMatchObject({ code: "SignInNeeded" });
    await expect.poll(async () => (await second.account.state()).isSignedOut).toBe(true);
    expect(await second.session.isLocked()).toBe(true);

    await account.disableTwoStep(PASSWORD);
    expect(await second.signIn(PASSWORD)).toBe("done");
    const own = (await account.devices()).find((it) => it.isCurrent)?.id ?? "";
    await account.signOutDevice(own);
    expect(await first.session.isLocked()).toBe(true);
    await expect(account.unlock(PASSWORD)).rejects.toMatchObject({ code: "SignInNeeded" });
  },
  60_000,
);

it.skipIf(url === undefined)(
  "sorts items into folders, for all devices",
  async () => {
    const email = `${randomUUID()}@pk.test`;
    async function createVault() {
      const profile = await createProfile(email);
      const { session, account } = profile;
      const cache = memoryCache();
      const now = () => Date.now();
      const mutations = createMutations({ session, cache, request: account.request, now });
      const items = createItems({
        ...{ session, cache, mutations, now },
        ...{ isConfirmed: () => false, unlock: async () => true },
      });
      let cursor = 0;
      const { run } = createSync({
        cache: {
          cursor: async () => cursor,
          commit: async (change) => {
            await cache.commit(change);
            cursor = change.cursor ?? cursor;
          },
        },
        ...{ request: account.request, flush: mutations.flush, onChanged: items.changed },
      });
      const organizer = createOrganizer({ items, mutations, now });
      const names = async () => (await organizer.list()).folders.map((it) => [it.name, it.count]);
      return { ...profile, cache, mutations, organizer, sync: run, names };
    }
    const [first, second] = [await createVault(), await createVault()];
    await first.register(PASSWORD);
    expect(await second.signIn(PASSWORD)).toBe("done");
    const about = { schema_version: 1, item_version: 1, created_at: 1, updated_at: 1 };
    const item = JSON.stringify({ ...about, name: "A", data: { login: { uris: [] } } });
    const { itemId } = await first.mutations.save({ item });
    const change = { itemIds: [itemId], addTags: ["x"], removeTags: [], newFolder: "Trips" };
    expect(await first.organizer.arrange(change)).toBe(1);
    await first.sync();
    expect(await first.cache.isSent()).toBe(true);
    await second.sync();
    expect(await second.names()).toEqual([["Trips", 1]]);

    const id = (await second.organizer.list()).folders[0]?.id ?? "";
    await second.organizer.rename("folder", id, "Travel");
    await second.sync();
    await first.sync();
    expect(await first.names()).toEqual([["Travel", 1]]);
    await first.organizer.remove("folder", id);
    await first.sync();
    expect(await first.cache.isSent()).toBe(true);
    await second.sync();
    expect(await second.names()).toEqual([]);
    expect((await second.organizer.list()).tags.map((it) => it.count)).toEqual([1]);
  },
  60_000,
);
