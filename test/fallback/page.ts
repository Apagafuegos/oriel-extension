import { startGuard } from "../../src/overlay/guard.ts";
import { createHost, type Host, parentFor } from "../../src/overlay/host.ts";
import { type Box, distance, place } from "../../src/overlay/position.ts";
import type { FromPrototype, ToPrototype } from "./frame.ts";

// PROTOTYPE, not part of the extension. The page side of a menu for browsers whose frames cannot
// tell whether they are visible. This script looks from outside instead: once per frame it asks the
// browser what lies on top at nine points. See docs/clickjacking.md for the outcome.

const POINTS = [0.05, 0.5, 0.95];
const FRAME = "https://menu.pk.test/menu.html";

/** Ignores `pointer-events: none`, like a style sheet of the extension with user origin would. */
function withAllElementsHit<T>(look: () => T): T {
  const sheet = new CSSStyleSheet();
  sheet.insertRule("*,*::before,*::after{pointer-events:auto!important}");
  sheet.insertRule("*::backdrop{pointer-events:auto!important}");
  document.adoptedStyleSheets.push(sheet);
  try {
    return look();
  } finally {
    document.adoptedStyleSheets.splice(document.adoptedStyleSheets.indexOf(sheet), 1);
  }
}
const isOnTop = ({ element }: Host, { x, y, width, height }: Box) =>
  withAllElementsHit(() =>
    POINTS.every((dx) =>
      POINTS.every((dy) => document.elementFromPoint(x + width * dx, y + height * dy) === element),
    ),
  );

function open(field: HTMLElement): void {
  const viewport = () => ({ width: innerWidth, height: innerHeight });
  const first = place(field.getBoundingClientRect(), { width: 320, height: 240 }, viewport());
  if (first === null || document.querySelector("[data-open]") !== null) return;
  field.dataset["open"] = "";
  const host = createHost(FRAME, parentFor(field), () => close());
  let box = first;
  let isOpen = true;
  const { port1, port2 } = new MessageChannel();
  const tell = (message: ToPrototype) => port1.postMessage(message);
  const close = () => {
    isOpen = false;
    delete field.dataset["open"];
    guard.stop();
    host.remove();
  };
  host.show(box);
  const guard = startGuard({
    host,
    onTampered: () => tell("tampered"),
    onHostile: close,
    onRemoved: close,
  });
  void host.ready.then(() => host.frame.contentWindow?.postMessage("start", "*", [port2]));

  const follow = () => {
    if (!isOpen) return;
    const next = place(field.getBoundingClientRect(), { width: 320, height: 240 }, viewport());
    if (next === null) return close();
    guard.check(box, host.element.getBoundingClientRect());
    if (!isOpen) return;
    if (distance(next, box) > 0) guard.exempt(() => host.show(next));
    if (distance(next, box) > 8) tell("moved");
    box = next;
    if (!isOnTop(host, box)) tell("moved");
    requestAnimationFrame(follow);
  };
  requestAnimationFrame(follow);
  port1.onmessage = ({ data }: MessageEvent<FromPrototype>) => {
    if (data === "entered") {
      // Back to the top of the top layer. The page may do the same with its own element.
      guard.exempt(() => {
        host.element.hidePopover();
        host.element.showPopover();
      });
    } else if (isOpen && isOnTop(host, box)) {
      close();
      window.activations = (window.activations ?? 0) + 1;
    }
  };
}

declare global {
  interface Window {
    /** How often the user chose something. */
    activations?: number;
  }
}

if (window === top || !location.hostname.startsWith("menu.")) {
  addEventListener("focusin", ({ target, isTrusted }) => {
    if (isTrusted && target instanceof HTMLInputElement) open(target);
  });
}
