import type {
  Cache,
  CacheChange,
  CachedFolder,
  CachedItem,
  QueuedFolder,
  QueuedWrite,
} from "../../../src/vault/cache.ts";

/** The cache of a vault without a database. */
export function memoryCache(onChanged: () => void = () => {}) {
  const items = new Map<string, CachedItem>();
  const folders = new Map<string, CachedFolder>();
  const queue = new Map<string, QueuedWrite>();
  const folderQueue = new Map<string, QueuedFolder>();
  function answer<T extends { writeId: string; expectedRevision: number }>(
    writes: Map<string, T>,
    dequeue: CacheChange["dequeue"] = [],
  ) {
    for (const { id, writeId, revision } of dequeue) {
      const stored = writes.get(id);
      if (stored?.writeId === writeId) writes.delete(id);
      else if (stored) writes.set(id, { ...stored, expectedRevision: revision });
    }
  }
  const cache: Omit<Cache, "clear" | "cursor"> = {
    item: async (id) => items.get(id),
    items: async () => [...items.values()],
    folders: async () => [...folders.values()],
    queuedWrite: async (id) => queue.get(id),
    queue: async () => [...queue.values()],
    folderQueue: async () => [...folderQueue.values()],
    isSent: async () => queue.size + folderQueue.size === 0,
    async commit(change) {
      answer(queue, change.dequeue);
      answer(folderQueue, change.dequeueFolders);
      for (const it of change.enqueue ?? []) queue.set(it.id, it);
      for (const it of change.enqueueFolders ?? []) folderQueue.set(it.id, it);
      for (const it of change.items ?? []) items.set(it.id, it);
      for (const it of change.folders ?? []) folders.set(it.id, it);
      onChanged();
    },
  };
  return cache as Cache;
}
