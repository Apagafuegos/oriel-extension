import type { Classifier } from "./classify.ts";
import { mayHoldField } from "./continuation.ts";
import {
  composedClosest,
  composedContains,
  composedParent,
  deepestFocus,
  type FieldElement,
  fieldsWithin,
  isField,
  isShadowRoot,
} from "./dom.ts";
import { type Form, type FormField, readForm } from "./form.ts";
import { BUTTONS } from "./group.ts";
import { siteRules } from "./overrides.ts";

// Decides when to look at the page at all. Three passive listeners wait for the user. Observers and
// timers exist only while a recognized form is in use, and all of them end in `release`.

/** The user turned away, and nothing is expected to follow. */
const IDLE_MS = 30_000;
/** How long to look for a form that the page took away, which routers do between two steps. */
const LOST_MS = 5_000;
const PASS_MS = 100;
/** Passes slow down to this while a page keeps changing styles without any effect. */
const SLOWEST_PASS_MS = 800;
/** How many fields to try when looking for the next step of a lost form. */
const MAX_CANDIDATES = 20;

const WATCHED_ATTRIBUTES = [
  ...["type", "name", "id", "autocomplete", "hidden", "disabled", "readonly", "style", "class"],
];
const LIKELY_LOGIN =
  "input[type=password],input[autocomplete~=username],input[autocomplete~=one-time-code]";

export interface LifecycleOptions {
  /** Called when it is first needed, because decoding the lexicon takes a few milliseconds. */
  readonly classifier: () => Classifier;
  /** The user is in a field that has a kind. Called again for every such field. */
  readonly onFocused: (field: FormField, form: Form) => void;
  /** Fields of the form in use appeared, disappeared or changed. */
  readonly onChanged?: (form: Form) => void;
  /** The user is in any field, also one without a kind. Called first. */
  readonly onEntered?: () => void;
  /** The user sends the form. Often called more than once, for the button and for the form. */
  readonly onSubmitted?: (form: Form) => void;
  /** The form is no longer in use. Nothing observes the page anymore. */
  readonly onReleased?: () => void;
  /** The page has something like a login field at startup. */
  readonly onLikelyLogin?: () => void;
}

export interface Lifecycle {
  /** The form in use. */
  readonly form: Form | null;
  /** Keeps the form in use without focus, for example while its menu is open. */
  hold(): () => void;
  /** Ignores focus until the returned function runs. Filling moves the focus itself. */
  ignoreFocus(): () => void;
  /** Reads the field in use again, because the rules for this page have changed. */
  refresh(): void;
  stop(): void;
}

interface Active {
  form: Form;
  focused: FieldElement | null;
  readonly listeners: AbortController;
  readonly observer: MutationObserver;
  /** Fields and everything between them and the container. */
  watched: ReadonlySet<Node>;
  /** The container and its ancestors, from the inside to the outside. */
  chain: readonly Element[];
  /** The user sent the form, so a further step may follow without focus. */
  pending: boolean;
  isLost: boolean;
  href: string;
  lastActivity: number;
  lastPass: number;
  passInterval: number;
  passTimer: ReturnType<typeof setTimeout> | undefined;
  blurTimer: ReturnType<typeof setTimeout> | undefined;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
  lostTimer: ReturnType<typeof setTimeout> | undefined;
}

/** `node` and its ancestors up to `end`, through shadow roots. */
function pathTo(node: Element, end: Element | null): Element[] {
  const path: Element[] = [];
  for (let it: Element | null = node; it !== null; it = composedParent(it)) {
    path.push(it);
    if (it === end) break;
  }
  return path;
}

const isSame = (a: Form, b: Form) =>
  a.container === b.container &&
  a.intent === b.intent &&
  a.entries.length === b.entries.length &&
  a.entries.every(
    ({ element, kind }, index) =>
      element === b.entries[index]?.element && kind === b.entries[index]?.kind,
  );

