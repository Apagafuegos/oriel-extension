import * as v from "valibot";
import { fromBase64, toBase64 } from "@/src/vault/base64.ts";
import type { Core } from "@/src/vault/core.ts";
import type { KeyStore } from "@/src/vault/key-store.ts";
import type { StorageArea } from "@/src/vault/storage.ts";

// The keys that prove to the desktop app which browser this is, and the keys of the desktop app
// that the user has paired. The bridge works while the vault is locked, so no key of the vault can
// protect them. A key that nobody can read does it, which binds them to this browser profile.

const NAME = "bridge";
const base64 = v.pipe(v.string(), v.minLength(1), v.base64());
const schema = v.strictObject({
  v: v.literal(1),
  iv: base64,
  seeds: base64,
  /** The paired desktop app. */
  peer: base64,
});

type IdentityCore = Pick<
  Core,
  "bridge_identity_create" | "bridge_identity_export" | "bridge_identity_import"
>;
export interface Pairing {
  /** Handle of the module. Whoever loads or creates it has to close it. */
  readonly identity: number;
  readonly peer: Uint8Array;
}

export function createPairingStore(options: {
  /** `storage.local` */
  readonly area: StorageArea;
  readonly keys: KeyStore;
}) {
  const { area, keys } = options;

  return {
    async isPaired(): Promise<boolean> {
      return v.is(schema, (await area.get(NAME))[NAME]);
    },
    async load(core: IdentityCore): Promise<Pairing | null> {
      const parsed = v.safeParse(schema, (await area.get(NAME))[NAME]);
      const key = await keys.get(NAME);
      if (!parsed.success || key === undefined) return null;
      const { iv, seeds, peer } = parsed.output;
      const algorithm = { name: "AES-GCM", iv: fromBase64(iv) };
      const plain = new Uint8Array(
        await crypto.subtle
          .decrypt(algorithm, key, fromBase64(seeds))
          .catch(() => new ArrayBuffer()),
      );
      if (plain.length === 0) return null;
      try {
        return { identity: core.bridge_identity_import(plain), peer: fromBase64(peer) };
      } finally {
        plain.fill(0);
      }
    },
    /** Every pairing has keys of its own, so a desktop app that was removed learns nothing. */
    async save(core: IdentityCore, { identity, peer }: Pairing): Promise<void> {
      const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
        ...(["encrypt", "decrypt"] as const),
      ]);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const plain = core.bridge_identity_export(identity) as Uint8Array<ArrayBuffer>;
      try {
        const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain);
        await keys.set(NAME, key);
        const seeds = toBase64(new Uint8Array(sealed));
        await area.set({ [NAME]: { v: 1, iv: toBase64(iv), seeds, peer: toBase64(peer) } });
      } finally {
        plain.fill(0);
      }
    },
    async remove(): Promise<void> {
      await area.remove(NAME);
      await keys.delete(NAME);
    },
  };
}
export type PairingStore = ReturnType<typeof createPairingStore>;
