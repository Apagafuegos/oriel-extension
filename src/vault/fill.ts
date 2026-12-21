import type { FieldKind } from "@/src/protocol/kinds.ts";
import type { ContentEvent, Payload } from "@/src/protocol/messages.ts";
import type { ClientPort, Handlers } from "@/src/protocol/router.ts";
import type { ContentSender } from "@/src/protocol/sender.ts";
import {
  type AllowedFrame,
  decideTarget,
  type RefusalCode,
  type TargetRequest,
  type UriMatch,
  type Verdict,
} from "./target.ts";

// The background's side of a fill. Order matters: the document first names the fields it can fill,
// then the target is checked, and only then is anything decrypted.

/** What a fill needs from the unlocked vault. */
export interface FillVault {
  /** `null` when the item is gone. Throws while the vault is locked. */
  describe(itemId: string): Promise<{
    readonly purpose: TargetRequest["purpose"];
    readonly kinds: readonly FieldKind[];
  } | null>;
  /** Compares the addresses of an item with an origin. `null` for items without addresses. */
  match(itemId: string, origin: string): Promise<UriMatch | null>;
  /** Decrypts the named parts of one item. */
  reveal(itemId: string, kinds: readonly FieldKind[]): Promise<ReadonlyMap<FieldKind, string>>;
}

/** A document that a content script speaks for. */
export interface FillDocument {
  readonly sender: ContentSender;
  readonly port: ClientPort;
}
export interface FillRequest {
  readonly document: FillDocument;
  readonly itemId: string;
  readonly mode: "user" | "continuation" | "agent";
  /** The field whose menu was used. */
  readonly fieldRef?: string;
  readonly fromPopup?: boolean;
}

type Result = Payload<"fill/result">;
export type FillOutcome =
  | ({ readonly status: "done" } & Omit<Result, "fillId">)
  | {
      readonly status: "cancelled";
      readonly code: RefusalCode | "TargetChanged" | "NotConfirmed" | "NotFound" | "NoResponse";
    };

export interface FillOptions {
  readonly vault: FillVault;
  readonly registrableDomain: (host: string) => string | null;
  /** Asks the user in an extension window. */
  readonly confirm: (question: Extract<Verdict, { verdict: "confirm" }>) => Promise<boolean>;
  readonly allowedFrames?: readonly AllowedFrame[];
}

/** Longer than any page needs, and short enough that a forgotten fill does not wait forever. */
const RESPONSE_MS = 10_000;

interface Pending {
  readonly document: FillDocument;
  readonly kinds: readonly FieldKind[];
  readonly release: (ready: Payload<"fill/ready">) => Promise<void>;
  readonly finish: (outcome: FillOutcome) => void;
  state: "prepared" | "releasing" | "sent";
}

const cancelled = (code: Extract<FillOutcome, { status: "cancelled" }>["code"]): FillOutcome => ({
  status: "cancelled",
  code,
});

