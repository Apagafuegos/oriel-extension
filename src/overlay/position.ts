// Where the menu goes. Pure arithmetic in whole CSS pixels of the viewport.

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const GAP = 4;
const EDGE = 8;
/** Below this height an entry can no longer be read. */
const MIN_HEIGHT = 64;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/**
 * Below the field, or above it when only that side has enough room. Moves sideways and shrinks to
 * stay inside the viewport. Returns `null` when there is no place where the menu could be read.
 */
export function place(
  field: Box,
  size: Pick<Box, "width" | "height">,
  viewport: Pick<Box, "width" | "height">,
): Box | null {
  const below = viewport.height - EDGE - (field.y + field.height + GAP);
  const above = field.y - GAP - EDGE;
  const isBelow = below >= size.height || below >= above;
  const height = Math.floor(Math.min(size.height, isBelow ? below : above));
  const width = Math.floor(Math.min(size.width, viewport.width - 2 * EDGE));
  if (height < Math.min(MIN_HEIGHT, size.height) || width < size.width / 2) return null;
  return {
    x: Math.round(clamp(field.x, EDGE, viewport.width - EDGE - width)),
    y: Math.round(isBelow ? field.y + field.height + GAP : field.y - GAP - height),
    width,
    height,
  };
}

/** The larger of the distances on both axes. */
export const distance = (a: Pick<Box, "x" | "y">, b: Pick<Box, "x" | "y">) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
