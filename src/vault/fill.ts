import { formatValue } from "@/src/engine/format/index.ts";
import type { Part } from "@/src/protocol/kinds.ts";
import type {
  ConfirmQuestion,
  ContentEvent,
  FillOutcome,
  Payload,
} from "@/src/protocol/messages.ts";
import type { ClientPort, Handlers } from "@/src/protocol/router.ts";
import type { ContentSender } from "@/src/protocol/sender.ts";
import {
  type AllowedFrame,
  decideTarget,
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
    readonly kinds: readonly Part[];
    /** Parts that need the user to confirm who they are, by the setting of the item. */
    readonly guarded?: readonly Part[];
    /** Names that the user has given it. A grant for an agent can cover all items with one. */
    readonly tags?: readonly string[];
  } | null>;
  /** Compares the addresses of an item with an origin. `null` for items without addresses. */
  match(itemId: string, origin: string): Promise<UriMatch | null>;
  /** Decrypts the named parts of one item. */
  reveal(itemId: string, kinds: readonly Part[]): Promise<ReadonlyMap<Part, string>>;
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
  /** Fills nothing else, whatever the item has. */
  readonly kinds?: readonly Part[];
  /** What the user has agreed to for this same choice. Covers only the sites it names. */
  readonly confirmed?: Pick<ConfirmQuestion, "origin" | "topOrigin">;
  /** The user has already refused to confirm who they are for this same choice. */
  readonly isUnverified?: boolean;
  /** Values that belong to no saved item, such as a new password. */
  readonly source?: FillVault;
}

export interface FillOptions {
  readonly vault: FillVault;
  readonly registrableDomain: (host: string) => string | null;
  /** Asks the user in an extension window. */
  readonly confirm: (question: ConfirmQuestion) => Promise<boolean>;
  /**
   * Whether the user has confirmed who they are. May ask them only if `mayAsk`. Without it, guarded
   * parts are never filled.
   */
  readonly verify?: (itemId: string, mayAsk: boolean) => Promise<boolean>;
  readonly allowedFrames?: readonly AllowedFrame[];
}

/** Longer than any page needs, and short enough that a forgotten fill does not wait forever. */
const RESPONSE_MS = 10_000;

interface Pending {
  readonly document: FillDocument;
  readonly kinds: readonly Part[];
  readonly release: (ready: Payload<"fill/ready">) => Promise<void>;
  readonly finish: (outcome: FillOutcome) => void;
  state: "prepared" | "releasing" | "sent";
}

const cancelled = (code: Extract<FillOutcome, { status: "cancelled" }>["code"]): FillOutcome => ({
  status: "cancelled",
  code,
});

export function createFills(options: FillOptions) {
  const { registrableDomain, confirm, verify, allowedFrames } = options;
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
    const vault = request.source ?? options.vault;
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
    const vault = request.source ?? options.vault;
    const item = await vault.describe(itemId);
    if (item === null) return cancelled("NotFound");
    const first = await decide(request, item.purpose);
    if (first.verdict === "refuse") return cancelled(first.code);
    const isConfirmed = first.verdict === "confirm";
    if (isConfirmed) {
      const { reasons, origin, topOrigin } = first;
      const { confirmed } = request;
      const isKnown = confirmed?.origin === origin && confirmed.topOrigin === topOrigin;
      // Nobody asked for this step of a sign-in just now, so nobody is asked about it either.
      if (!isKnown && mode !== "user") return cancelled("NotConfirmed");
      if (!isKnown && !(await confirm({ reasons, origin, topOrigin }))) {
        return cancelled("NotConfirmed");
      }
    }
    if (gone.has(document.port)) return cancelled("TargetChanged");

    const kindsFor = (verdict: Verdict) =>
      item.kinds.filter(
        (kind) =>
          (request.kinds?.includes(kind) ?? true) &&
          (verdict.verdict !== "allow" ||
            verdict.kinds === undefined ||
            (verdict.kinds as readonly Part[]).includes(kind)),
      );
    const itemKinds = kindsFor(first);

    const guarded = itemKinds.filter((kind) => item.guarded?.includes(kind));
    let unverified: readonly Part[] = [];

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
      const finishWith = (outcome: FillOutcome) =>
        finish(
          outcome.status === "cancelled"
            ? outcome
            : { ...outcome, skipped: [...outcome.skipped, ...guarded.flatMap(refused)] },
        );

      const refused = (kind: Part) =>
        unverified.includes(kind) ? [{ kind, reason: "NotVerified" as const }] : [];
      const release = async ({ fields }: Payload<"fill/ready">) => {
        try {
          if (fields.some(({ kind }) => guarded.includes(kind))) {
            // The user takes as long as they need.
            clearTimeout(timer);
            // Nobody is asked about a step that they did not start just now.
            const mayAsk = mode === "user" && request.isUnverified !== true;
            if (!(await verify?.(itemId, mayAsk))) {
              unverified = guarded.filter((kind) => fields.some((it) => it.kind === kind));
            }
            if (!pending.has(fillId)) return;
            wait();
          }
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
              !unverified.includes(kind) &&
              // Each part of an item goes to one field.
              fields.findIndex((it) => it.kind === kind || it.fieldRef === ref) === index,
          );
          if (wanted.length === 0) {
            const skipped = fields.flatMap(({ kind }) => refused(kind));
            return finish({ status: "done", filled: [], skipped, failed: [] });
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
            values: wanted.flatMap((field) => {
              const raw = values.get(field.kind);
              if (raw === undefined) return [];
              const { fieldRef: ref, kind } = field;
              return [{ fieldRef: ref, kind, value: formatValue(raw, field) }];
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

      pending.set(fillId, {
        document,
        kinds: itemKinds,
        release,
        finish: finishWith,
        state: "prepared",
      });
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
      const known = (kind: Part) => it.kinds.includes(kind);
      it.finish({
        status: "done",
        filled: it.state === "sent" ? filled.filter(known) : [],
        skipped: skipped.filter(({ kind }) => known(kind)),
        failed: failed.filter(({ kind }) => known(kind)),
      });
      return null;
    },
  } satisfies Handlers;

  return {
    fill,
    handlers,
    /** Whether an item may be offered to a document at all. */
    async isAllowed(request: FillRequest, purpose: TargetRequest["purpose"]): Promise<boolean> {
      return (await decide(request, purpose)).verdict !== "refuse";
    },
  };
}
