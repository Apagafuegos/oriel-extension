import { composedContains, deepestFocus, type FieldElement } from "@/src/engine/dom.ts";
import type { FieldKind } from "@/src/protocol/kinds.ts";
import type { ContentEvent, Payload } from "@/src/protocol/messages.ts";
import { type Guard, startGuard } from "./guard.ts";
import { createHost, type Host, parentFor } from "./host.ts";
import { type Box, distance, place } from "./position.ts";
import { connectFrame, type Line } from "./token.ts";

// Shows the menu next to a field, follows the field, and passes keys on. Knows nothing about what
// the menu offers. One frame serves one opening, so nothing of an earlier menu can come back.

/** Movement that the user would notice. Smaller shifts happen while pages load. */
const MOVED = 8;
/** Fields whose text narrows the list. Anything typed into another field stays there. */
const FILTERED: readonly FieldKind[] = ["username", "email"];
const MAX_FILTER = 256;
/** Leaves the time right after a menu to the fill. */
const PREPARE_MS = 300;

type Outgoing = "menu/key" | "menu/filter" | "menu/closed";
export type OpenRequest = Extract<ContentEvent, { type: "menu/open" }>["payload"];
type CloseReason = Payload<"menu/closed">["reason"];

export interface MenuOptions {
  readonly frameUrl: string;
  /** Any address on the origin of the extension. */
  readonly origin: string;
  readonly send: <T extends Outgoing>(type: T, payload: Payload<T>) => void;
  /** Keeps the form in use while the menu is open. */
  readonly hold: () => () => void;
  /** The user asked for the menu of a field that is in use already. */
  readonly onWanted: () => void;
  /** Whether the user can see the field. */
  readonly isVisible: (field: FieldElement) => Promise<boolean>;
}

interface Open {
  readonly host: Host;
  readonly line: Line;
  readonly guard: Guard;
  readonly token: string;
  readonly field: FieldElement;
  readonly listeners: AbortController;
  readonly observer: IntersectionObserver;
  readonly release: () => void;
  readonly size: OpenRequest["size"];
  readonly accessible: boolean;
  box: Box;
  /** Where the menu and the field were when the frame last started to count. */
  settled: { readonly box: Box; readonly field: DOMRect };
  /** Whether Enter belongs to the menu. */
  active: boolean;
  frameRequest: number;
}

const viewport = () => ({
  width: visualViewport?.width ?? innerWidth,
  height: visualViewport?.height ?? innerHeight,
});

