import * as v from "valibot";
import { MESSAGES, type Payload, type Settings } from "@/src/protocol/messages.ts";
import { createQueue, type StorageArea } from "./storage.ts";

// The settings of this device. They say nothing about the vault and are needed while it is locked,
// so they are stored as they are.

const NAME = "settings";

export const DEFAULTS: Settings = {
  ...{ lockAfterMinutes: 15, clipboardClearSeconds: 30 },
  ...{ inlineMenu: true, accessibleMenu: false, continueSignIn: true, copyTotpAfterFill: true },
  ...{ passkeyUpgrades: false, lockWithDesktop: true, agentFill: false },
};

/** `area` is `storage.local`. */
export function createSettings(area: StorageArea) {
  const enqueue = createQueue();
  async function get(): Promise<Settings> {
    const { payload } = MESSAGES["settings/update"];
    const stored = v.safeParse(payload, (await area.get(NAME))[NAME]);
    return { ...DEFAULTS, ...(stored.success ? stored.output : {}) };
  }
  return {
    get,
    update: (change: Payload<"settings/update">): Promise<void> =>
      enqueue(async () => area.set({ [NAME]: { ...(await get()), ...change } })),
  };
}
