import { beforeEach, expect, it } from "vitest";
import type { Core } from "../../src/vault/core.ts";
import { createItems } from "../../src/vault/items.ts";
import { createMutations } from "../../src/vault/mutations.ts";
import { NetError } from "../../src/vault/net.ts";
import { createOrganizer } from "../../src/vault/organizer.ts";
import { memoryCache } from "./support/cache.ts";
import { loadCore } from "./support/core.ts";
import { sessionBlob } from "./support/session-blob.ts";

// Folders, tags and many items at once, with the real module and a server that knows folders.

const USER = "jane";
let core: Core;
beforeEach(async () => {
  core = await loadCore();
});

function vault() {
  const handle = core.unlock_with_session_blob(
    USER,
    sessionBlob(USER, new Uint8Array(32).fill(7)),
    BigInt(1_800_000_000),
  );
  const session = {
    run: async <T>(work: (core: Core, handle: number, userId: string) => T | Promise<T>) =>
      work(core, handle, USER),
    isLocked: async () => false,
  };
  const stored = new Map<string, { revision: number; body: Record<string, unknown> }>();
  const paths: string[] = [];
  const server = { isOnline: true, stored, paths, revision: 0 };
  const request = async ({
    method,
    path,
    body,
  }: {
    method: string;
    path: string;
    body?: object;
  }) => {
    if (!server.isOnline) throw new NetError(0);
    paths.push(`${method} ${path.replace(/\/[^/]*$/, "")}`);
    const id = path.split("/").at(-1) ?? "";
    const it = body as { expected_revision: number; envelope: string; folder_id?: string | null };
    const before = stored.get(id);
    if ((before?.revision ?? 0) !== it.expected_revision) {
      const current = { current_revision: before?.revision, current_envelope: new Uint8Array() };
      throw new NetError(409, { ...current, current_envelope: before?.body["envelope"] });
    }
    // The real one has a foreign key.
    if (it.folder_id && !stored.has(it.folder_id)) throw new NetError(400);
    server.revision += 1;
    const revision = server.revision;
    stored.set(id, { revision, body: { ...it } });
    const envelope = Uint8Array.from(atob(it.envelope), (byte) => byte.charCodeAt(0));
    const common = { id, envelope, revision, schemaVersion: 1, deletedAt: null, updatedAt: 1 };
    return { ...common, folderId: it.folder_id ?? null, collectionId: null, createdAt: 1 };
  };
  const now = () => 1_800_000_000_000;
  let changed = () => {};
  const cache = memoryCache(() => changed());
  const mutations = createMutations({ session, cache, request: request as never, now });
  const items = createItems({
    ...{ session, cache, mutations, now },
    ...{ isConfirmed: () => false, unlock: async () => true },
  });
  changed = items.changed;
  const organizer = createOrganizer({ items, mutations, now });
  const add = async (name: string, tags: readonly string[] = [], reprompt = false) => {
    const about = { schema_version: 1, item_version: 1, created_at: 1, updated_at: 1 };
    const data = { login: { username: "jane", password: `secret of ${name}`, uris: [] } };
    const item = JSON.stringify({ ...about, name, tags, reprompt, data });
    return (await mutations.save({ item })).itemId;
  };
  const sorted = async () => {
    const { items: all, folders } = await items.sorting();
    const nameOf = (id: string | null) => folders.find((it) => it.id === id)?.name ?? id;
    return all.map((it) => [it.name, nameOf(it.folderId), it.tags.join(" "), it.favorite]);
  };
  return { server, cache, mutations, items, organizer, add, sorted };
}

