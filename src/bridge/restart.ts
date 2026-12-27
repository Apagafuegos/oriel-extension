import * as v from "valibot";
import type { StorageArea } from "@/src/vault/storage.ts";

// Chromium decides what a background may use when it starts. One that runs while the user allows
// native messaging never gets `connectNative`, so the extension has to start again. What the user
// has asked for goes on after that.

const NAME = "desktopRestart";
/** What was asked for longer ago would come as a surprise. */
const FRESH_MS = 30_000;
const schema = v.strictObject({ isPairing: v.boolean(), at: v.number() });

export function createRestart(options: {
  /** `storage.local`, because the browser empties the other one. */
  readonly area: StorageArea;
  readonly now: () => number;
  readonly reload: () => void;
}) {
  const { area, now, reload } = options;
  return {
    async start(isPairing: boolean): Promise<void> {
      await area.set({ [NAME]: { isPairing, at: now() } });
      reload();
    },
    /** What the user was doing before the restart, only once. `null` if there was none. */
    async resume(): Promise<{ readonly isPairing: boolean } | null> {
      const stored = (await area.get(NAME))[NAME];
      if (stored === undefined) return null;
      await area.remove(NAME);
      const parsed = v.safeParse(schema, stored);
      if (!parsed.success) return null;
      const { isPairing, at } = parsed.output;
      return Math.abs(now() - at) < FRESH_MS ? { isPairing } : null;
    },
  };
}
