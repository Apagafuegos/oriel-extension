import { fromBase64, toBase64 } from "./base64.ts";
import type { Session } from "./session.ts";
import type { Sealer } from "./storage.ts";

/**
 * Encrypts what this device keeps besides the items, with the key of the vault. `name` tells the
 * records apart, so that one can never be read as another.
 */
export function createSealer(session: Pick<Session, "run">, name: string): Sealer {
  const record = (userId: string) => [userId, "device", name] as const;
  return {
    seal: (text) =>
      session.run((core, handle, userId) =>
        toBase64(core.encrypt_item(handle, text, ...record(userId))),
      ),
    open: (sealed) =>
      session.run((core, handle, userId) =>
        core.decrypt_text(handle, fromBase64(sealed), ...record(userId)),
      ),
  };
}
