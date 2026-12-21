import { afterEach } from "vitest";
import { shadowRootOf } from "@/src/engine/dom.ts";

afterEach(() => {
  document.body.replaceChildren();
  document.body.removeAttribute("style");
  document.documentElement.removeAttribute("style");
  scrollTo(0, 0);
});

/** Replaces the page. Declarative shadow roots work, inline scripts do not run. */
export function render(html: string): void {
  // Tests are no page code, so the ban on HTML sinks does not apply here.
  document.body.setHTMLUnsafe(html);
}

/** Finds an element. ` >>> ` steps into a shadow root. */
export function $<T extends HTMLElement = HTMLInputElement>(selector: string): T {
  let root: ParentNode = document;
  let found: Element | null = null;
  for (const step of selector.split(" >>> ")) {
    found = root.querySelector(step);
    if (found === null) throw new Error(`Nothing matches ${selector}`);
    root = shadowRootOf(found) ?? found;
  }
  return found as T;
}
