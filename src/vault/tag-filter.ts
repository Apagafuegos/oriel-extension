import { createQueue, type Sealer, type StorageArea } from "./storage.ts";

// The tags whose items this browser suggests. They say something about the vault, so they are
// stored like the vault itself, and only on this device. `items.ts` decides what they mean.

export const TAG_FILTER = "tagFilter";

export interface TagFilterOptions extends Sealer {
  /** `storage.local`. Gets only the sealed tags. */
  readonly area: StorageArea;
}

export function createTagFilter({ area, seal, open }: TagFilterOptions) {
  const enqueue = createQueue();
  async function load(): Promise<readonly string[]> {
    const sealed = (await area.get(TAG_FILTER))[TAG_FILTER] as string | undefined;
    return sealed === undefined ? [] : (JSON.parse(await open(sealed)) as string[]);
  }
  async function save(tags: readonly string[]): Promise<void> {
    if (tags.length === 0) await area.remove(TAG_FILTER);
    else await area.set({ [TAG_FILTER]: await seal(JSON.stringify([...new Set(tags)])) });
  }
  return {
    /** In the order in which the user chose them. Empty if they cannot be read. */
    get: (): Promise<readonly string[]> => enqueue(load).catch(() => []),
    set: (tags: readonly string[]): Promise<void> => enqueue(() => save(tags)),
    /** A tag is only a name, so whoever changes it has to say so here. */
    renamed: (from: string, to: string): Promise<void> =>
      enqueue(async () => {
        const tags = await load();
        if (tags.includes(from)) await save(tags.map((it) => (it === from ? to : it)));
      }),
  };
}
