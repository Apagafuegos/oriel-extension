/** An item as the server has it. The envelope is ciphertext. */
export interface CachedItem {
  readonly id: string;
  readonly folderId: string | null;
  readonly collectionId: string | null;
  readonly revision: number;
  readonly schemaVersion: number;
  readonly envelope: Uint8Array<ArrayBuffer>;
  /** Milliseconds since 1970. Items in the trash stay in the cache. */
  readonly deletedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}
export interface CachedFolder {
  readonly id: string;
  readonly revision: number;
  readonly schemaVersion: number;
  readonly envelope: Uint8Array<ArrayBuffer>;
  readonly deletedAt: number | null;
  readonly updatedAt: number;
}
/** A change that the server does not have yet. There is at most one for each item. */
export interface QueuedWrite {
  readonly id: string;
  /** Changes with every edit, so that an answer to an older one cannot remove a newer one. */
  readonly writeId: string;
  readonly operation: "put" | "delete";
  /** The revision that was edited. 0 for a new item. */
  readonly expectedRevision: number;
  readonly folderId: string | null;
  readonly collectionId: string | null;
  readonly schemaVersion: number;
  /** null for "delete" */
  readonly envelope: Uint8Array<ArrayBuffer> | null;
  readonly queuedAt: number;
}
/** A new version of a folder that the server does not have yet. At most one for each folder. */
export interface QueuedFolder {
  readonly id: string;
  readonly writeId: string;
  readonly expectedRevision: number;
  readonly schemaVersion: number;
  /** The server cannot delete a folder, so one without a content is deleted. */
  readonly envelope: Uint8Array<ArrayBuffer>;
  readonly queuedAt: number;
}
interface Answered {
  readonly id: string;
  readonly writeId: string;
  readonly revision: number;
}
export type CacheErrorCode = "Unavailable" | "Full" | "Failed";
export class CacheError extends Error {
  readonly code: CacheErrorCode;
  constructor(code: CacheErrorCode, cause?: unknown) {
    super(code, { cause });
    this.name = "CacheError";
    this.code = code;
  }
}
export interface CacheChange {
  readonly items?: readonly CachedItem[];
  readonly folders?: readonly CachedFolder[];
  readonly cursor?: number;
  readonly enqueue?: readonly QueuedWrite[];
  /** Answered writes. `revision` is the one that the server gave to the item. */
  readonly dequeue?: readonly Answered[];
  readonly enqueueFolders?: readonly QueuedFolder[];
  readonly dequeueFolders?: readonly Answered[];
}
const VERSION = 2;
const ITEMS = "items";
const FOLDERS = "folders";
const QUEUE = "queue";
const FOLDER_QUEUE = "folder-queue";
const META = "meta";
const CURSOR = "cursor";
const STORES = [ITEMS, FOLDERS, QUEUE, FOLDER_QUEUE, META] as const;
const settled = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const aborted = () => new DOMException("The transaction was aborted", "AbortError");
/** The only kind of error a caller ever sees. */
function asCacheError(error: unknown): CacheError {
  if (error instanceof CacheError) return error;
  if (error instanceof DOMException && error.name === "QuotaExceededError") {
    return new CacheError("Full", error);
  }
  return new CacheError("Failed", error);
}

/** One connection for this operation, closed by the caller. */
function open(database: string): Promise<IDBDatabase> {
  let request: IDBOpenDBRequest;
  try {
    request = indexedDB.open(database, VERSION);
  } catch (error) {
    return Promise.reject(new CacheError("Unavailable", error));
  }
  return new Promise((resolve, reject) => {
    let blocked = false;
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      if (oldVersion < 1) {
        db.createObjectStore(ITEMS, { keyPath: "id" });
        db.createObjectStore(FOLDERS, { keyPath: "id" });
        db.createObjectStore(QUEUE, { keyPath: "id" });
        db.createObjectStore(META);
      }
      if (oldVersion < 2) db.createObjectStore(FOLDER_QUEUE, { keyPath: "id" });
    };
    request.onblocked = () => {
      blocked = true;
      reject(new CacheError("Unavailable", aborted()));
    };
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
    request.onerror = () => reject(new CacheError("Unavailable", request.error));
  });
}

