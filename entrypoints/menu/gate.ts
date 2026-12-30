// Decides whether a choice in the menu was really made by the user. The page around this frame is
// hostile: it can cover the frame, make it transparent, move it under the pointer or remove it, all
// within milliseconds. It cannot run code in here, and it cannot fake what the browser reports to
// this document. So every proof is collected here.

/** The user needs this long to see what is in front of them. */
export const ARM_MS = 300;
export const LOCK_MS = 500;
/** How long the frame keeps sampling after a key. */
const KEY_MS = 1_000;
/** Between two samples. Irregular, so that a page cannot hide the menu only in between. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 5 + Math.random() * 25));
const LOOK_TIMEOUT = 400;
/** The document may lose a rounding error at its edges. */
const FULLY = 0.98;
/** How far from the edge a pointer may appear before it counts as entering. */
const EDGE = 8;

export type Via = "pointer" | "keyboard";
type TrackedEntry = IntersectionObserverEntry & { readonly isVisible?: boolean };

/** Only these browsers tell a frame whether something covers or hides it. */
export const canProveVisibility = (): boolean => "isVisible" in IntersectionObserverEntry.prototype;

const observe = (target: Element, report: (isShown: boolean) => void): IntersectionObserver => {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries as TrackedEntry[]) {
        report(entry.isVisible === true && entry.intersectionRatio >= FULLY);
      }
    },
    { threshold: [0, 0.5, FULLY, 1], trackVisibility: true, delay: 100 } as object,
  );
  observer.observe(target);
  return observer;
};

/** Asks the browser once. A new observer answers with the next frame, and an old one much later. */
export function look(target: Element): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (isShown: boolean) => {
      clearTimeout(timer);
      observer.disconnect();
      resolve(isShown);
    };
    const timer = setTimeout(() => finish(false), LOOK_TIMEOUT);
    const observer = observe(target, finish);
  });
}

/**
 * Whether the user can see all of an element. Where the browser cannot tell what covers a frame,
 * this only says that it is not outside of what the user sees.
 */
export function isInView(target: Element): Promise<boolean> {
  if (document.hidden) return Promise.resolve(false);
  if (canProveVisibility()) return look(target);
  return new Promise((resolve) => {
    const finish = (isShown: boolean) => {
      clearTimeout(timer);
      observer.disconnect();
      resolve(isShown);
    };
    const timer = setTimeout(() => finish(false), LOOK_TIMEOUT);
    const observer = new IntersectionObserver(
      ([entry]) => finish((entry?.intersectionRatio ?? 0) >= FULLY),
      { threshold: FULLY },
    );
    observer.observe(target);
  });
}

/**
 * Resolves once an element was in view for `ARM_MS` without a break. A single look is not enough: a
 * page could cover the element right after it.
 */
export async function wasInView(target: Element): Promise<void> {
  let goodSince = Number.POSITIVE_INFINITY;
  while (performance.now() - goodSince < ARM_MS) {
    const start = performance.now();
    goodSince = (await isInView(target)) ? Math.min(goodSince, start) : Number.POSITIVE_INFINITY;
    await pause();
  }
}

export interface GateOptions {
  /** Has to be visible as a whole. */
  readonly surface: Element;
  /** The option at an event target, or `null`. */
  readonly optionAt: (target: EventTarget | null) => string | null;
  readonly onActivate: (optionId: string, via: Via) => void;
  /** Without proof of visibility, a choice only selects what the popup will show. */
  readonly onHandoff: (optionId: string) => void;
  /**
   * Handles an option that only changes what the menu shows, and says whether it was one. Such a
   * choice does not end the menu, and what is new has to be seen before the next one.
   */
  readonly onLocal?: (optionId: string) => boolean;
  /** Whether a press may move the focus to its target, for fields that the user types in. */
  readonly takesFocus?: (target: EventTarget | null) => boolean;
}

export interface Gate {
  /** The menu moved, so the user has to find it again. */
  moved(): void;
  /** The page interfered with the menu. */
  tampered(): void;
  /** The user pressed Enter on this option. The caller has checked that the key was real. */
  confirm(optionId: string): void;
  /** The user works in the menu with the keyboard, so a choice may follow soon. */
  attend(): void;
  stop(): void;
}

