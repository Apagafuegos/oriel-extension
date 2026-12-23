import { afterEach, expect, it } from "vitest";
import {
  type CachedFolder,
  type CachedItem,
  CacheError,
  createCache,
  type QueuedWrite,
} from "../../src/vault/cache.ts";

const DATABASE = "oriel-vault-cache-test";
afterEach(() => void indexedDB.deleteDatabase(DATABASE));

const bytes = (...values: number[]) => new Uint8Array(values);
const item = (over: Partial<CachedItem> = {}): CachedItem =>
  ({ id: "item-1", revision: 1, envelope: bytes(1), ...over }) as unknown as CachedItem;
const folder = (over: Partial<CachedFolder> = {}): CachedFolder =>
  ({ id: "folder-1", envelope: bytes(9), ...over }) as unknown as CachedFolder;
const write = (over: Partial<QueuedWrite> = {}): QueuedWrite =>
  ({ id: "item-1", writeId: "w1", queuedAt: 1, ...over }) as unknown as QueuedWrite;

it("starts empty", async () => {
  const cache = createCache(DATABASE);
  expect(await cache.items()).toEqual([]);
  expect(await cache.folders()).toEqual([]);
  expect(await cache.queue()).toEqual([]);
  expect(await cache.cursor()).toBe(0);
  expect(await cache.item("item-1")).toBeUndefined();
});

it("keeps records for the next connection", async () => {
  await createCache(DATABASE).commit({ items: [item()], folders: [folder()], cursor: 5 });
  const again = createCache(DATABASE);
  expect((await again.item("item-1"))?.envelope).toEqual(bytes(1));
  expect((await again.folders())[0]?.envelope).toEqual(bytes(9));
  expect(await again.cursor()).toBe(5);
});

it("keeps the newest revision", async () => {
  const cache = createCache(DATABASE);
  await cache.commit({ items: [item({ revision: 3, envelope: bytes(3) })] });
  await cache.commit({ items: [item({ revision: 2, envelope: bytes(2) })] });
  expect((await cache.item("item-1"))?.envelope).toEqual(bytes(3));
  await cache.commit({ items: [item({ revision: 3, envelope: bytes(4) })] });
  expect((await cache.item("item-1"))?.envelope).toEqual(bytes(4));
});

it("never moves the cursor back", async () => {
  const cache = createCache(DATABASE);
  await cache.commit({ cursor: 7 });
  await cache.commit({ cursor: 3 });
  expect(await cache.cursor()).toBe(7);
  await cache.commit({ cursor: 9 });
  expect(await cache.cursor()).toBe(9);
});

it("stores nothing when a commit fails", async () => {
  const cache = createCache(DATABASE);
  const broken = { ...item(), extra: () => undefined } as unknown as CachedItem;
  const error = await cache.commit({ items: [item(), broken], cursor: 4 }).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(CacheError);
  expect((error as CacheError).code).toBe("Failed");
  expect(await cache.items()).toEqual([]);
  expect(await cache.cursor()).toBe(0);
});

it("answers a queued write", async () => {
  const cache = createCache(DATABASE);
  await cache.commit({ enqueue: [write({ writeId: "w1" })] });
  await cache.commit({ dequeue: [{ id: "item-1", writeId: "w1", revision: 2 }] });
  expect(await cache.queuedWrite("item-1")).toBeUndefined();
  await cache.commit({ enqueue: [write({ writeId: "w2" })] });
  await cache.commit({ dequeue: [{ id: "item-1", writeId: "w1", revision: 7 }] });
  expect(await cache.queuedWrite("item-1")).toMatchObject({ writeId: "w2", expectedRevision: 7 });
});

it("returns queued writes oldest first", async () => {
  const cache = createCache(DATABASE);
  const enqueue = [write({ id: "b", queuedAt: 2 }), write({ id: "a", queuedAt: 1 })];
  await cache.commit({ enqueue });
  expect((await cache.queue()).map((entry) => entry.id)).toEqual(["a", "b"]);
});

it("empties everything", async () => {
  const cache = createCache(DATABASE);
  await cache.commit({ items: [item()], folders: [folder()], enqueue: [write()], cursor: 3 });
  await cache.clear();
  expect(await cache.items()).toEqual([]);
  expect(await cache.folders()).toEqual([]);
  expect(await cache.queue()).toEqual([]);
  expect(await cache.cursor()).toBe(0);
});

it("reports an unavailable database", async () => {
  const blocker = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 2);
    request.onupgradeneeded = () => request.result.createObjectStore("items");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  blocker.close();
  const error = await createCache(DATABASE)
    .cursor()
    .catch((e: unknown) => e);
  expect(error).toBeInstanceOf(CacheError);
  expect((error as CacheError).code).toBe("Unavailable");
});