/** The encrypted records of the vault, as the background keeps them between syncs. */
export function createCache(database = "oriel-vault", onChanged: () => void = () => {}) {
  /** One connection and one transaction, and only CacheError escapes. */
  async function use<T>(
    mode: IDBTransactionMode,
    work: (transaction: IDBTransaction) => Promise<T>,
  ): Promise<T> {
    try {
      const db = await open(database);
      try {
        const transaction = db.transaction([...STORES], mode, {
          // A site may only learn of a passkey that also survives a power failure.
          durability: "strict",
        });
        const done = new Promise<void>((resolve, reject) => {
          transaction.oncomplete = () => resolve();
          transaction.onabort = () => reject(transaction.error ?? aborted());
        });
        try {
          const result = await work(transaction);
          await done;
          return result;
        } catch (error) {
          try {
            transaction.abort();
          } catch {
            // It already failed and is aborting.
          }
          await done.catch(() => undefined);
          throw error;
        }
      } finally {
        db.close();
      }
    } catch (error) {
      throw asCacheError(error);
    }
  }
  /** Everything or nothing. Answers are handled before the writes that may replace them. */
  async function apply(transaction: IDBTransaction, change: CacheChange): Promise<void> {
    const replace = async (
      name: string,
      dequeue: readonly Answered[] = [],
      enqueue: readonly (QueuedWrite | QueuedFolder)[] = [],
    ) => {
      const queue = transaction.objectStore(name);
      for (const answered of dequeue) {
        const stored = await settled<Answered | undefined>(queue.get(answered.id));
        if (stored === undefined) continue;
        if (stored.writeId === answered.writeId) queue.delete(answered.id);
        else queue.put({ ...stored, expectedRevision: answered.revision });
      }
      for (const write of enqueue) queue.put(write);
    };
    await replace(QUEUE, change.dequeue, change.enqueue);
    await replace(FOLDER_QUEUE, change.dequeueFolders, change.enqueueFolders);
    if (change.cursor !== undefined) {
      const meta = transaction.objectStore(META);
      const stored = await settled<number | undefined>(meta.get(CURSOR));
      meta.put(Math.max(stored ?? 0, change.cursor), CURSOR);
    }

    const items = transaction.objectStore(ITEMS);
    for (const item of change.items ?? []) {
      const stored = await settled<CachedItem | undefined>(items.get(item.id));
      if (stored === undefined || stored.revision <= item.revision) items.put(item);
    }
    const folders = transaction.objectStore(FOLDERS);
    for (const folder of change.folders ?? []) {
      const stored = await settled<CachedFolder | undefined>(folders.get(folder.id));
      if (stored === undefined || stored.revision <= folder.revision) folders.put(folder);
    }
  }
  const get = <T>(name: string, key: IDBValidKey) =>
    use("readonly", (t) => settled<T>(t.objectStore(name).get(key)));
  const all = <T>(name: string) =>
    use("readonly", (t) => settled<T[]>(t.objectStore(name).getAll()));
  const oldest = (a: { queuedAt: number }, b: { queuedAt: number }) => a.queuedAt - b.queuedAt;
  return {
    item: (id: string) => get<CachedItem | undefined>(ITEMS, id),
    items: () => all<CachedItem>(ITEMS),
    folders: () => all<CachedFolder>(FOLDERS),
    /** The revision up to which everything is here. 0 at first. */
    cursor: async () => (await get<number | undefined>(META, CURSOR)) ?? 0,
    queuedWrite: (id: string) => get<QueuedWrite | undefined>(QUEUE, id),
    /** Oldest first. */
    queue: async () => (await all<QueuedWrite>(QUEUE)).sort(oldest),
    /** Oldest first. */
    folderQueue: async () => (await all<QueuedFolder>(FOLDER_QUEUE)).sort(oldest),
    /** The server has everything. */
    isSent: () =>
      use("readonly", async (t) => {
        const counts = [QUEUE, FOLDER_QUEUE].map((it) => settled(t.objectStore(it).count()));
        return (await Promise.all(counts)).every((it) => it === 0);
      }),
    /** Everything or nothing. */
    async commit(change: CacheChange): Promise<void> {
      await use("readwrite", (t) => apply(t, change));
      const { cursor: _, ...records } = change;
      if (Object.values(records).some((it) => it.length > 0)) onChanged();
    },
    async clear(): Promise<void> {
      await use("readwrite", async (t) => {
        for (const name of STORES) t.objectStore(name).clear();
      });
      onChanged();
    },
  };
}
export type Cache = ReturnType<typeof createCache>;