it("sorts many items at once, and sends a new folder before them", async () => {
  const { server, cache, mutations, items, organizer, add, sorted } = vault();
  const ids = [await add("A", ["old", "x"]), await add("B", [], true)];
  await add("C", ["x"]);
  server.isOnline = false;
  server.paths.length = 0;
  const change = { itemIds: ids, addTags: ["new "], removeTags: ["old"], newFolder: " Trips " };
  expect(await organizer.arrange({ ...change, favorite: true })).toBe(2);
  const after = [
    ["A", "Trips", "x new", true],
    ["B", "Trips", "new", true],
    ["C", null, "x", false],
  ];
  expect(await sorted()).toEqual(after);
  // The same again is no change.
  const nowhere = {
    itemIds: [ids[1] ?? ""],
    addTags: [],
    removeTags: [],
    folderId: "none",
  };
  expect(await organizer.arrange({ ...change, newFolder: "trips" })).toBe(0);
  expect(await organizer.arrange(nowhere)).toBe(1);
  expect(await organizer.arrange({ ...nowhere, newFolder: "TRIPS" })).toBe(1);
  expect(await cache.isSent()).toBe(false);

  server.isOnline = true;
  await mutations.flush();
  expect(await cache.isSent()).toBe(true);
  expect(server.paths[0]).toBe("PUT /api/v1/vault/folders");
  expect(server.paths).toHaveLength(3);
  expect(await sorted()).toEqual(after);
  expect((await items.vault.loginsFor("https://a.example")).length).toBe(0);
  expect(await items.reveal(ids[0] ?? "", "/data/login/password")).toEqual({
    value: "secret of A",
  });
});

it("renames, merges and deletes folders", async () => {
  const { mutations, cache, items, organizer, add, sorted } = vault();
  const [a, b] = [await add("A"), await add("B")];
  const none = { addTags: [], removeTags: [] };
  await organizer.arrange({ itemIds: [a], ...none, newFolder: "Work" });
  await organizer.arrange({ itemIds: [b], ...none, newFolder: "Home" });
  await organizer.addFolder("home");
  const folders = async () => (await organizer.list()).folders.map((it) => [it.name, it.count]);
  const idOf = async (name: string) =>
    (await organizer.list()).folders.find((it) => it.name === name)?.id ?? "";
  expect(await folders()).toEqual([
    ["Home", 1],
    ["Work", 1],
  ]);

  await organizer.rename("folder", await idOf("Work"), "work");
  expect(await folders()).toEqual([
    ["Home", 1],
    ["work", 1],
  ]);
  await organizer.rename("folder", await idOf("work"), "HOME");
  expect(await folders()).toEqual([["Home", 2]]);
  expect((await items.search("", 0, 10, { within: { kind: "folder", id: "none" } })).total).toBe(0);
  await organizer.remove("folder", await idOf("Home"));
  expect((await items.search("", 0, 10, { within: { kind: "folder", id: "none" } })).total).toBe(2);
  expect(await folders()).toEqual([]);
  expect(await sorted()).toEqual([
    ["A", null, "", false],
    ["B", null, "", false],
  ]);
  // Also after the server has answered.
  await mutations.flush();
  expect(await cache.isSent()).toBe(true);
  expect(await folders()).toEqual([]);
  await expect(organizer.rename("folder", "gone", "X")).rejects.toMatchObject({ code: "NotFound" });
});

it("renames, merges and deletes tags", async () => {
  const { items, organizer, add, sorted } = vault();
  await add("A", ["travel", "trips"]);
  await add("B", ["trips", "x"]);
  await organizer.rename("tag", "x", "X");
  // It becomes the tag that is there already.
  expect(await organizer.rename("tag", "trips", "Travel")).toBe("travel");
  const tags = (await organizer.list()).tags.map((it) => [it.name, it.count]);
  expect(tags).toEqual([
    ["travel", 2],
    ["X", 1],
  ]);
  const within = async (id: string) =>
    (await items.search("", 0, 10, { within: { kind: "tag", id } })).items.map((it) => it.name);
  expect([await within("travel"), await within("X")]).toEqual([["A", "B"], ["B"]]);
  await organizer.remove("tag", "travel");
  expect((await sorted()).map((it) => it[2])).toEqual(["", "X"]);
});

it("the last change to a folder wins over one from elsewhere", async () => {
  const { server, mutations, cache, organizer } = vault();
  await organizer.addFolder("Work");
  await mutations.flush();
  const id = (await organizer.list()).folders[0]?.id ?? "";
  const elsewhere = server.stored.get(id);
  if (elsewhere) server.stored.set(id, { ...elsewhere, revision: 40 });
  server.revision = 40;
  await organizer.rename("folder", id, "Office");
  await mutations.flush();
  expect(await cache.isSent()).toBe(true);
  expect((await organizer.list()).folders[0]?.name).toBe("Office");
  expect(server.stored.get(id)?.revision).toBe(41);
});