export function startLifecycle(options: LifecycleOptions): Lifecycle {
  const { onFocused, onChanged, onReleased, onLikelyLogin, onEntered, onSubmitted } = options;
  const always = new AbortController();
  let active: Active | null = null;
  let holds = 0;
  let ignoring = 0;

  const read = (field: FieldElement) => readForm(field, options.classifier());
  const entryOf = (form: Form, field: Element | null) =>
    form.entries.find(({ element, kind }) => element === field && kind !== null);
  /** The part of an active form where events count as using it. */
  const isInside = ({ form }: Active, target: EventTarget | null) =>
    target instanceof Element &&
    (composedContains(form.container, target) || form.fields.includes(target as FieldElement));

  function release(): void {
    if (active === null) return;
    const { listeners, observer, passTimer, blurTimer, idleTimer, lostTimer } = active;
    active = null;
    listeners.abort();
    observer.disconnect();
    for (const timer of [passTimer, blurTimer, idleTimer, lostTimer]) clearTimeout(timer);
    onReleased?.();
  }

  function touch(it: Active): void {
    it.lastActivity = performance.now();
  }
  function armIdle(it: Active, delay: number): void {
    it.idleTimer = setTimeout(() => {
      const rest = it.lastActivity + IDLE_MS - performance.now();
      if (holds > 0) armIdle(it, IDLE_MS);
      else if (rest > 0) armIdle(it, rest);
      else release();
    }, delay);
  }

  /** Points the observer at the current form. Earlier records are obsolete after a new reading. */
  function watch(it: Active): void {
    const { observer, form } = it;
    observer.disconnect();
    it.watched = new Set(form.fields.flatMap((field) => pathTo(field, form.container)));
    it.chain = pathTo(form.container, null);
    const roots = new Set(
      [...it.watched].map((node) => node.getRootNode()).filter((root) => isShadowRoot(root)),
    );
    for (const root of [form.container, ...roots]) {
      observer.observe(root, {
        childList: true,
        subtree: true,
        attributeFilter: WATCHED_ATTRIBUTES,
      });
    }
    // Only their children, to notice when the container or something around it is removed.
    for (const ancestor of it.chain.slice(1)) observer.observe(ancestor, { childList: true });
    // A shadow root hides focus changes inside it from the window.
    for (const root of roots) listenForFocus(it, root);
  }
  const listening = new WeakMap<Active, Set<Node>>();
  function listenForFocus(it: Active, target: Window | ShadowRoot): void {
    const known = listening.get(it) ?? new Set();
    listening.set(it, known);
    if (target instanceof ShadowRoot) {
      if (known.has(target)) return;
      known.add(target);
    }
    target.addEventListener("focusout", onFocusOut, {
      capture: true,
      signal: it.listeners.signal,
    });
  }

  function schedulePass(it: Active): void {
    if (it.passTimer !== undefined) return;
    const delay = Math.max(0, it.lastPass + it.passInterval - performance.now());
    it.passTimer = setTimeout(() => pass(it), delay);
  }

  function onMutations(it: Active, records: readonly MutationRecord[]): void {
    if (location.href !== it.href) schedulePass(it);
    let hasNewStyle = false;
    for (const { type, target, addedNodes, removedNodes } of records) {
      if (type === "attributes") {
        hasNewStyle ||= it.watched.has(target);
        continue;
      }
      const isRelevant =
        [...removedNodes].some(
          (node) => it.watched.has(node) || it.chain.includes(node as Element),
        ) || [...addedNodes].some(mayHoldField);
      if (!isRelevant) continue;
      // Structure is worth a prompt look, however slow the passes have become.
      if (it.passInterval > PASS_MS) {
        it.passInterval = PASS_MS;
        clearTimeout(it.passTimer);
        it.passTimer = undefined;
      }
      schedulePass(it);
      return;
    }
    if (hasNewStyle) schedulePass(it);
  }

  /** Reads the form again after the page has changed. */
  function pass(it: Active): void {
    if (active !== it) return;
    it.passTimer = undefined;
    it.lastPass = performance.now();
    it.href = location.href;
    const { container, fields } = it.form;
    if (!container.isConnected) {
      lose(it);
      return;
    }
    const field = fields.find((candidate) => candidate.isConnected) ?? fieldsWithin(container)[0];
    // Between two steps a form may have no field at all.
    const form = field === undefined ? { ...it.form, fields: [], entries: [] } : read(field);
    if (isSame(form, it.form)) {
      it.passInterval = Math.min(it.passInterval * 2, SLOWEST_PASS_MS);
      // A pass may still have seen new hidden ancestors, and removed nodes are not worth keeping.
      watch(it);
      return;
    }
    it.passInterval = PASS_MS;
    it.form = form;
    watch(it);
    onChanged?.(form);
  }

  /** The container is gone. Looks for the next step in what is left of its surroundings. */
  function lose(it: Active): void {
    const anchor = it.chain.find((element) => element.isConnected) ?? document.documentElement;
    if (!it.isLost) {
      it.isLost = true;
      it.lostTimer = setTimeout(release, LOST_MS);
    }
    const seen = new Set<FieldElement>();
    for (const field of fieldsWithin(anchor).slice(0, MAX_CANDIDATES)) {
      if (seen.has(field)) continue;
      const form = read(field);
      for (const other of form.fields) seen.add(other);
      if (form.intent === null || !form.entries.some(({ kind }) => kind !== null)) continue;
      clearTimeout(it.lostTimer);
      it.isLost = false;
      it.form = form;
      it.focused = null;
      watch(it);
      onChanged?.(form);
      const focused = entryOf(form, deepestFocus(document.activeElement));
      if (focused !== undefined) focus(it, focused);
      return;
    }
    it.observer.disconnect();
    it.observer.observe(anchor, { childList: true, subtree: true });
  }

  function focus(it: Active, entry: FormField): void {
    it.focused = entry.element;
    onFocused(entry, it.form);
  }

  function activate(form: Form, entry: FormField): void {
    release();
    const now = performance.now();
    const it: Active = {
      ...{ form, focused: null, watched: new Set(), chain: [], pending: false, isLost: false },
      ...{ href: location.href, lastActivity: now, lastPass: now, passInterval: PASS_MS },
      ...{ passTimer: undefined, blurTimer: undefined, idleTimer: undefined, lostTimer: undefined },
      listeners: new AbortController(),
      observer: new MutationObserver((records) => onMutations(it, records)),
    };
    active = it;
    const { signal } = it.listeners;
    listenForFocus(it, window);
    watch(it);
    armIdle(it, IDLE_MS);
    addEventListener("keydown", (event) => onKeyDown(it, event), { capture: true, signal });
    addEventListener("pagehide", release, { signal });
    // Same-document navigation. Other browsers notice it with the next mutation or focus.
    (globalThis as { navigation?: EventTarget }).navigation?.addEventListener(
      "currententrychange",
      () => schedulePass(it),
      { signal },
    );
    focus(it, entry);
  }

  /** A field got focus, or was focused before anything was listening. */
  function enter(field: FieldElement): void {
    onEntered?.();
    if (active !== null) {
      touch(active);
      clearTimeout(active.blurTimer);
      // Fields may have changed since the last pass.
      if (active.passTimer !== undefined || location.href !== active.href) {
        clearTimeout(active.passTimer);
        pass(active);
      }
      if (active?.form.fields.includes(field) === true) {
        active.pending = false;
        const entry = entryOf(active.form, field);
        if (entry !== undefined) focus(active, entry);
        return;
      }
    }
    const form = read(field);
    const entry = entryOf(form, field);
    if (form.intent !== null && entry !== undefined) activate(form, entry);
    else release();
  }

  /**
   * The window learns when the focus moves into a shadow root, but not when it moves on inside, for
   * example from a button to a field. So every root that had the focus once gets a listener.
   */
  const followed = new WeakSet<ShadowRoot>();
  function follow(element: Element): void {
    for (let root = element.getRootNode(); isShadowRoot(root); root = root.host.getRootNode()) {
      if (followed.has(root)) continue;
      followed.add(root);
      root.addEventListener("focusin", onFocusIn, passive);
    }
  }

  /** The window and a shadow root both report focus that moves into the root. */
  const handled = new WeakSet<Event>();
  function onFocusIn(event: Event): void {
    if (!event.isTrusted || handled.has(event)) return;
    handled.add(event);
    const target = event.composedPath()[0];
    const element = target instanceof Element ? deepestFocus(target) : null;
    if (element === null) return;
    follow(element);
    if (ignoring === 0 && isField(element)) enter(element);
  }

  function onFocusOut(event: Event): void {
    const it = active;
    if (it === null || ignoring > 0) return;
    if (isInside(it, (event as FocusEvent).relatedTarget)) return;
    clearTimeout(it.blurTimer);
    // The new focus is known only after the event. A removed field also loses focus.
    it.blurTimer = setTimeout(() => {
      if (active !== it || it.pending || holds > 0 || it.isLost) return;
      // Another window, such as the popup of the extension, has the focus now.
      if (!document.hasFocus() || it.focused?.isConnected === false) return;
      if (!isInside(it, deepestFocus(document.activeElement))) release();
    });
  }

  function submit(it: Active): void {
    it.pending = true;
    onSubmitted?.(it.form);
  }

  function onKeyDown(it: Active, event: KeyboardEvent): void {
    if (!event.isTrusted || !isInside(it, event.composedPath()[0] ?? null)) return;
    touch(it);
    if (event.key === "Enter") submit(it);
  }

  function onPointerDown(event: Event): void {
    if (!event.isTrusted) return;
    const [target] = event.composedPath();
    if (!(target instanceof Element)) return;
    const { submit: button } = siteRules();
    if (active !== null && button !== undefined && composedClosest(target, button) !== null) {
      submit(active);
    } else if (active !== null && isInside(active, target)) {
      touch(active);
      if (composedClosest(target, BUTTONS) !== null) submit(active);
    } else if (active === null && ignoring === 0 && isField(target)) {
      // After an idle release the field still has focus, so a click causes no focus event.
      if (target === deepestFocus(document.activeElement)) enter(target);
    }
  }

  function onSubmit(event: Event): void {
    const [target] = event.composedPath();
    if (!event.isTrusted || !(target instanceof Element)) return;
    if (active !== null && isInside(active, target)) {
      touch(active);
      submit(active);
      return;
    }
    // The user took so long that the form is no longer observed.
    const [field] = onSubmitted === undefined ? [] : fieldsWithin(target);
    if (field !== undefined) onSubmitted?.(read(field));
  }

  const passive = { capture: true, passive: true, signal: always.signal };
  addEventListener("focusin", onFocusIn, passive);
  addEventListener("pointerdown", onPointerDown, passive);
  addEventListener("submit", onSubmit, passive);
  if (onLikelyLogin !== undefined && document.querySelector(LIKELY_LOGIN) !== null) onLikelyLogin();
  function enterFocused(): void {
    const focused = deepestFocus(document.activeElement);
    if (focused !== null) follow(focused);
    if (focused !== null && isField(focused)) enter(focused);
  }
  enterFocused();

  const counted = (change: (by: 1 | -1) => void) => () => {
    change(1);
    let isDone = false;
    return () => {
      if (!isDone) change(-1);
      isDone = true;
    };
  };
  return {
    get form() {
      return active?.form ?? null;
    },
    hold: counted((by) => {
      holds += by;
      if (active !== null) touch(active);
    }),
    ignoreFocus: counted((by) => {
      ignoring += by;
    }),
    refresh() {
      release();
      enterFocused();
    },
    stop() {
      release();
      always.abort();
    },
  };
}
