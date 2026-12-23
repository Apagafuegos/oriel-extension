import { composedClosest } from "@/src/engine/dom.ts";
import type { Box } from "./position.ts";

// The element that carries the menu frame. The page can see that it exists, move it and remove it,
// but it can neither look inside nor style it.

const randomName = () =>
  `oriel-${[...crypto.getRandomValues(new Uint8Array(8))]
    .map((it) => String.fromCharCode(97 + (it % 26)))
    .join("")}`;

/** `all` covers everything that a page could set or pass on, and inline `!important` beats it. */
const styleOf = (box: Box | null, zoom: number) =>
  Object.entries({
    all: "initial",
    ...(box === null
      ? { display: "none" }
      : {
          ...{ display: "block", position: "fixed", inset: "0 auto auto 0" },
          ...{ width: `${box.width}px`, height: `${box.height}px` },
          transform: `translate3d(${box.x}px,${box.y}px,0)`,
          zoom,
        }),
  })
    .map(([name, value]) => `${name}:${value}!important`)
    .join(";");

export interface Host {
  readonly element: HTMLElement;
  readonly frame: HTMLIFrameElement;
  /** Resolves when the document in the frame listens. */
  readonly ready: Promise<void>;
  /** Puts the element into the top layer, or somewhere else in it. */
  show(box: Box): void;
  /** Undoes what the page did to the element. Returns whether there was anything to undo. */
  restore(): boolean;
  remove(): void;
}

/**
 * Everything outside an open modal dialog is inert, so the menu has to go inside. The top layer
 * takes care of the rest, also in fullscreen.
 */
export const parentFor = (field: Element): Element =>
  composedClosest(field, "dialog:modal") ?? document.documentElement;

/** Creates the element with an empty menu document in it. Nothing is visible yet. */
export function createHost(url: string, parent: Element, onReload: () => void): Host {
  const element = document.createElement(randomName());
  element.popover = "manual";
  let style = styleOf(null, 1);
  element.style.cssText = style;
  const applied = () => element.getAttribute("style") ?? "";
  // The browser writes the same style in its own way.
  let expected = applied();

  const frame = document.createElement("iframe");
  frame.src = url;
  // With the color scheme of the menu, or the browser would paint its rounded corners.
  frame.style.cssText = "all:initial;color-scheme:light dark;display:block;width:100%;height:100%";
  element.attachShadow({ mode: "closed" }).append(frame);
  const ready = new Promise<void>((resolve) => {
    let loads = 0;
    // Moving the element loads its frame again. The new document has no token, so it stays empty.
    frame.addEventListener("load", () => (++loads === 1 ? resolve() : onReload()));
  });
  parent.append(element);

  const isOpen = () => element.matches(":popover-open");
  return {
    element,
    frame,
    ready,
    show(box) {
      const zoom = (parent as { currentCSSZoom?: number }).currentCSSZoom ?? 1;
      const next = styleOf(box, 1 / zoom);
      if (next !== style) {
        style = next;
        element.style.cssText = style;
        expected = applied();
      }
      if (!isOpen()) element.showPopover();
    },
    restore() {
      let isChanged = false;
      for (const { name } of [...element.attributes]) {
        if (name === "style" || name === "popover") continue;
        element.removeAttribute(name);
        isChanged = true;
      }
      if (element.popover !== "manual") {
        element.popover = "manual";
        isChanged = true;
      }
      if (applied() !== expected) {
        element.style.cssText = style;
        isChanged = true;
      }
      if (element.isConnected && !isOpen()) {
        element.showPopover();
        isChanged = true;
      }
      return isChanged;
    },
    remove: () => element.remove(),
  };
}
