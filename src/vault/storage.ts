/** The part of `browser.storage.session` and `browser.storage.local` that is needed here. */
export interface StorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Runs one task after the other, also after one has failed. */
export function createQueue() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const result = last.then(task, task);
    last = result.catch(() => {});
    return result;
  };
}

interface Expiring {
  /** Milliseconds since 1970. */
  readonly expiresAt: number;
}

/**
 * One value per tab that outlives a suspended background. The area must be `storage.session`,
 * which the browser keeps in memory and hides from web pages. Values disappear when they expire:
 * `onExpired` runs at that time if the background is awake, and an alarm wakes it otherwise.
 */
export function createTabStore<T extends Expiring>(options: {
  readonly area: StorageArea;
  readonly key: string;
  readonly now: () => number;
  /** Asks for a call of `sweep` at a time, also if the background is suspended until then. */
  readonly wakeAt: (name: string, time: number | null) => void;
  readonly onExpired?: (tabId: number, value: T) => void;
}) {
  const { area, key, now, wakeAt, onExpired } = options;
  const enqueue = createQueue();
  const name = `expire:${key}`;

  async function load(): Promise<Record<string, T>> {
    return { ...((await area.get(key))[key] as Record<string, T> | undefined) };
  }
  async function save(all: Record<string, T>): Promise<void> {
    const times = Object.values(all).map(({ expiresAt }) => expiresAt);
    if (times.length === 0) await area.remove(key);
    else await area.set({ [key]: all });
    wakeAt(name, times.length === 0 ? null : Math.min(...times));
  }
  const change = (run: (all: Record<string, T>) => void | Promise<void>) =>
    enqueue(async () => {
      const all = await load();
      await run(all);
      await save(all);
    });
  const current = (value: T | undefined) =>
    value !== undefined && value.expiresAt > now() ? value : undefined;

  return {
    name,
    get: (tabId: number): Promise<T | undefined> =>
      enqueue(async () => current((await load())[tabId])),
    set: (tabId: number, value: T) =>
      change((all) => {
        all[tabId] = value;
      }),
    /**
     * Makes a new value from the old one, or deletes it. Whoever reads after this call gets the
     * result, which `get` and then `set` do not guarantee.
     */
    async update(
      tabId: number,
      run: (before: T | undefined) => Promise<T | undefined>,
    ): Promise<T | undefined> {
      let value: T | undefined;
      await change(async (all) => {
        value = await run(current(all[tabId]));
        if (value === undefined) delete all[tabId];
        else all[tabId] = value;
      });
      return value;
    },
    delete: (tabId: number) =>
      change((all) => {
        delete all[tabId];
      }),
    clear: () => enqueue(() => save({})),
    /** Deletes what has expired. */
    sweep: () =>
      change((all) => {
        for (const [tabId, value] of Object.entries(all)) {
          if (value.expiresAt > now()) continue;
          delete all[tabId];
          onExpired?.(Number(tabId), value);
        }
      }),
  };
}
export type TabStore<T extends Expiring> = ReturnType<typeof createTabStore<T>>;

/** Encrypts and decrypts with the keys of the unlocked vault. Both throw while it is locked. */
export interface Sealer {
  seal(text: string): Promise<string>;
  open(sealed: string): Promise<string>;
}
