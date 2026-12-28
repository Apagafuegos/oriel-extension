import type { Identity } from "./responder.ts";

// Permissions for agents as the desktop app signs them, written from the description of `oriel-core`.

export interface GrantFields {
  readonly id: string;
  readonly principal: string;
  readonly itemIds: readonly string[];
  readonly tags: readonly string[];
  readonly hosts: readonly string[];
  /** 1 proxy, 3 browser fill, 4 new secret, 5 SSH, 6 short-lived token. 2 is not used any more. */
  readonly operations: readonly number[];
  /** Unix times in seconds. */
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly maxUses: number | null;
  /** 1 read, 2 read and change. */
  readonly access: number;
  /** Where a request may carry the secret: 1 bearer, 2 basic, 3 the header that is named. */
  readonly place: readonly [1 | 2] | readonly [3, string];
}

export type Cbor = number | string | boolean | null | Uint8Array | readonly Cbor[];

export function encode(value: Cbor): number[] {
  const head = (type: number, size: number): number[] => {
    const major = type << 5;
    if (size < 24) return [major | size];
    const [code, length] =
      size < 256 ? [24, 1] : size < 65_536 ? [25, 2] : size < 2 ** 32 ? [26, 4] : [27, 8];
    const bytes = Array.from({ length: length as number }, (_, at) =>
      Number((BigInt(size) >> BigInt(8 * ((length as number) - 1 - at))) & 255n),
    );
    return [major | (code as number), ...bytes];
  };
  if (value === null) return [0xf6];
  if (typeof value === "boolean") return [value ? 0xf5 : 0xf4];
  if (typeof value === "number") return head(0, value);
  if (typeof value === "string") {
    const text = new TextEncoder().encode(value);
    return [...head(3, text.length), ...text];
  }
  if (value instanceof Uint8Array) return [...head(2, value.length), ...value];
  return [...head(4, value.length), ...value.flatMap(encode)];
}

export function signGrant(identity: Identity, it: GrantFields) {
  const grant = encode([
    ...[2, it.id, it.principal, it.itemIds, it.tags, it.hosts, it.operations],
    ...[it.issuedAt, it.expiresAt, it.maxUses, false, it.access, it.place],
  ]);
  const signature = identity.signGrant(Uint8Array.from(grant));
  return { grant_cbor: grant, grant_signature: [...signature] };
}