export function createFills({ vault, registrableDomain, confirm, allowedFrames }: FillOptions) {
  const pending = new Map<string, Pending>();
  const watched = new WeakSet<ClientPort>();

  /** The browser closes the port when the document goes away, before the next one starts. */
  function watch(port: ClientPort): void {
    if (watched.has(port)) return;
    watched.add(port);
    port.onDisconnect.addListener(() => {
      gone.add(port);
      for (const it of pending.values()) {
        if (it.document.port === port) it.finish(cancelled("TargetChanged"));
      }
    });
  }
  const gone = new WeakSet<ClientPort>();

  function post(
    { port }: FillDocument,
    event: Extract<ContentEvent, { type: "fill/prepare" | "fill/values" }>,
  ): boolean {
    try {
      port.postMessage(event);
      return true;
    } catch {
      return false;
    }
  }

  async function decide(request: FillRequest, purpose: TargetRequest["purpose"]) {
    const { sender } = request.document;
    const match = sender.origin === null ? null : await vault.match(request.itemId, sender.origin);
    return decideTarget({
      ...{ sender, purpose, match, registrableDomain, fromPopup: request.fromPopup === true },
      ...(allowedFrames === undefined ? {} : { allowedFrames }),
    });
  }

  /** Fills one document. The caller has made sure that the user asked for exactly this. */
  async function fill(request: FillRequest): Promise<FillOutcome> {
    const { document, itemId, mode, fieldRef } = request;
    watch(document.port);
    const item = await vault.describe(itemId);
    if (item === null) return cancelled("NotFound");
    const first = await decide(request, item.purpose);
    if (first.verdict === "refuse") return cancelled(first.code);
    const isConfirmed = first.verdict === "confirm";
    if (isConfirmed && !(await confirm(first))) return cancelled("NotConfirmed");
    if (gone.has(document.port)) return cancelled("TargetChanged");

    const kindsFor = (verdict: Verdict) =>
      verdict.verdict === "allow" && verdict.kinds !== undefined
        ? item.kinds.filter((kind) => verdict.kinds?.includes(kind))
        : item.kinds;
    const itemKinds = kindsFor(first);

    const fillId = crypto.randomUUID();
    return new Promise<FillOutcome>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>;
      const wait = () => {
        clearTimeout(timer);
        timer = setTimeout(() => finish(cancelled("NoResponse")), RESPONSE_MS);
      };
      const end = () => {
        clearTimeout(timer);
        pending.delete(fillId);
      };
      const finish = (outcome: FillOutcome) => {
        end();
        resolve(outcome);
      };

      const release = async ({ fields }: Payload<"fill/ready">) => {
        try {
          // The item or its match rules may have changed since the user chose it.
          const verdict = await decide(request, item.purpose);
          if (verdict.verdict === "refuse") return finish(cancelled(verdict.code));
          if (verdict.verdict === "confirm" && !isConfirmed)
            return finish(cancelled("NotConfirmed"));
          const allowed = kindsFor(verdict);
          const wanted = fields.filter(
            ({ kind, fieldRef: ref }, index) =>
              itemKinds.includes(kind) &&
              allowed.includes(kind) &&
              // Each part of an item goes to one field.
              fields.findIndex((it) => it.kind === kind || it.fieldRef === ref) === index,
          );
          if (wanted.length === 0) {
            return finish({ status: "done", filled: [], skipped: [], failed: [] });
          }
          if (!pending.has(fillId)) return;
          const values = await vault.reveal(
            itemId,
            wanted.map(({ kind }) => kind),
          );
          // The document may have gone while the item was decrypted.
          const current = pending.get(fillId);
          if (current === undefined) return;
          current.state = "sent";
          const payload = {
            fillId,
            values: wanted.flatMap(({ fieldRef: ref, kind }) => {
              const value = values.get(kind);
              return value === undefined ? [] : [{ fieldRef: ref, kind, value }];
            }),
            submit: false,
          };
          if (!post(document, { v: 1, id: fillId, type: "fill/values", payload })) {
            return finish(cancelled("TargetChanged"));
          }
          wait();
        } catch (error) {
          end();
          reject(error);
        }
      };

      pending.set(fillId, { document, kinds: itemKinds, release, finish, state: "prepared" });
      wait();
      const payload = {
        ...{ fillId, itemKinds, mode },
        ...(fieldRef === undefined ? {} : { fieldRef }),
      };
      if (!post(document, { v: 1, id: fillId, type: "fill/prepare", payload })) {
        finish(cancelled("TargetChanged"));
      }
    });
  }

  /** The fill that a document may speak about, or nothing if it is not its own. */
  function own(fillId: string, { sender, port }: FillDocument): Pending | undefined {
    const it = pending.get(fillId);
    const isSame =
      it !== undefined &&
      it.document.port === port &&
      it.document.sender.documentId === sender.documentId &&
      it.document.sender.origin === sender.origin;
    return isSame ? it : undefined;
  }

  const handlers = {
    "fill/ready": async (ready, document) => {
      const it = own(ready.fillId, document);
      if (it?.state !== "prepared") return null;
      it.state = "releasing";
      await it.release(ready);
      return null;
    },
    "fill/result": ({ fillId, filled, skipped, failed }, document) => {
      const it = own(fillId, document);
      // Before values were sent, a document can only report that it has no field for them.
      if (it === undefined || it.state === "releasing") return null;
      const known = (kind: FieldKind) => it.kinds.includes(kind);
      it.finish({
        status: "done",
        filled: it.state === "sent" ? filled.filter(known) : [],
        skipped: skipped.filter(({ kind }) => known(kind)),
        failed: failed.filter(({ kind }) => known(kind)),
      });
      return null;
    },
  } satisfies Handlers;

  return { fill, handlers };
}
