import type { Part } from "@/src/protocol/kinds.ts";
import type { FillOutcome } from "@/src/protocol/messages.ts";
import type { Documents } from "./documents.ts";
import type { FillRequest } from "./fill.ts";

// Payment providers put the number, the expiry date and the code of a card into frames of their
// own. The user chooses a card in one of them. The other frames of the same provider in the same
// tab get the rest, each only what it has a visible field for.

/** How long to wait for one more frame of the provider to connect. */
const CONNECT_MS = 500;
const POLL_MS = 20;

const EXPIRY_PARTS: readonly Part[] = ["cardExpMonth", "cardExpYear"];

/** Parts that are still missing. The combined date and its two halves stand for each other. */
export function remainingParts(kinds: readonly Part[], filled: readonly Part[]): Part[] {
  const isDone = (kind: Part) =>
    filled.includes(kind) ||
    (EXPIRY_PARTS.includes(kind) && filled.includes("cardExpCombined")) ||
    (kind === "cardExpCombined" && filled.some((it) => EXPIRY_PARTS.includes(it)));
  return kinds.filter((kind) => !isDone(kind));
}

export async function fillOtherFrames(
  request: FillRequest,
  first: FillOutcome,
  kinds: readonly Part[],
  context: {
    readonly fill: (request: FillRequest) => Promise<FillOutcome>;
    readonly documents: Pick<Documents, "inTab" | "wake">;
  },
): Promise<FillOutcome> {
  const { document, itemId, mode, fromPopup = false } = request;
  const { tabId, frameId, origin, topOrigin } = document.sender;
  if (first.status !== "done" || frameId === 0 || origin === null || topOrigin === null) {
    return first;
  }
  const { fill, documents } = context;
  const seen = new Set([document.port]);
  const nextFrame = () =>
    documents
      .inTab(tabId)
      .find(
        ({ port, sender }) =>
          !seen.has(port) &&
          sender.frameId !== 0 &&
          sender.originReported &&
          sender.origin === origin &&
          sender.topOrigin === topOrigin,
      );
  // Frames that the user has not been in yet are not connected, and each connects on its own.
  await documents.wake(tabId);

  let { filled, skipped, failed } = first;
  // One after the other, so that no part goes to two frames.
  let end = Date.now() + CONNECT_MS;
  while (Date.now() < end && remainingParts(kinds, filled).length > 0) {
    const other = nextFrame();
    if (other === undefined) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      continue;
    }
    seen.add(other.port);
    const outcome = await fill({
      ...{ document: other, itemId, mode, fromPopup, kinds: remainingParts(kinds, filled) },
      // The user has agreed to this pair of sites for this choice.
      confirmed: { origin, topOrigin },
      // One no is enough.
      isUnverified: skipped.some(({ reason }) => reason === "NotVerified"),
    });
    end = Date.now() + CONNECT_MS;
    if (outcome.status !== "done") continue;
    filled = [...filled, ...outcome.filled];
    skipped = [...skipped, ...outcome.skipped];
    failed = [...failed, ...outcome.failed];
  }
  const missing = remainingParts(kinds, filled);
  const isMissing = ({ kind }: { readonly kind: Part }) => missing.includes(kind);
  return {
    // In the order of the item, because frames connect in any order.
    ...{ status: "done", filled: kinds.filter((kind) => filled.includes(kind)) },
    skipped: skipped.filter(isMissing),
    failed: failed.filter(isMissing),
  };
}
