import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Part } from "../../src/protocol/kinds.ts";
import type { FillOutcome } from "../../src/protocol/messages.ts";
import type { ContentSender } from "../../src/protocol/sender.ts";
import { fillOtherFrames, remainingParts } from "../../src/vault/card-frames.ts";
import type { FillDocument, FillRequest } from "../../src/vault/fill.ts";

const PAY = "https://pay.example";
const SHOP = "https://shop.example";
const CARD = ["cardNumber", "cardExpMonth", "cardExpYear", "cardExpCombined", "cardCvv"] as const;
const done = (...filled: Part[]): FillOutcome => ({
  ...{ status: "done", filled, skipped: [], failed: [] },
});
const frame = (frameId: number, part: Partial<ContentSender> = {}): FillDocument => ({
  sender: {
    ...{ class: "content", tabId: 1, frameId, documentId: undefined, origin: PAY },
    ...{ originReported: true, topOrigin: SHOP, ...part },
  },
  port: { frameId } as never,
});

it("treats a combined date and its halves as the same", () => {
  expect(remainingParts(CARD, ["cardNumber", "cardExpCombined"])).toEqual(["cardCvv"]);
  expect(remainingParts(CARD, ["cardExpMonth"])).toEqual(["cardNumber", "cardExpYear", "cardCvv"]);
});

describe("fillOtherFrames", () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }));
  afterEach(() => void vi.useRealTimers());

  /** Frames connect after some milliseconds, and each takes one part. */
  async function run(frames: readonly [number, FillDocument, Part][], first = done("cardNumber")) {
    const origin = frame(1);
    const asked: FillRequest[] = [];
    let end = 0;
    const result = fillOtherFrames({ document: origin, itemId: "a", mode: "user" }, first, CARD, {
      async fill(request) {
        asked.push(request);
        const part = frames.find(([, it]) => it === request.document)?.[2];
        return part !== undefined && request.kinds?.includes(part) ? done(part) : done();
      },
      documents: {
        wake: async () => true,
        inTab: () => [origin, ...frames.filter(([at]) => at <= Date.now()).map(([, it]) => it)],
      },
    }).then((it) => {
      end = Date.now();
      return it;
    });
    await vi.advanceTimersByTimeAsync(5_000);
    return { outcome: await result, asked, end };
  }

  it("does not ask again after the user refused to confirm who they are", async () => {
    const refused = { kind: "cardNumber", reason: "NotVerified" } as const;
    const first = { ...done(), skipped: [refused] } as FillOutcome;
    const cvv: [number, FillDocument, Part] = [0, frame(2), "cardCvv"];
    expect((await run([cvv], first)).asked[0]?.isUnverified).toBe(true);
    expect((await run([cvv])).asked[0]?.isUnverified).toBe(false);
  });

  it("waits for frames that connect one after the other, and asks each once", async () => {
    const { outcome, asked, end } = await run([
      [450, frame(3), "cardCvv"],
      [100, frame(2), "cardExpCombined"],
    ]);
    // In the order of the item, not of the frames.
    expect(outcome).toEqual(done("cardNumber", "cardExpCombined", "cardCvv"));
    expect(asked.map(({ kinds }) => kinds)).toEqual([
      ["cardExpMonth", "cardExpYear", "cardExpCombined", "cardCvv"],
      ["cardCvv"],
    ]);
    // Nothing is missing, so nobody waits.
    expect(end).toBeLessThan(500);
  });

  it("gives up soon when no more frames come", async () => {
    const { outcome, end } = await run([[5_000, frame(2), "cardCvv"]]);
    expect(outcome).toEqual(done("cardNumber"));
    expect(end).toBeLessThanOrEqual(520);
  });

  it.each([
    ["another origin", frame(2, { origin: "https://evil.example" })],
    ["an opaque origin", frame(2, { origin: null })],
    ["an origin that was only read from the address", frame(2, { originReported: false })],
    ["another page around it", frame(2, { topOrigin: "https://other.example" })],
    ["the page itself", frame(0)],
  ])("asks no document of %s", async (_, other) => {
    const { asked } = await run([[0, other, "cardCvv"]]);
    expect(asked).toEqual([]);
  });

  it("does nothing after a fill that did not happen", async () => {
    const refused: FillOutcome = { status: "cancelled", code: "NotConfirmed" };
    const { outcome, asked } = await run([[0, frame(2), "cardCvv"]], refused);
    expect(outcome).toBe(refused);
    expect(asked).toEqual([]);
  });
});
