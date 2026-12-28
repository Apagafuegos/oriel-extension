import * as v from "valibot";
import { ProtocolError } from "@/src/protocol/errors.ts";
import type { AccountStore } from "./account.ts";
import { toBase64 } from "./base64.ts";
import type { Cache, CachedItem, QueuedFolder, QueuedWrite } from "./cache.ts";
import type { Core } from "./core.ts";
import { NetError } from "./net.ts";
import {
  envelope,
  type FolderJson,
  folderRecord,
  folderSchema,
  itemRecord,
  itemSchema,
  localFolders,
  openFolder,
} from "./records.ts";
import type { Session } from "./session.ts";
import { createQueue } from "./storage.ts";

// Changes to items. Every change is encrypted and stored in a queue before anything is sent, so
// it works without the server and survives a suspended background. The server accepts a change
// only to the revision that was edited. If somebody else was faster, their version stays and ours
// becomes a new item, so that no version is ever lost.

const SCHEMA_VERSION = 1;
const LABEL = "(conflict copy)";

const conflictSchema = v.object({ current_revision: v.number(), current_envelope: envelope });
const deletedSchema = v.object({ revision_id: v.number(), deleted_at: v.number() });
type Conflict = v.InferOutput<typeof conflictSchema>;

/** The parts of an item that matter here. Everything else is kept as it is. */
interface ItemJson {
  name: string;
  folder_id?: string | null;
  data: { login?: { passkeys?: { credential_id: string }[] } };
}
/** The parts of an item that are changed for many at once. */
export interface Labels {
  readonly folderId: string | null;
  readonly tags: readonly string[];
  readonly favorite: boolean;
}
/** Several changes that belong together. */
export interface Rearrangement {
  readonly itemIds: readonly string[];
  readonly edit: (before: Labels) => Labels;
  readonly folders?: readonly {
    readonly id: string;
    /** `null` if there is none, and the result to delete it. */
    readonly edit: (before: FolderJson | null) => FolderJson | null;
  }[];
}
interface SortedJson {
  folder_id?: string | null;
  tags?: readonly string[];
  favorite?: boolean;
  item_version: number;
  updated_at: number;
}
/** An item with the changes that the server does not have yet. */
export interface LocalItem {
  readonly id: string;
  readonly revision: number;
  readonly collectionId: string | null;
  readonly envelope: Uint8Array<ArrayBuffer>;
}
export interface Saved {
  readonly itemId: string;
  readonly revision: number;
  /** Somebody else had changed the item. The edit is in this new item instead. */
  readonly conflictCopyId?: string;
}

export interface MutationsOptions {
  readonly session: Pick<Session, "run">;
  readonly cache: Cache;
  readonly request: AccountStore["request"];
  readonly now: () => number;
}

const isEqual = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, at) => byte === b[at]);
const passkeysOf = (item: ItemJson) => item.data.login?.passkeys ?? [];
const isUuid = (value: unknown) => v.is(v.pipe(v.string(), v.uuid()), value);
/** Encrypted or decrypted at once. Other work gets its turn in between. */
const CHUNK = 100;
const pause = () => new Promise((resolve) => setTimeout(resolve));
const isSameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((it, at) => it === b[at]);
/** Later requests would fail in the same way. */
const endsFlush = (error: unknown) =>
  !(error instanceof NetError) || [0, 401, 429].includes(error.status) || error.status >= 500;

