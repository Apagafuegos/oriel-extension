import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AccountStore } from "../../src/vault/account.ts";
import { fromBase64, toBase64 } from "../../src/vault/base64.ts";
import { createCache, type QueuedWrite } from "../../src/vault/cache.ts";
import { type Core, loadCore } from "../../src/vault/core.ts";
import { createMutations } from "../../src/vault/mutations.ts";
import { NetError } from "../../src/vault/net.ts";
import { itemRecord } from "../../src/vault/records.ts";
import { sessionBlob } from "../vitest/support/session-blob.ts";

const DATABASE = "oriel-mutations-test";
const USER = "jane";
const ORIGINAL = { name: "Shop", password: "hunter2" };

let core: Core;
let handle: number;
let server: ReturnType<typeof createServer>;
beforeEach(async () => {
  core = await loadCore();
  handle = core.unlock_with_session_blob(USER, sessionBlob(USER, new Uint8Array(32).fill(7)), 1n);
  server = createServer();
});
afterEach(() => {
  core.lock(handle);
  indexedDB.deleteDatabase(DATABASE);
});

/** Keeps items with the rules of `oriel-server`. */
function createServer() {
  const items = new Map<string, { revision: number; envelope: string; isDeleted: boolean }>();
  const state = {
    revision: 0,
    log: [] as string[],
    /** Runs instead of the answer, after the change was stored. */
    after: null as (() => void | Promise<void>) | null,
    refuse: null as NetError | null,
  };
  const request = async (it: { method: string; path: string; body?: object; reply: unknown }) => {
    if (state.refuse) throw state.refuse;
    const [path = "", query] = it.path.split("?");
    const id = path.split("/").at(-1) as string;
    const body = it.body as { expected_revision: number; envelope: string } | undefined;
    const expected =
      body?.expected_revision ?? Number(new URLSearchParams(query).get("expected_revision"));
    state.log.push(`${it.method} ${expected}`);
    const stored = items.get(id);
    if (stored === undefined && (it.method === "DELETE" || expected > 0)) throw new NetError(404);
    if (stored !== undefined && stored.revision !== expected) {
      const { revision: current_revision, envelope: current_envelope } = stored;
      throw new NetError(409, { current_revision, current_envelope });
    }
    const revision = ++state.revision;
    const envelope = body?.envelope ?? (stored?.envelope as string);
    items.set(id, { revision, envelope, isDeleted: it.method === "DELETE" });
    const after = state.after;
    state.after = null;
    await after?.();
    return v.parse(it.reply as v.GenericSchema, {
      ...{ id, envelope, revision_id: revision, schema_version: 1 },
      ...{ folder_id: null, collection_id: null, created_at: 1, updated_at: 1 },
      deleted_at: it.method === "DELETE" ? 1 : null,
    });
  };
  return { items, state, request: request as unknown as AccountStore["request"] };
}

const itemJson = ({ name, password, ...login }: { name: string; password: string }) =>
  JSON.stringify({
    ...{ schema_version: 1, item_version: 1, created_at: 1, updated_at: 1, name },
    data: { login: { username: "jane", password, ...login } },
  });
function createDevice() {
  const cache = createCache(DATABASE);
  const run = async (use: (...input: [Core, number, string]) => unknown) => use(core, handle, USER);
  const mutations = createMutations({
    ...{ cache, now: () => Date.now(), request: server.request },
    session: { run } as never,
  });
  const open = (id: string, envelope: Uint8Array) =>
    JSON.parse(core.decrypt_item(handle, envelope, ...itemRecord(USER, id)));
  return {
    ...{ cache, ...mutations },
    async open(id: string) {
      const item = await mutations.read(id);
      return item === undefined ? undefined : open(id, item.envelope);
    },
    /** What the server has. */
    remote(id: string) {
      const item = server.items.get(id);
      return item === undefined ? undefined : open(id, fromBase64(item.envelope));
    },
    /** Another device saves its own version. */
    elsewhere(id: string, item: Parameters<typeof itemJson>[0]) {
      const envelope = core.encrypt_item(handle, itemJson(item), ...itemRecord(USER, id));
      const revision = ++server.state.revision;
      server.items.set(id, { revision, envelope: toBase64(envelope), isDeleted: false });
    },
  };
}
const offline = new NetError(0);

