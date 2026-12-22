import * as v from "valibot";
import type { AccountStore } from "@/src/vault/account.ts";
import { NetError } from "@/src/vault/net.ts";
import { createQueue, type StorageArea } from "@/src/vault/storage.ts";

// What agents have asked for and what came of it, for the audit trail of the account. Never holds a
// value. What the server does not have yet stays on this device.

const NAME = "agent-audit";
const PATH = "/api/v1/agents/audit";
const MAX_ENTRIES = 500;

const text = v.exactOptional(v.string());
const entrySchema = v.object({
  ...{ principal_id: text, pk_ref: text, target_host: text },
  operation: v.literal("browser_fill"),
  decision: v.picklist(["allow", "deny"]),
  timestamp_ms: v.number(),
});
export type AuditEntry = v.InferOutput<typeof entrySchema>;

export function createAudit(options: {
  /** `storage.local` */
  readonly area: StorageArea;
  readonly request: AccountStore["request"];
}) {
  const { area, request } = options;
  const enqueue = createQueue();
  const load = async (): Promise<AuditEntry[]> => {
    const stored = v.safeParse(v.array(entrySchema), (await area.get(NAME))[NAME]);
    return stored.success ? stored.output : [];
  };

  /** Sends what waits, the oldest first. Without the server, or while locked, it goes on waiting. */
  async function flush(): Promise<void> {
    while (true) {
      const [entry] = await enqueue(load);
      if (entry === undefined) return;
      try {
        await request({ method: "POST", path: PATH, body: entry, reply: v.unknown() });
      } catch (error) {
        // An entry that the server does not understand must not hold up the others.
        if (!(error instanceof NetError) || error.status !== 400) return;
      }
      await enqueue(async () => area.set({ [NAME]: (await load()).slice(1) }));
    }
  }
  let flushing: Promise<void> | null = null;

  return {
    add: (entry: AuditEntry): Promise<void> =>
      enqueue(async () => area.set({ [NAME]: [...(await load()), entry].slice(-MAX_ENTRIES) })),
    flush: (): Promise<void> => {
      flushing ??= flush().finally(() => {
        flushing = null;
      });
      return flushing;
    },
  };
}
export type Audit = ReturnType<typeof createAudit>;
