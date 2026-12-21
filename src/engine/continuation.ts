import type { FieldKind } from "@/src/protocol/kinds.ts";
import { fieldsWithin, isField } from "./dom.ts";

// Watches a document for the next step of a sign-in, after the background asked for it. Reports
// what the user can see, at once and whenever that changes. What happens then is up to the
// background: it fills the step, or decides whether a password was accepted.

const PASS_MS = 100;
/** Also looks this long after the last change, because steps slide or fade in. */
const SLOWEST_PASS_MS = 800;
/** Without any news, nobody waits for a step anymore. */
const QUIET_MS = 30_000;
const WATCHED = ["type", "hidden", "disabled", "readonly", "style", "class"];

export const mayHoldField = (node: Node): boolean =>
  node instanceof Element &&
  (isField(node) ||
    // A custom element may put fields into its shadow root.
    node.localName.includes("-") ||
    (node.firstElementChild !== null && fieldsWithin(node).length > 0));

export interface StepWatch {
  /** Starts from the beginning when it is already running. */
  start(): void;
  stop(): void;
}

export function createStepWatch(
  readKinds: () => readonly FieldKind[],
  report: (kinds: readonly FieldKind[]) => void,
): StepWatch {
  let known: string | undefined;
  let delay = PASS_MS;
  let passTimer: ReturnType<typeof setTimeout> | undefined;
  let quietTimer: ReturnType<typeof setTimeout> | undefined;

  function look(): void {
    passTimer = undefined;
    // A step inside a component changes only its shadow root.
    for (const field of fieldsWithin(document.documentElement)) observe(field.getRootNode());
    const kinds = readKinds();
    if (kinds.join() !== known) {
      known = kinds.join();
      delay = PASS_MS;
      clearTimeout(quietTimer);
      quietTimer = setTimeout(stop, QUIET_MS);
      report(kinds);
    }
    if (delay < SLOWEST_PASS_MS) {
      delay *= 2;
      passTimer = setTimeout(look, delay);
    }
  }
  const observer = new MutationObserver((records) => {
    if (delay > PASS_MS && records.some(({ addedNodes }) => [...addedNodes].some(mayHoldField))) {
      delay = PASS_MS;
      clearTimeout(passTimer);
      passTimer = undefined;
    }
    passTimer ??= setTimeout(look, delay);
  });
  const observe = (root: Node) =>
    observer.observe(root, { childList: true, subtree: true, attributeFilter: WATCHED });
  function stop(): void {
    observer.disconnect();
    clearTimeout(passTimer);
    clearTimeout(quietTimer);
    passTimer = undefined;
  }
  return {
    start() {
      stop();
      known = undefined;
      delay = PASS_MS;
      observe(document);
      look();
    },
    stop,
  };
}
