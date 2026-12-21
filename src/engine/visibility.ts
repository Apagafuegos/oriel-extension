import type { SkipReason } from "@/src/protocol/kinds.ts";
import { composedClosest, type FieldElement, shadowRootOf } from "./dom.ts";

// Decides whether the user can see a field. `isRendered` is cheap and has no side effects, so it
// also runs during detection. `checkGate` runs right before a value is released, may scroll, and
// asks the browser what is really on top.

const MIN_SIZE = 8;
const MIN_OPACITY = 0.1;
const MIN_AREA = 0.5;
const MIN_HITS = 3;
/** Center and four inner points, as fractions of the box. */
const HIT_POINTS = [
  ...([[0.5, 0.5]] as const),
  ...([
    [0.25, 0.25],
    [0.75, 0.25],
  ] as const),
  ...([
    [0.25, 0.75],
    [0.75, 0.75],
  ] as const),
] as const;

/** The parent that the browser renders an element in: its slot, or its shadow host. */
function flatParent(element: Element): Element | null {
  if (element.assignedSlot !== null) return element.assignedSlot;
  const parent = element.parentNode;
  if (parent instanceof ShadowRoot) return parent.host;
  if (!(parent instanceof Element)) return null;
  // A closed root does not tell its children which slot they are in.
  const slots = shadowRootOf(parent)?.querySelectorAll("slot") ?? [];
  return [...slots].find((slot) => slot.assignedElements().includes(element)) ?? parent;
}

/** How much a filter lets through. Filters that cannot be judged count as hiding. */
function filterOpacity(filter: string): number {
  if (filter === "none" || filter === "") return 1;
  if (/url\(|(?:brightness|contrast)\(0?\.?0*%?\)/.test(filter)) return 0;
  const blur = /blur\(([\d.]+)px\)/.exec(filter)?.[1];
  if (blur !== undefined && Number(blur) >= 4) return 0;
  return Number(/opacity\(([\d.]+)\)/.exec(filter)?.[1] ?? 1);
}

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
const areaOf = ({ left, top, right, bottom }: Box) =>
  Math.max(0, right - left) * Math.max(0, bottom - top);

const scrolls = (overflow: string) => overflow === "auto" || overflow === "scroll";
const clips = (overflow: string) => overflow !== "visible";

/** One axis of a clipping box: what it shows now, and what scrolling can bring into it. */
interface Axis {
  readonly shown: readonly [start: number, end: number];
  readonly reachable: readonly [start: number, end: number];
}
/**
 * Clips one axis of a box. Something that is only scrolled away is moved to where it would appear,
 * so that the next container outside judges it there.
 */
function clipAxis(
  start: number,
  end: number,
  { shown, reachable }: Axis,
): readonly [number, number] {
  const from = Math.max(start, reachable[0]);
  const to = Math.min(end, reachable[1]);
  const shift =
    from < shown[0]
      ? shown[0] - from
      : to > shown[1]
        ? Math.max(shown[1] - to, shown[0] - from)
        : 0;
  return [from + shift, to + shift];
}

/** The part of a scroller's content that it can show, given its visible part on one axis. */
function axisOf(
  shown: readonly [number, number],
  scrollable: boolean,
  position: number,
  extent: number,
  scale: number,
  isRtl = false,
): Axis {
  if (!scrollable) return { shown, reachable: shown };
  const size = (shown[1] - shown[0]) / scale;
  // In right-to-left content the position runs from a negative number to 0.
  const lowest = isRtl ? Math.min(0, size - extent) : 0;
  const start = shown[0] - (position - lowest) * scale;
  return { shown, reachable: [start, start + Math.max(extent, size) * scale] };
}

/** True when an element also positions its `position: fixed` descendants. */
const holdsFixed = (style: CSSStyleDeclaration) =>
  style.transform !== "none" ||
  style.perspective !== "none" ||
  style.filter !== "none" ||
  /paint|layout|strict|content/.test(style.contain) ||
  /transform|perspective|filter/.test(style.willChange);

/** Walks up from a field and tells which share of it can be brought into view. */
function reachableShare(field: Element): number {
  const rect = field.getBoundingClientRect();
  if (rect.width < MIN_SIZE || rect.height < MIN_SIZE) return 0;
  let box: Box = rect;
  const clip = (x: Axis, y: Axis) => {
    const [left, right] = clipAxis(box.left, box.right, x);
    const [top, bottom] = clipAxis(box.top, box.bottom, y);
    box = { left, top, right, bottom };
  };
  const { documentElement: root, body } = document;
  const rootStyle = getComputedStyle(root);
  // The browser applies the overflow of `body` to the page unless the root element has its own.
  const pageStyle =
    clips(rootStyle.overflowX) || body === null ? rootStyle : getComputedStyle(body);

  let { position } = getComputedStyle(field);
  let opacity = 1;
  for (let element: Element | null = field; element !== null; element = flatParent(element)) {
    const style = getComputedStyle(element);
    opacity *= Number(style.opacity) * filterOpacity(style.filter);
    // What a mask leaves over cannot be told from its style.
    const mask = style.maskImage || style.webkitMaskImage;
    if (opacity < MIN_OPACITY || (mask !== "none" && mask !== "")) return 0;
    if (element === field || element === root || style.display === "contents") continue;
    // Boxes between a positioned element and the box it is positioned in do not clip it.
    if (position === "fixed" && !holdsFixed(style)) continue;
    if (position === "absolute" && style.position === "static" && !holdsFixed(style)) continue;
    position = style.position;
    if (element === body && pageStyle !== rootStyle) continue;
    const contained = /paint|strict|content/.test(style.contain);
    if (!contained && !clips(style.overflowX) && !clips(style.overflowY)) continue;
    const outer = element.getBoundingClientRect();
    const { offsetWidth, offsetHeight } = element as HTMLElement;
    const scaleX = outer.width / (offsetWidth || 1);
    const scaleY = outer.height / (offsetHeight || 1);
    const left = outer.left + element.clientLeft * scaleX;
    const top = outer.top + element.clientTop * scaleY;
    const everything: Axis = {
      shown: [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY],
      reachable: [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY],
    };
    const { scrollLeft, scrollTop, scrollWidth, scrollHeight, clientWidth, clientHeight } = element;
    clip(
      contained || clips(style.overflowX)
        ? axisOf(
            [left, left + clientWidth * scaleX],
            ...([scrolls(style.overflowX), scrollLeft, scrollWidth, scaleX] as const),
            style.direction === "rtl",
          )
        : everything,
      contained || clips(style.overflowY)
        ? axisOf(
            [top, top + clientHeight * scaleY],
            ...([scrolls(style.overflowY), scrollTop, scrollHeight, scaleY] as const),
          )
        : everything,
    );
  }

  const page = document.scrollingElement ?? root;
  const canScroll = (overflow: string) =>
    position !== "fixed" && overflow !== "hidden" && overflow !== "clip";
  clip(
    axisOf(
      [0, root.clientWidth || innerWidth],
      ...([canScroll(pageStyle.overflowX), page.scrollLeft, page.scrollWidth, 1] as const),
      rootStyle.direction === "rtl",
    ),
    axisOf([0, innerHeight], canScroll(pageStyle.overflowY), page.scrollTop, page.scrollHeight, 1),
  );
  return areaOf(box) / areaOf(rect);
}

/** Whether a field is on the page for the user to see, now or after scrolling. */
export function isRendered(field: Element): boolean {
  if (!field.isConnected) return false;
  // Safari 17.0 to 17.3 has no `checkVisibility`. The walk below covers all but `visibility`.
  const isVisible =
    field.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ??
    getComputedStyle(field).visibility === "visible";
  return isVisible && reachableShare(field) >= MIN_AREA;
}

/** The element on top at a point, looking into shadow roots. */
function elementAt(x: number, y: number): Element | null {
  let hit = document.elementFromPoint(x, y);
  while (hit !== null) {
    const inner: Element | null | undefined = shadowRootOf(hit)?.elementFromPoint(x, y);
    if (inner === null || inner === undefined || inner === hit) break;
    if (inner.getRootNode() !== shadowRootOf(hit)) break;
    hit = inner;
  }
  return hit;
}

/** Counts the points where a click would reach the field or its label. */
function countHits(field: FieldElement): number {
  const { left, top, width, height } = field.getBoundingClientRect();
  const labels: readonly Element[] = [...((field as Partial<HTMLInputElement>).labels ?? [])];
  return HIT_POINTS.filter(([x, y]) => {
    const hit = elementAt(left + width * x, top + height * y);
    if (hit === null) return false;
    if (hit === field || field.contains(hit)) return true;
    // A floating label may lie on top of its field.
    const label = composedClosest(hit, "label");
    return label !== null && labels.includes(label);
  }).length;
}

export const nextFrame = () =>
  new Promise<void>((resolve) => {
    // Hidden documents get no animation frames.
    const timer = setTimeout(resolve, 50);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve();
    });
  });