describe("saving", () => {
  it("creates and changes an item", async () => {
    const device = createDevice();
    const created = await device.save({ item: itemJson(ORIGINAL) });
    expect(created).toEqual({ itemId: expect.any(String), revision: 1 });
    const { itemId } = created;
    const item = itemJson({ ...ORIGINAL, password: "new" });
    expect(await device.save({ itemId, expectedRevision: 1, item })).toEqual({
      itemId,
      revision: 2,
    });
    expect(device.remote(itemId).data.login.password).toBe("new");
    expect(await device.cache.queue()).toEqual([]);
    expect((await device.cache.item(itemId))?.revision).toBe(2);
  });

  it("works without the server, and stores only ciphertext", async () => {
    server.state.refuse = offline;
    const device = createDevice();
    const { itemId, revision } = await device.save({ item: itemJson(ORIGINAL) });
    expect(revision).toBe(0);
    await device.save({
      itemId,
      expectedRevision: 0,
      item: itemJson({ ...ORIGINAL, name: "Two" }),
    });
    expect((await device.open(itemId)).name).toBe("Two");
    const [write, ...rest] = await device.cache.queue();
    expect(rest).toEqual([]);
    const { envelope, ...clear } = write as NonNullable<typeof write>;
    const stored = JSON.stringify(clear) + new TextDecoder("latin1").decode(envelope ?? undefined);
    for (const secret of ["Two", "Shop", "hunter2", USER]) expect(stored).not.toContain(secret);

    server.state.refuse = null;
    await createDevice().flush();
    expect(server.state.log).toEqual(["PUT 0"]);
    expect(device.remote(itemId).name).toBe("Two");
    expect(await device.cache.queue()).toEqual([]);
  });

  it("keeps an edit that was made during the request", async () => {
    const device = createDevice();
    const { itemId } = await device.save({ item: itemJson(ORIGINAL) });
    let second: Promise<unknown> | undefined;
    server.state.after = async () => {
      second = device.save({
        itemId,
        expectedRevision: 1,
        item: itemJson({ ...ORIGINAL, name: "B" }),
      });
      await expect.poll(async () => (await device.open(itemId)).name).toBe("B");
    };
    await device.save({ itemId, expectedRevision: 1, item: itemJson({ ...ORIGINAL, name: "A" }) });
    await second;
    expect(device.remote(itemId).name).toBe("B");
    expect(server.items.size).toBe(1);
  });

  it("does not take its own change for that of another device", async () => {
    const device = createDevice();
    server.state.after = () => {
      throw offline;
    };
    const { itemId } = await device.save({ item: itemJson(ORIGINAL) });
    expect(await device.cache.queue()).toHaveLength(1);
    expect((await device.flush()).size).toBe(0);
    expect(server.items.size).toBe(1);
    expect((await device.read(itemId))?.revision).toBe(1);
    expect(await device.cache.queue()).toEqual([]);
  });

  it("refuses what is no item, without quoting it", async () => {
    const device = createDevice();
    for (const item of ["", "null", '{"name":"hunter2"}']) {
      await expect(device.save({ item })).rejects.toMatchObject({ message: "Malformed" });
    }
    const missing = { itemId: crypto.randomUUID(), expectedRevision: 1, item: itemJson(ORIGINAL) };
    await expect(device.save(missing)).rejects.toMatchObject({ code: "NotFound" });
    expect(await device.cache.queue()).toEqual([]);
  });

  it("does not let one refused item block the others", async () => {
    const device = createDevice();
    server.state.refuse = new NetError(413);
    const { itemId } = await device.save({ item: itemJson(ORIGINAL) });
    server.state.refuse = null;
    const other = await device.save({ item: itemJson({ ...ORIGINAL, name: "Other" }) });
    expect(other.revision).toBeGreaterThan(0);
    expect((await device.read(itemId))?.revision).toBeGreaterThan(0);
  });
});

