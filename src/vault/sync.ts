import * as v from "valibot";
import type { AccountStore } from "./account.ts";
import type { Cache } from "./cache.ts";
import { NetError } from "./net.ts";
import { folderSchema, itemSchema } from "./records.ts";

// Brings the changes of the server into the cache. Only one run at a time, so that two syncs
// cannot pull the same pages.

const PAGE_SIZE = 500;
const pageSchema = v.object({
  items: v.array(itemSchema),
  folders: v.array(folderSchema),
  latest_revision: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  has_more: v.boolean(),
});

export function createSync(options: {
  readonly cache: Pick<Cache, "cursor" | "commit">;
  readonly request: AccountStore["request"];
  /** Sends queued changes. */
  readonly flush: () => Promise<unknown>;
  /** The cache has something new. */
  readonly onChanged: () => void;
}) {
  const { cache, request, flush, onChanged } = options;
  /** The run in progress, and the one further run that calls during it share. */
  let running: Promise<void> | null = null;
  let next: Promise<void> | null = null;

  async function syncOnce(): Promise<void> {
    await flush();
    let stored = false;
    let since = await cache.cursor();
    try {
      for (;;) {
        const page = await request({
          method: "GET",
          path: `/api/v1/sync?since=${since}&limit=${PAGE_SIZE}`,
          reply: pageSchema,
        });
        await cache.commit({
          items: page.items,
          folders: page.folders,
          cursor: page.latest_revision,
        });
        if (page.items.length > 0 || page.folders.length > 0) stored = true;
        if (!page.has_more) return;
        // Without a newer revision, the same page would come again forever.
        if (page.latest_revision <= since) throw new NetError(502);
        since = page.latest_revision;
      }
    } finally {
      if (stored) onChanged();
    }
  }

  function begin(): Promise<void> {
    const result = syncOnce().finally(() => {
      running = null;
    });
    running = result;
    return result;
  }

  function run(): Promise<void> {
    // The further run comes first, or a call right after the current one could start beside it.
    if (next !== null) return next;
    if (running === null) return begin();
    next = running
      .catch(() => {})
      .then(() => {
        next = null;
        return begin();
      });
    return next;
  }

  return { run };
}
export type Sync = ReturnType<typeof createSync>;
