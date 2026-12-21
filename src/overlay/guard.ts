import { composedParent } from "@/src/engine/dom.ts";
import type { Host } from "./host.ts";
import type { Box } from "./position.ts";

// Notices when the page changes how the menu looks. The frame blocks itself for a moment after each
// such change, and a page that does it repeatedly loses the menu.

/** What can hide or distort an element. Compared before and after, so other changes cost nothing. */
const RELEVANT = [
  ...(["opacity", "visibility", "display", "transform", "translate", "scale", "rotate"] as const),
  ...(["filter", "clipPath", "maskImage", "mixBlendMode", "zoom", "contentVisibility"] as const),
] as const;
const MAX_CHANGES = 3;
const PERIOD_MS = 10_000;

const appearance = (element: Element) => {
  const style = getComputedStyle(element);
  return RELEVANT.map((name) => style[name]).join("|");
};

export interface GuardOptions {
  readonly host: Host;
  /** The page changed something. The menu is as it was, but may have been unreadable. */
  readonly onTampered: () => void;
  /** Once too often. */
  readonly onHostile: () => void;
  readonly onRemoved: () => void;
}
export interface Guard {
  /** Looks for changes that cause no mutation. Called once per frame, with the measured box. */
  check(expected: Box, actual: DOMRect): void;
  /** Runs a change of our own, which must not count. */
  exempt(change: () => void): void;
  stop(): void;
}

export function startGuard({ host, onTampered, onHostile, onRemoved }: GuardOptions): Guard {
  const ancestors: Element[] = document.body === null ? [] : [document.body];
  for (let it = composedParent(host.element); it !== null; it = composedParent(it)) {
    ancestors.push(it);
  }
  const looks = new Map(ancestors.map((element) => [element, appearance(element)]));
  let changes: number[] = [];

  function report(): void {
    const now = performance.now();
    changes = [...changes.filter((time) => now - time < PERIOD_MS), now];
    if (changes.length >= MAX_CHANGES) onHostile();
    else onTampered();
  }
  function inspect(): void {
    if (!host.element.isConnected) {
      onRemoved();
      return;
    }
    let isChanged = host.restore();
    for (const [element, before] of looks) {
      const after = appearance(element);
      if (after === before) continue;
      looks.set(element, after);
      isChanged = true;
    }
    // What we just restored is not another change by the page.
    observer.takeRecords();
    if (isChanged) report();
  }

  const observer = new MutationObserver(inspect);
  observer.observe(host.element, { attributes: true });
  for (const element of ancestors) {
    // Only the parent can lose the host. A busy `body` would call us all the time.
    const childList = element === host.element.parentNode;
    observer.observe(element, { attributes: true, childList });
  }

  return {
    check(expected, actual) {
      inspect();
      // Zoom and similar effects on the page around it change the size but not the element.
      const isDistorted =
        Math.abs(expected.width - actual.width) > 1 ||
        Math.abs(expected.height - actual.height) > 1 ||
        Math.abs(expected.x - actual.x) > 1 ||
        Math.abs(expected.y - actual.y) > 1;
      if (isDistorted) report();
    },
    exempt(change) {
      if (observer.takeRecords().length > 0) inspect();
      change();
      observer.takeRecords();
    },
    stop: () => observer.disconnect(),
  };
}