const FRAME_TIMEOUT = 400;
/**
 * Whether the frame around this document shows the field to the user. A frame cannot look at the
 * page around it, but IntersectionObserver measures through all frames, and its second version also
 * notices transparency and other content on top.
 */
export function isShownByFrame(field: Element): Promise<boolean> {
  if (window === window.top) return Promise.resolve(true);
  const root = document.documentElement;
  const canTrack = "isVisible" in IntersectionObserverEntry.prototype;
  return new Promise((resolve) => {
    let fieldShown = false;
    let documentShown = !canTrack;
    const finish = (shown: boolean) => {
      clearTimeout(timer);
      observer.disconnect();
      resolve(shown);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === field) fieldShown = entry.intersectionRatio >= MIN_AREA;
          // The whole document, because the page's own icon inside a field is no attack.
          else if (canTrack) documentShown = (entry as { isVisible?: boolean }).isVisible === true;
        }
        if (fieldShown && documentShown) finish(true);
      },
      {
        threshold: [0, MIN_AREA, 1],
        ...(canTrack ? { trackVisibility: true, delay: 100 } : {}),
      },
    );
    const timer = setTimeout(() => finish(false), FRAME_TIMEOUT);
    observer.observe(field);
    if (canTrack) observer.observe(root);
  });
}

/** Why a field must not get a value, from its own state. */
export function blockedReason(field: FieldElement): SkipReason | null {
  if (!field.isConnected) return "FieldGone";
  if (field.matches(":disabled")) return "Disabled";
  if ((field as Partial<HTMLInputElement>).readOnly === true) return "ReadOnly";
  return null;
}

/**
 * The full check before a value is released. Returns the reason to skip the field, or `null`.
 * `isShown` is replaced only in tests, which run inside a frame of their own.
 */
export async function checkGate(
  field: FieldElement,
  isShown: (field: Element) => Promise<boolean> = isShownByFrame,
): Promise<SkipReason | null> {
  const blocked = blockedReason(field);
  if (blocked !== null) return blocked;
  if (!isRendered(field)) return "NotVisible";
  if (countHits(field) < MIN_HITS) {
    field.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    await nextFrame();
    // The page had time to react to the scrolling.
    if (!isRendered(field) || countHits(field) < MIN_HITS) return "NotVisible";
  }
  return (await isShown(field)) ? blockedReason(field) : "NotVisible";
}
