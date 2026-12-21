import { describe, expect, it } from "vitest";
import { place } from "../../src/overlay/position.ts";

const SIZE = { width: 320, height: 208 };
const VIEWPORT = { width: 1000, height: 700 };
const field = (x: number, y: number) => ({ x, y, width: 200, height: 30 });

describe("overlay position", () => {
  it.each([
    ["below the field", field(100, 100), VIEWPORT, { x: 100, y: 134, width: 320, height: 208 }],
    ["above it near the bottom", field(100, 600), VIEWPORT, { x: 100, y: 388, height: 208 }],
    ["inside the right edge", field(950, 100), VIEWPORT, { x: 672, y: 134 }],
    ["inside the left edge", field(-50, 100), VIEWPORT, { x: 8 }],
    ["in whole pixels", field(10.4, 99.7), VIEWPORT, { x: 10, y: 134 }],
    [
      "smaller where both sides are short",
      field(20, 100),
      { width: 300, height: 260 },
      { x: 8, y: 134, width: 284, height: 118 },
    ],
  ])("is %s", (_, at, viewport, expected) => {
    expect(place(at, SIZE, viewport)).toMatchObject(expected);
  });

  it("does not exist where nobody could read the menu", () => {
    expect(place(field(0, 40), SIZE, { width: 1000, height: 110 })).toBeNull();
    expect(place(field(0, 40), SIZE, { width: 150, height: 700 })).toBeNull();
  });
});