describe("conflicts", () => {
  it("keep both versions, and label ours", async () => {
    const device = createDevice();
    const { itemId } = await device.save({ item: itemJson(ORIGINAL) });
    device.elsewhere(itemId, { name: "Theirs", password: "theirs" });
    const item = itemJson({ name: "Ours", password: "ours" });
    const saved = await device.save({ itemId, expectedRevision: 1, item });
    expect(saved).toEqual({ itemId, revision: 2, conflictCopyId: expect.any(String) });
    expect((await device.open(itemId)).name).toBe("Theirs");
    for (const copy of [
      await device.open(saved.conflictCopyId as string),
      device.remote(saved.conflictCopyId as string),
    ]) {
      expect(copy).toMatchObject({
        name: "Ours (conflict copy)",
        data: { login: { password: "ours" } },
      });
    }
    expect(await device.cache.queue()).toEqual([]);
  });

  it("never lose a passkey", async () => {
    const device = createDevice();
    const { itemId } = await device.save({ item: itemJson(ORIGINAL) });
    const record = itemRecord(USER, itemId);
    const site = { origin: "https://shop.example", rp_id: "shop.example", cross_origin: false };
    const ceremony = { ...site, challenge: "Y2hhbGxlbmdl", user_verified: true };
    /** Returns the ID of the new passkey and the item with it. */
    const addPasskey = (envelope: Uint8Array) => {
      const user = { user_handle: "AQID", user_name: "jane", algorithms: [-7], discoverable: true };
      const request = JSON.stringify({ ...ceremony, ...user });
      const created = core.webauthn_create(
        ...([handle, ...record, envelope, undefined, request, 5n] as const),
      );
      const { credential_id } = JSON.parse(created.response_json) as { credential_id: string };
      return { id: credential_id, envelope: new Uint8Array(created.ciphertext) };
    };
    const first = addPasskey((await device.read(itemId))?.envelope as Uint8Array);
    const second = addPasskey(first.envelope);

    const renamed = { ...JSON.parse(core.decrypt_item(handle, first.envelope, ...record)) };
    const theirs = JSON.stringify({ ...renamed, name: "Theirs" });
    const envelope = toBase64(core.update_item(handle, first.envelope, theirs, ...record));
    server.items.set(itemId, { revision: ++server.state.revision, envelope, isDeleted: false });
    const write: QueuedWrite = {
      ...{ id: itemId, writeId: "w", operation: "put", expectedRevision: 1, folderId: null },
      ...{ collectionId: null, schemaVersion: 1, envelope: second.envelope, queuedAt: 1 },
    };
    await device.cache.commit({ enqueue: [write] });
    const copyId = (await device.flush()).get(itemId) as string;

    expect(device.remote(itemId).name).toBe("Theirs");
    const merged = fromBase64(server.items.get(itemId)?.envelope as string);
    for (const { id } of [first, second]) {
      const request = JSON.stringify({ ...ceremony, allow_credentials: [id] });
      const signed = JSON.parse(core.webauthn_get(handle, merged, ...record, id, request));
      expect(signed.signature).toMatch(/^[\w-]+$/);
    }
    expect(device.remote(copyId).name).toBe("Shop (conflict copy)");
    expect(device.remote(copyId).data.login.passkeys).toBeUndefined();
    expect(await device.cache.queue()).toEqual([]);
  });

  it("end, also with a server that refuses everything", async () => {
    const device = createDevice();
    const { itemId } = await device.save({ item: itemJson(ORIGINAL) });
    const envelope = server.items.get(itemId)?.envelope;
    server.state.refuse = new NetError(409, { current_revision: 9, current_envelope: envelope });
    const item = itemJson({ ...ORIGINAL, name: "Ours" });
    await device.save({ itemId, expectedRevision: 1, item });
    expect(await device.cache.queue()).toHaveLength(1);
  });

  it("restore an item that is gone from the server", async () => {
    const device = createDevice();
    const { itemId } = await device.save({ item: itemJson(ORIGINAL) });
    server.items.delete(itemId);
    const item = itemJson({ ...ORIGINAL, name: "Ours" });
    await device.save({ itemId, expectedRevision: 1, item });
    expect(device.remote(itemId).name).toBe("Ours");
  });
});

describe("deleting", () => {
  it("moves an item to the trash", async () => {
    const device = createDevice();
    const { itemId } = await device.save({ item: itemJson(ORIGINAL) });
    await device.remove(itemId, 1);
    expect(await device.read(itemId)).toBeUndefined();
    expect(server.items.get(itemId)?.isDeleted).toBe(true);
    expect((await device.cache.item(itemId))?.deletedAt).toBe(1);
    await expect(device.remove(itemId, 2)).rejects.toMatchObject({ code: "NotFound" });
  });

  it("does not delete a version that the user has not seen", async () => {
    const device = createDevice();
    const { itemId } = await device.save({ item: itemJson(ORIGINAL) });
    device.elsewhere(itemId, { name: "Theirs", password: "theirs" });
    await device.remove(itemId, 1);
    expect((await device.open(itemId)).name).toBe("Theirs");
    expect(server.items.get(itemId)?.isDeleted).toBe(false);
  });

  it("reaches an item whose creation was never confirmed", async () => {
    const device = createDevice();
    server.state.after = () => {
      throw offline;
    };
    const { itemId } = await device.save({ item: itemJson(ORIGINAL) });
    await device.remove(itemId, 0);
    expect(server.items.get(itemId)?.isDeleted).toBe(true);
    server.state.refuse = offline;
    const unsent = await device.save({ item: itemJson(ORIGINAL) });
    await device.remove(unsent.itemId, 0);
    server.state.refuse = null;
    await device.flush();
    expect(server.items.has(unsent.itemId)).toBe(false);
    expect(await device.cache.queue()).toEqual([]);
  });
});
