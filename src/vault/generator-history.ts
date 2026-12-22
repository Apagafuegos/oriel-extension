import { createQueue, type Sealer, type StorageArea } from "./storage.ts";

// Remembers every generated password. An entry is stored before the password goes to a page, so
// that nobody is locked out of an account whose password was never saved.

export const GENERATOR_HISTORY = "generatorHistory";
const MAX_ENTRIES = 100;

export interface GeneratedPassword {
  readonly password: string;
  /** Origin of the page it was made for. Empty if it came from the generator view. */
  readonly site: string;
  readonly createdAt: number;
}
export interface GeneratorHistoryOptions extends Sealer {
  /** `storage.local`. Gets only sealed entries. */
  readonly area: StorageArea;
  readonly now: () => number;
}

export function createGeneratorHistory({ area, seal, open, now }: GeneratorHistoryOptions) {
  const enqueue = createQueue();
  const load = async () =>
    ((await area.get(GENERATOR_HISTORY))[GENERATOR_HISTORY] as readonly string[] | undefined) ?? [];
  return {
    /** Resolves when the entry is stored. Rejects when it could not be, and then nothing is filled. */
    add: (password: string, site: string): Promise<void> =>
      enqueue(async () => {
        const entry: GeneratedPassword = { password, site, createdAt: now() };
        const sealed = await seal(JSON.stringify(entry));
        await area.set({ [GENERATOR_HISTORY]: [sealed, ...(await load())].slice(0, MAX_ENTRIES) });
      }),
    /** Newest first. */
    async list(): Promise<GeneratedPassword[]> {
      return Promise.all(
        (await load()).map(async (sealed) => JSON.parse(await open(sealed)) as GeneratedPassword),
      );
    },
    clear: () => enqueue(() => area.remove(GENERATOR_HISTORY)),
  };
}
export type GeneratorHistory = ReturnType<typeof createGeneratorHistory>;
