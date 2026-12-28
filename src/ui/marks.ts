import type { Mark } from "./controls.tsx";

/** How many of several things have something. */
export type Share = "none" | "some" | "all";

export const shareOf = <T>(all: readonly T[], has: (it: T) => boolean): Share => {
  const count = all.filter(has).length;
  return count === 0 ? "none" : count === all.length ? "all" : "some";
};
/** `wanted` is what the user has chosen, or `undefined`. */
export const markOf = (share: Share, wanted?: boolean): Mark =>
  wanted === undefined ? share : wanted ? "added" : "removed";
/** What a click makes of it. The last one takes the choice back. */
export function nextWanted(share: Share, wanted?: boolean): boolean | undefined {
  if (share === "all") return wanted === undefined ? false : undefined;
  if (wanted === undefined) return true;
  return share === "some" && wanted ? false : undefined;
}
