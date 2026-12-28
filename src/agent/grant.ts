import * as v from "valibot";
import type { AgentFillCode } from "@/src/bridge/messages.ts";
import type { Core } from "@/src/vault/core.ts";
import type { StorageArea } from "@/src/vault/storage.ts";
import { createQueue } from "@/src/vault/storage.ts";

// What an agent may do, as the user has allowed it in the desktop app. The app signs that with the
// key that it has proved while pairing. The extension checks it again, whatever the app says.

/** Ends a request. Holds nothing but the code that the agent learns. */
export class Refusal extends Error {
  readonly code: AgentFillCode;
  constructor(code: AgentFillCode) {
    super(code);
    this.code = code;
  }
}

/** The signing key is the last part of what `bridge_peer_identity` returns. */
const SIGNING_KEY_BYTES = 1 + 32 + 1952;

const grantSchema = v.object({
  grant_id: v.string(),
  principal_id: v.string(),
  expires_at_unix: v.number(),
  /** `secret_place` is left out, because it is only about HTTP requests. */
  access_level: v.picklist(["read", "read_write"]),
  /** Not in the grants of `oriel-core` 0.10.0. Until it is, no grant can forbid it. */
  forbid_automation: v.optional(v.boolean(), false),
});
export type Grant = v.InferOutput<typeof grantSchema>;

export interface GrantTarget {
  readonly itemId: string;
  readonly tags: readonly string[];
  /** Origin of the document. */
  readonly origin?: string;
}

/** Counts by the ID of the grant, because one grant can have many valid signatures. */
export function createGrantUses({ area, now }: { area: StorageArea; now: () => number }) {
  const NAME = "agent-uses";
  const schema = v.record(v.string(), v.object({ count: v.number(), expiresAt: v.number() }));
  const enqueue = createQueue();
  const load = async () => {
    const stored = v.safeParse(schema, (await area.get(NAME))[NAME]);
    return stored.success ? stored.output : {};
  };
  return {
    count: (grantId: string) => enqueue(async () => (await load())[grantId]?.count ?? 0),
    add: ({ grant_id, expires_at_unix }: Grant) =>
      enqueue(async () => {
        // An expired grant is refused for that reason, so nobody has to count its uses.
        const all = Object.entries(await load()).filter(([, it]) => it.expiresAt * 1000 > now());
        const uses = new Map(all);
        const count = (uses.get(grant_id)?.count ?? 0) + 1;
        uses.set(grant_id, { count, expiresAt: expires_at_unix });
        await area.set({ [NAME]: Object.fromEntries(uses) });
      }),
  };
}
export type GrantUses = ReturnType<typeof createGrantUses>;

export interface SignedGrant {
  readonly grant_cbor: readonly number[];
  readonly grant_signature: readonly number[];
}

/** Without a target, checks only what does not depend on one. */
export async function checkGrant(
  { grant_cbor, grant_signature }: SignedGrant,
  target: GrantTarget | null,
  options: {
    readonly core: Pick<Core, "verify_agent_grant">;
    readonly peer: Uint8Array;
    readonly now: () => number;
    readonly priorUses: number;
  },
): Promise<Grant> {
  const { core, peer, now, priorUses } = options;
  try {
    const json = core.verify_agent_grant(
      ...([Uint8Array.from(grant_cbor), Uint8Array.from(grant_signature)] as const),
      ...([peer.slice(-SIGNING_KEY_BYTES), BigInt(Math.floor(now() / 1000))] as const),
      '"browser_fill"',
      target?.itemId,
      [...(target?.tags ?? [])],
      ...([target?.origin, priorUses] as const),
    );
    const grant = v.parse(grantSchema, JSON.parse(json));
    // Whoever is signed in can also change things, so a permission to read is not enough.
    if (grant.access_level !== "read_write") throw new Refusal("PolicyDenied");
    return grant;
  } catch (error) {
    const text = String(error);
    if (text.includes("agent grant expired")) throw new Refusal("GrantExpired");
    if (text.includes("domain not allowed")) throw new Refusal("OriginMismatch");
    throw new Refusal("PolicyDenied");
  }
}