export function createMutations({ session, cache, request, now }: MutationsOptions) {
  /** Whatever reads the queue and then changes it. Never waits for the server. */
  const edit = createQueue();
  /** One request at a time, in the order of the changes. */
  const inOrder = createQueue();

  async function read(id: string): Promise<LocalItem | undefined> {
    const [write, item] = await Promise.all([cache.queuedWrite(id), cache.item(id)]);
    if (write !== undefined) {
      const { operation, expectedRevision: revision, collectionId } = write;
      if (operation === "delete" || write.envelope === null) return undefined;
      return { id, revision, collectionId, envelope: write.envelope };
    }
    if (item === undefined || item.deletedAt !== null) return undefined;
    const { revision, collectionId, envelope } = item;
    return { id, revision, collectionId, envelope };
  }

  function putOf(
    core: Core,
    handle: number,
    userId: string,
    change: {
      readonly id: string;
      readonly json: string;
      readonly expectedRevision: number;
      readonly previous?: Pick<LocalItem, "collectionId" | "envelope">;
    },
  ): QueuedWrite {
    const { id, json, expectedRevision, previous } = change;
    const record = itemRecord(userId, id);
    let sealed: Uint8Array;
    let folderId: unknown;
    try {
      folderId = (JSON.parse(json) as Partial<ItemJson> | null)?.folder_id;
      if (previous === undefined) {
        sealed = core.encrypt_item(handle, json, ...record);
        // Encrypting accepts any text. Only reading it back shows whether it is an item.
        core.decrypt_item(handle, sealed, ...record);
      } else {
        sealed = core.update_item(handle, previous.envelope, json, ...record);
      }
    } catch {
      // The module's error may quote the item.
      throw new ProtocolError("Malformed");
    }
    return writeOf(id, expectedRevision, sealed, folderId, previous?.collectionId);
  }
  const writeOf = (
    id: string,
    expectedRevision: number,
    sealed: Uint8Array,
    folderId: unknown,
    collectionId: string | null = null,
  ): QueuedWrite => ({
    ...{ id, expectedRevision, writeId: crypto.randomUUID(), operation: "put", collectionId },
    ...{ folderId: isUuid(folderId) ? (folderId as string) : null },
    ...{ schemaVersion: SCHEMA_VERSION, envelope: new Uint8Array(sealed), queuedAt: now() },
  });

  const deletionOf = (id: string, expectedRevision: number): QueuedWrite => ({
    ...{ id, expectedRevision, writeId: crypto.randomUUID(), operation: "delete" },
    ...{ folderId: null, collectionId: null, schemaVersion: SCHEMA_VERSION },
    ...{ envelope: null, queuedAt: now() },
  });

  /** What the server has now, as far as it told us. The next sync brings the rest. */
  async function currentItem(id: string, conflict: Conflict): Promise<CachedItem> {
    const known = await cache.item(id);
    return {
      ...{ id, folderId: null, collectionId: null, schemaVersion: SCHEMA_VERSION },
      ...{ deletedAt: null, createdAt: now(), updatedAt: now(), ...known },
      ...{ revision: conflict.current_revision, envelope: conflict.current_envelope },
    };
  }

  /** Keeps both versions. Returns the ID of ours, or `null` if there is no edit to keep. */
  const resolve = (write: QueuedWrite, conflict: Conflict): Promise<string | null> =>
    edit(async () => {
      const { id, writeId } = write;
      // Edited again meanwhile. That edit gets the same answer and is newer.
      if ((await cache.queuedWrite(id))?.writeId !== writeId) return null;
      const items = [await currentItem(id, conflict)];
      const dequeue = [{ id, writeId, revision: conflict.current_revision }];
      const ours = write.envelope;
      // Nobody asked to delete a version that they had not seen.
      if (ours === null || isEqual(ours, conflict.current_envelope)) {
        await cache.commit({ items, dequeue });
        return null;
      }
      return session.run(async (core, handle, userId) => {
        const open = (bytes: Uint8Array) =>
          JSON.parse(core.decrypt_item(handle, bytes, ...itemRecord(userId, id))) as ItemJson;
        const [mine, theirs] = [open(ours), open(conflict.current_envelope)];
        const known = new Set(passkeysOf(theirs).map((it) => it.credential_id));
        const missing = passkeysOf(mine).filter((it) => !known.has(it.credential_id));
        const enqueue: QueuedWrite[] = [];
        // A passkey cannot move to another item, and without it the user may lose an account.
        if (missing.length > 0) {
          const login = { ...theirs.data.login, passkeys: [...passkeysOf(theirs), ...missing] };
          const json = JSON.stringify({ ...theirs, data: { ...theirs.data, login } });
          const expectedRevision = conflict.current_revision;
          const previous = { collectionId: write.collectionId, envelope: ours };
          enqueue.push(putOf(core, handle, userId, { id, json, expectedRevision, previous }));
        }
        if (mine.data.login) delete mine.data.login.passkeys;
        const copyId = crypto.randomUUID();
        const json = JSON.stringify({ ...mine, name: `${mine.name} ${LABEL}` });
        enqueue.push(putOf(core, handle, userId, { id: copyId, json, expectedRevision: 0 }));
        await cache.commit({ items, dequeue, enqueue });
        return copyId;
      });
    });

  /** Sends one change again with another revision. */
  const rebase = (write: QueuedWrite, expectedRevision: number) =>
    edit(async () => {
      const queued = await cache.queuedWrite(write.id);
      if (queued?.writeId !== write.writeId) return;
      await cache.commit({ enqueue: [{ ...queued, expectedRevision }] });
    });

  async function send(write: QueuedWrite): Promise<void> {
    const { id, writeId, expectedRevision } = write;
    const path = `/api/v1/vault/items/${id}`;
    if (write.envelope === null) {
      const url = `${path}?expected_revision=${expectedRevision}`;
      const reply = await request({ method: "DELETE", path: url, reply: deletedSchema });
      const { revision_id: revision, deleted_at: deletedAt } = reply;
      const item = await cache.item(id);
      const items = item === undefined ? [] : [{ ...item, revision, deletedAt }];
      return edit(() => cache.commit({ items, dequeue: [{ id, writeId, revision }] }));
    }
    const body = {
      ...{ folder_id: write.folderId, collection_id: write.collectionId },
      ...{ expected_revision: expectedRevision, schema_version: write.schemaVersion },
      envelope: toBase64(write.envelope),
    };
    const item = await request({ method: "PUT", path, body, reply: itemSchema });
    // The answer decides about this item only.
    if (item.id !== id) throw new NetError(502);
    const dequeue = [{ id, writeId, revision: item.revision }];
    return edit(() => cache.commit({ items: [item], dequeue }));
  }

  async function sendFolder(write: QueuedFolder): Promise<void> {
    const { id, writeId } = write;
    const body = {
      ...{ expected_revision: write.expectedRevision, schema_version: write.schemaVersion },
      envelope: toBase64(write.envelope),
    };
    const path = `/api/v1/vault/folders/${id}`;
    const folder = await request({ method: "PUT", path, body, reply: folderSchema });
    if (folder.id !== id) throw new NetError(502);
    const dequeueFolders = [{ id, writeId, revision: folder.revision }];
    return edit(() => cache.commit({ folders: [folder], dequeueFolders }));
  }
  /** There is only a name in a folder, so the last change wins. */
  async function flushFolders(): Promise<void> {
    const settled = new Set<string>();
    const retried = new Set<string>();
    for (;;) {
      const write = (await cache.folderQueue()).find(({ id }) => !settled.has(id));
      if (write === undefined) return;
      const { id, writeId } = write;
      try {
        await sendFolder(write);
      } catch (error) {
        if (endsFlush(error)) throw error;
        const { status, details } = error as NetError;
        const conflict = v.safeParse(conflictSchema, details);
        const revision =
          status === 404 ? 0 : conflict.success ? conflict.output.current_revision : null;
        if (retried.has(id) || revision === null) {
          settled.add(id);
          continue;
        }
        retried.add(id);
        await edit(async () => {
          const queued = (await cache.folderQueue()).find((it) => it.id === id);
          if (queued?.writeId !== writeId) return;
          await cache.commit({ enqueueFolders: [{ ...queued, expectedRevision: revision }] });
        });
      }
    }
  }

  /** Sends everything that is queued. Returns the conflict copies by the ID of the original. */
  const flush = (): Promise<ReadonlyMap<string, string>> =>
    inOrder(async () => {
      // First, because the server refuses an item in a folder that it does not know.
      await flushFolders();
      const copies = new Map<string, string>();
      // Each of these stays queued until the next time, so that no answer can keep us busy forever.
      const settled = new Set<string>();
      const retried = new Set<string>();
      for (;;) {
        const write = (await cache.queue()).find(({ id }) => !settled.has(id));
        if (write === undefined) return copies;
        const { id, operation, expectedRevision } = write;
        try {
          await send(write);
        } catch (error) {
          if (endsFlush(error)) throw error;
          const { status, details } = error as NetError;
          const conflict = v.safeParse(conflictSchema, details);
          if (retried.has(id)) {
            settled.add(id);
          } else if (status === 404 && operation === "delete") {
            await edit(() => cache.commit({ dequeue: [{ ...write, revision: 0 }] }));
          } else if (status === 404 && expectedRevision > 0) {
            // Deleted for good on the server, but edited here.
            await rebase(write, 0);
          } else if (status === 409 && conflict.success) {
            const { current_revision: revision } = conflict.output;
            // Created and deleted here, while the answer to the first request got lost.
            if (operation === "delete" && expectedRevision === 0) await rebase(write, revision);
            else {
              const copyId = await resolve(write, conflict.output);
              if (copyId !== null) {
                copies.set(id, copyId);
                // A server that also refuses the copy would get copies of copies.
                retried.add(copyId);
              }
            }
          } else {
            settled.add(id);
          }
          retried.add(id);
        }
      }
    });

  /** The change is safe already, so a server that does not answer is no error. */
  const tryToFlush = () => flush().catch((): ReadonlyMap<string, string> => new Map());

  async function enqueue(make: () => Promise<QueuedWrite>): Promise<QueuedWrite> {
    return edit(async () => {
      const write = await make();
      await cache.commit({ enqueue: [write] });
      return write;
    });
  }

  /** The new version of an item, or `null` if it stays the same. */
  function rearranged(
    core: Core,
    handle: number,
    userId: string,
    { id, revision, ...previous }: LocalItem,
    change: Rearrangement["edit"],
  ): QueuedWrite | null {
    const record = itemRecord(userId, id);
    const item = JSON.parse(core.decrypt_item(handle, previous.envelope, ...record)) as SortedJson;
    const before: Labels = {
      ...{ folderId: item.folder_id ?? null, tags: item.tags ?? [] },
      favorite: item.favorite ?? false,
    };
    const { folderId, tags, favorite } = change(before);
    const isSame =
      folderId === before.folderId && favorite === before.favorite && isSameList(tags, before.tags);
    if (isSame) return null;
    const json = JSON.stringify({
      ...{ ...item, folder_id: folderId, tags, favorite },
      ...{ item_version: item.item_version + 1, updated_at: now() },
    });
    return putOf(core, handle, userId, { id, json, expectedRevision: revision, previous });
  }

  return {
    read,
    flush,

    /**
     * Sorts many items at once, and changes folders with them. All of it is stored, or nothing.
     * Leaves out what somebody has deleted meanwhile. Returns how many items are different now.
     */
    async rearrange({ itemIds, edit: change, folders = [] }: Rearrangement): Promise<number> {
      const count = await edit(async () => {
        const enqueue: QueuedWrite[] = [];
        for (let at = 0; at < itemIds.length; at += CHUNK) {
          if (at > 0) await pause();
          const chunk = await Promise.all(itemIds.slice(at, at + CHUNK).map(read));
          await session.run((core, handle, userId) => {
            for (const item of chunk) {
              if (item === undefined) continue;
              const write = rearranged(core, handle, userId, item, change);
              if (write !== null) enqueue.push(write);
            }
          });
        }
        const known = new Map((await localFolders(cache)).map((it) => [it.id, it]));
        const enqueueFolders = await session.run((core, handle, userId) =>
          folders.map(({ id, edit: changeFolder }): QueuedFolder => {
            const before = known.get(id);
            const after = changeFolder(before ? openFolder(core, handle, userId, before) : null);
            const text = after === null ? "" : JSON.stringify(after);
            // It takes any text, and only the name of the record says that this is a folder.
            const sealed = core.encrypt_item(handle, text, ...folderRecord(userId, id));
            return {
              ...{ id, writeId: crypto.randomUUID(), expectedRevision: before?.revision ?? 0 },
              ...{ schemaVersion: SCHEMA_VERSION, envelope: new Uint8Array(sealed) },
              queuedAt: now(),
            };
          }),
        );
        await cache.commit({ enqueue, enqueueFolders });
        return enqueue.length;
      });
      // Sending hundreds of them takes a while, and all are safe here already.
      void tryToFlush();
      return count;
    },

    /** Moves many items to the trash. Returns how many there were. */
    async removeAll(itemIds: readonly string[]): Promise<number> {
      const count = await edit(async () => {
        const items = await Promise.all(itemIds.map(read));
        await session.run(() => {});
        const enqueue = items.flatMap((it) =>
          it === undefined ? [] : [deletionOf(it.id, it.revision)],
        );
        await cache.commit({ enqueue });
        return enqueue.length;
      });
      void tryToFlush();
      return count;
    },

    /** `item` is the JSON of `decrypt_item`. Without an ID, it is a new item. */
    async save(change: {
      readonly itemId?: string;
      /** The revision that the user was looking at. */
      readonly expectedRevision?: number;
      /** Or how to make it from the one that is stored, which nothing else can change meanwhile. */
      readonly item: string | ((previous: string | null) => string);
    }): Promise<Saved> {
      const { itemId, expectedRevision = 0, item } = change;
      if ((itemId === undefined) !== (change.expectedRevision === undefined)) {
        throw new ProtocolError("Malformed");
      }
      const { id } = await enqueue(async () => {
        const id = itemId ?? crypto.randomUUID();
        const previous = itemId === undefined ? undefined : await read(id);
        if (itemId !== undefined && previous === undefined) throw new ProtocolError("NotFound");
        return session.run((core, handle, userId) => {
          const stored = () =>
            previous === undefined
              ? null
              : core.decrypt_item(handle, previous.envelope, ...itemRecord(userId, id));
          const json = typeof item === "string" ? item : item(stored());
          return putOf(core, handle, userId, {
            ...{ id, json, expectedRevision },
            ...(previous && { previous }),
          });
        });
      });
      const conflictCopyId = (await tryToFlush()).get(id);
      const revision = (await read(id))?.revision ?? expectedRevision;
      return { itemId: id, revision, ...(conflictCopyId && { conflictCopyId }) };
    },

    /**
     * Makes a passkey in a login that exists, or in a new one. Returns the response for the site
     * only after the passkey is stored here. The server gets it later.
     */
    async createPasskey(
      home: { readonly itemId: string } | { readonly newItem: string },
      request: object,
    ): Promise<string> {
      let response = "";
      await enqueue(async () => {
        const isNew = "newItem" in home;
        const id = isNew ? crypto.randomUUID() : home.itemId;
        const previous = isNew ? undefined : await read(id);
        if (!isNew && previous === undefined) throw new ProtocolError("NotFound");
        return session.run((core, handle, userId) => {
          const record = itemRecord(userId, id);
          const created = core.webauthn_create(
            ...([handle, ...record, previous?.envelope, isNew ? home.newItem : undefined] as const),
            ...([JSON.stringify(request), BigInt(now())] as const),
          );
          const { ciphertext } = created;
          response = created.response_json;
          created.free();
          const item = JSON.parse(core.decrypt_item(handle, ciphertext, ...record)) as ItemJson;
          const { revision = 0, collectionId } = previous ?? {};
          return writeOf(id, revision, ciphertext, item.folder_id, collectionId);
        });
      });
      void tryToFlush();
      return response;
    },

    /** Moves an item to the trash. */
    async remove(itemId: string, expectedRevision: number): Promise<void> {
      await enqueue(async () => {
        if ((await read(itemId)) === undefined) throw new ProtocolError("NotFound");
        // Deleting needs no key, but the locked vault cannot be changed.
        await session.run(() => {});
        return deletionOf(itemId, expectedRevision);
      });
      await tryToFlush();
    },
  };
}
export type Mutations = ReturnType<typeof createMutations>;
