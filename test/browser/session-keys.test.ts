import { afterEach, expect, it } from "vitest";
import { createKeyStore } from "../../src/vault/key-store.ts";

const DATABASE = "oriel-keys-test";
afterEach(() => void indexedDB.deleteDatabase(DATABASE));

const newKey = () =>
  crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);

it("keeps a key that no script can read", async () => {
  const key = await newKey();
  const algorithm = { name: "AES-GCM", iv: new Uint8Array(12) };
  const sealed = await crypto.subtle.encrypt(algorithm, key, new Uint8Array([1, 2, 3]));
  await createKeyStore(DATABASE).set("session", key);

  const kept = await createKeyStore(DATABASE).get("session");
  if (kept === undefined) throw new Error("The key is missing");
  expect(kept.extractable).toBe(false);
  await expect(crypto.subtle.exportKey("raw", kept)).rejects.toThrow();
  const opened = await crypto.subtle.decrypt(algorithm, kept, sealed);
  expect([...new Uint8Array(opened)]).toEqual([1, 2, 3]);
});

it("replaces and deletes by name", async () => {
  const keys = createKeyStore(DATABASE);
  expect(await keys.get("session")).toBeUndefined();
  await Promise.all([keys.set("session", await newKey()), keys.set("bridge", await newKey())]);
  await keys.delete("session");
  await keys.delete("session");
  expect(await keys.get("session")).toBeUndefined();
  expect(await keys.get("bridge")).toBeInstanceOf(CryptoKey);
});