export function createMenu({ frameUrl, origin, send, hold, onWanted, isVisible }: MenuOptions) {
  let spare: Host | null = null;
  let opened: Open | null = null;
  let current: { field: FieldElement; kind: FieldKind; listeners: AbortController } | null = null;
  let turns = 0;

  /** Loads an empty menu ahead of time, because a new frame takes longer than a user should wait. */
  function prepare(parent: Element = document.documentElement): Host {
    // An element that moves loads its frame again, so a menu for another place is a new one.
    if (spare?.element.parentNode !== parent) {
      spare?.element.remove();
      const host = createHost(frameUrl, parent, () => {
        // The page moved the element, and what is in the frame now is a different document.
        if (opened?.host === host) close("removed");
        else host.remove();
      });
      spare = host;
    }
    return spare;
  }

  function close(reason?: CloseReason): void {
    turns++;
    const it = opened;
    if (it === null) return;
    opened = null;
    if (reason !== undefined) send("menu/closed", { token: it.token, reason });
    cancelAnimationFrame(it.frameRequest);
    it.guard.stop();
    it.listeners.abort();
    it.observer.disconnect();
    it.line.close();
    it.host.remove();
    it.release();
    // The user is still in the form and may want the menu again.
    if (current !== null) setTimeout(() => prepare(), PREPARE_MS);
  }

  async function open(request: OpenRequest, field: FieldElement): Promise<void> {
    close();
    const turn = turns;
    const { token, size, accessible } = request;
    const refuse = (reason: CloseReason) => send("menu/closed", { token, reason });
    // Focus that a script caused is no wish of the user. Neither is focus from before they arrived.
    if (navigator.userActivation?.isActive !== true) {
      refuse("dismissed");
      return;
    }
    const host = prepare(parentFor(field));
    const [isShown] = await Promise.all([isVisible(field), host.ready]);
    if (turn !== turns || !host.element.isConnected) {
      refuse("removed");
      return;
    }
    const rect = field.getBoundingClientRect();
    const box = place(rect, size, viewport());
    if (!isShown || box === null) {
      refuse("out-of-view");
      return;
    }
    if (deepestFocus(document.activeElement) !== field) {
      refuse("blurred");
      return;
    }

    spare = null;
    host.show(box);
    const line = connectFrame(host.frame, origin, token, (message) => {
      if (opened !== it) return;
      if ("active" in message) it.active = message.active;
      else field.focus({ preventScroll: true });
    });
    const guard = startGuard({
      host,
      onTampered: () => line.tell("tampered"),
      onHostile: () => close("tampered"),
      onRemoved: () => close("removed"),
    });
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry !== undefined && entry.intersectionRatio < 0.5) close("out-of-view");
      },
      { threshold: 0.5 },
    );
    const listeners = new AbortController();
    const { signal } = listeners;
    const it: Open = {
      ...{ host, line, guard, token, field, listeners, observer, size, accessible, box },
      ...{ release: hold(), settled: { box, field: rect }, active: false, frameRequest: 0 },
    };
    opened = it;
    observer.observe(field);
    addEventListener("keydown", (event) => onKeyDown(it, event), { capture: true, signal });
    addEventListener("input", (event) => onInput(it, event), { capture: true, signal });
    addEventListener("pointerdown", (event) => onPointerDown(it, event), { capture: true, signal });
    it.frameRequest = requestAnimationFrame(() => follow(it));
  }

  /** Runs once per frame while the menu is open. Measures everything first and then moves. */
  function follow(it: Open): void {
    if (opened !== it) return;
    const focused = deepestFocus(document.activeElement);
    const hasFocus = focused === it.field || focused === it.host.frame;
    if (!it.field.isConnected || !hasFocus) {
      close("blurred");
      return;
    }
    const rect = it.field.getBoundingClientRect();
    const box = place(rect, it.size, viewport());
    if (box === null) {
      close("out-of-view");
      return;
    }
    it.guard.check(it.box, it.host.element.getBoundingClientRect());
    if (opened !== it) return;
    if (distance(box, it.box) > 0 || box.width !== it.box.width || box.height !== it.box.height) {
      it.guard.exempt(() => it.host.show(box));
      it.box = box;
    }
    // Relative to the field, and also on the screen: a page can move the field itself.
    const { settled } = it;
    const gap = (menu: Box, field: DOMRect) => ({ x: menu.x - field.x, y: menu.y - field.y });
    const isMoved =
      distance(box, settled.box) > MOVED ||
      distance(gap(box, rect), gap(settled.box, settled.field)) > MOVED ||
      Math.abs(box.height - settled.box.height) > MOVED;
    if (isMoved) {
      it.settled = { box, field: rect };
      it.line.tell("moved");
    }
    it.frameRequest = requestAnimationFrame(() => follow(it));
  }

  /** The focus stays in the field, so the keys of the menu arrive here first. */
  function onKeyDown(it: Open, event: KeyboardEvent): void {
    if (!event.isTrusted || event.composedPath()[0] !== it.field || event.isComposing) return;
    const { key } = event;
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (key === "Tab") {
      close("dismissed");
      return;
    }
    const isArrow = key === "ArrowDown" || key === "ArrowUp";
    if (!isArrow && key !== "Escape" && !(key === "Enter" && it.active)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (key === "Escape") {
      close("dismissed");
      return;
    }
    if (isArrow && it.active && it.accessible) {
      it.host.frame.focus();
      return;
    }
    // Holding Enter down is no new decision.
    if (key === "Enter" && event.repeat) return;
    // An Enter right after the arrow must not reach the page. The frame corrects this if it is empty.
    if (isArrow) it.active = true;
    send("menu/key", { token: it.token, key });
  }

  function onInput(it: Open, event: Event): void {
    if (!event.isTrusted || event.composedPath()[0] !== it.field) return;
    it.active = false;
    if (current === null || !FILTERED.includes(current.kind)) return;
    const { value = "" } = it.field as Partial<HTMLInputElement>;
    send("menu/filter", { token: it.token, text: value.slice(0, MAX_FILTER) });
  }

  /** A press anywhere else on the page. The frame has its own events. */
  function onPointerDown(it: Open, event: Event): void {
    const [target] = event.composedPath();
    if (!event.isTrusted || !(target instanceof Node)) return;
    if (!composedContains(it.field, target) && target !== it.host.element) close("dismissed");
  }

  function leave(): void {
    current?.listeners.abort();
    current = null;
  }

  return {
    prepare: () => void prepare(),
    open,
    close,
    isOpenFor: (field: FieldElement) => opened?.field === field,
    /** The user is in a field for which a menu may open. */
    entered(field: FieldElement, kind: FieldKind): void {
      if (current?.field === field) return;
      leave();
      const listeners = new AbortController();
      current = { field, kind, listeners };
      const { signal } = listeners;
      // The field had the focus already when the user clicked it, or they closed the menu before.
      // Otherwise the focus follows, and a second menu would replace the first one.
      const want = (event: Event) => {
        if (!event.isTrusted || opened !== null) return;
        if (deepestFocus(document.activeElement) === field) onWanted();
      };
      field.addEventListener("pointerdown", want, { signal });
      const onKey = (event: KeyboardEvent) => event.key === "ArrowDown" && want(event);
      field.addEventListener("keydown", onKey, { signal });
    },
    /** Removes everything that this menu has put into the page. */
    discard(): void {
      leave();
      close("removed");
      spare?.element.remove();
      spare = null;
    },
    /** The user is done with the form. */
    left(): void {
      leave();
      close("blurred");
    },
  };
}