export function createGate(gateOptions: GateOptions): Gate {
  const { surface, optionAt, onActivate, onHandoff } = gateOptions;
  const { onLocal = () => false, takesFocus = () => false } = gateOptions;
  const canProve = canProveVisibility();
  const listeners = new AbortController();
  let isShown = !canProve;
  /** Choices count from here on. */
  let armedAt = canProve ? Number.POSITIVE_INFINITY : performance.now() + ARM_MS;
  let lockedUntil = 0;
  /** Grows with everything that invalidates what the user has seen so far. */
  let epoch = 0;
  let isDone = false;

  function disarm(): void {
    epoch++;
    armedAt = isShown
      ? Math.max(performance.now() + ARM_MS, lockedUntil)
      : Number.POSITIVE_INFINITY;
  }
  function seen(shown: boolean): void {
    if (shown === isShown) return;
    isShown = shown;
    disarm();
  }

  // While the user is at the menu, it is checked again and again. The browser alone reports a
  // change only every 100 ms, which would let a page show another face in between.
  let isPointerInside = false;
  let attentiveUntil = 0;
  let isSampling = false;
  /** Start of the samples that have all been good so far. */
  let goodSince = Number.POSITIVE_INFINITY;
  async function sample(): Promise<void> {
    isSampling = true;
    goodSince = Number.POSITIVE_INFINITY;
    while (!isDone && (isPointerInside || performance.now() < attentiveUntil)) {
      const start = performance.now();
      const isGood = await look(surface);
      goodSince = isGood ? Math.min(goodSince, start) : Number.POSITIVE_INFINITY;
      seen(isGood);
      await pause();
    }
    isSampling = false;
  }
  function attend(duration = KEY_MS): void {
    attentiveUntil = Math.max(attentiveUntil, performance.now() + duration);
    if (!isSampling && canProve && !isDone) void sample();
  }

  const isArmed = () => isShown && !document.hidden && performance.now() >= armedAt;

  /** `since` is the epoch in which the user began to choose. */
  async function choose(option: string, via: Via, since: number): Promise<void> {
    const isValid = () => !isDone && epoch === since && isArmed();
    if (!isValid()) return;
    if (canProve) {
      // Usually true already, because the user takes longer than this to aim.
      while (isValid() && performance.now() - goodSince < ARM_MS) {
        attend();
        await pause();
      }
      // The last word is newer than the choice itself.
      if (!isValid() || !(await look(surface)) || !isValid()) return;
    }
    if (onLocal(option)) {
      disarm();
      return;
    }
    isDone = true;
    if (canProve) onActivate(option, via);
    else onHandoff(option);
  }

  let pressed: { option: string; pointerId: number; epoch: number } | null = null;
  /** Whether the pointer came in by its own movement. */
  let hasEntered = false;

  /** A pointer that is suddenly deep inside did not move there. The page moved the menu. */
  function onPointerMove(event: PointerEvent): void {
    if (!event.isTrusted || event.pointerType !== "mouse" || hasEntered) return;
    hasEntered = true;
    const { clientX: x, clientY: y, movementX, movementY } = event;
    const depth = Math.min(x, y, innerWidth - x, innerHeight - y);
    if (depth > Math.max(Math.abs(movementX), Math.abs(movementY)) + EDGE) disarm();
  }
  function onPointerDown(event: PointerEvent): void {
    pressed = null;
    if (!event.isTrusted || !event.isPrimary || event.button !== 0) return;
    if (event.pointerType === "mouse" && !hasEntered) {
      hasEntered = true;
      disarm();
    }
    attend();
    const option = optionAt(event.target);
    if (option !== null && isArmed()) pressed = { option, pointerId: event.pointerId, epoch };
  }
  function onPointerUp(event: PointerEvent): void {
    const press = pressed;
    pressed = null;
    if (!event.isTrusted || press === null || press.pointerId !== event.pointerId) return;
    if (optionAt(event.target) === press.option) void choose(press.option, "pointer", press.epoch);
  }

  const options = { capture: true, signal: listeners.signal };
  const root = document.documentElement;
  root.addEventListener(
    "pointerenter",
    () => {
      isPointerInside = true;
      attend();
    },
    options,
  );
  root.addEventListener(
    "pointerleave",
    (event) => {
      if (event.target !== root) return;
      isPointerInside = false;
      hasEntered = false;
      pressed = null;
    },
    options,
  );
  addEventListener("pointermove", onPointerMove, options);
  addEventListener("pointerdown", onPointerDown, options);
  addEventListener("pointerup", onPointerUp, options);
  addEventListener(
    "pointercancel",
    () => {
      pressed = null;
    },
    options,
  );
  // A press must neither take the focus away from the field nor start a drag.
  addEventListener(
    "mousedown",
    (event) => {
      if (!takesFocus(event.target)) event.preventDefault();
    },
    options,
  );

  const observer = canProve ? observe(surface, seen) : null;
  // The first moments count most, so they are sampled in any case.
  attend();

  return {
    moved: disarm,
    tampered() {
      lockedUntil = performance.now() + LOCK_MS;
      disarm();
    },
    confirm: (option) => void choose(option, "keyboard", epoch),
    attend: () => attend(),
    stop() {
      isDone = true;
      observer?.disconnect();
      listeners.abort();
    },
  };
}
