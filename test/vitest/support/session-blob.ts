/** What `export_session_blob` returns for a chosen key. The module has no other way to take one. */
export function sessionBlob(accountId: string, key: Uint8Array): Uint8Array {
  const id = new TextEncoder().encode(accountId);
  if (id.length > 23) throw new Error("This needs a longer header");
  // [1, account, created, expires, epoch, key], with the years 1970 and 2106 as times.
  const head = [0x86, 1, 0x60 + id.length, ...id, 0, 0x1a, 255, 255, 255, 255, 0, 0x58, key.length];
  return new Uint8Array([...head, ...key]);
}
