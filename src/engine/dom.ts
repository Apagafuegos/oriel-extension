// The composed tree: the document together with every shadow root the extension can open.

/** An input, select, text area or editable region that takes typed text. */
export type FieldElement = HTMLElement;

/** Input types without a typed value. Never read, never filled. */
const NOT_TYPED = new Set([
  ...["hidden", "submit", "button", "reset", "image"],
  ...["checkbox", "radio", "file", "color", "range"],
]);
/** Elements that can have a shadow root, apart from custom elements. */
const SHADOW_HOSTS = new Set([
  ...["article", "aside", "blockquote", "body", "div", "footer", "h1", "h2", "h3", "h4", "h5"],
  ...["h6", "header", "main", "nav", "p", "section", "span"],
]);
/** How far to look for shadow roots, so that a huge page cannot make a form expensive. */
const MAX_ELEMENTS = 5000;

type OpenRoot = (element: Element) => ShadowRoot | null;
const { dom } = (globalThis as { chrome?: { dom?: { openOrClosedShadowRoot?: OpenRoot } } })
  .chrome ?? { dom: undefined };

/**
 * The shadow root of an element, also a closed one where the browser lets extensions see it.
 * Elsewhere a closed root looks like no root, and nothing inside it is touched.
 */
export function shadowRootOf(element: Element): ShadowRoot | null {
  if (element.shadowRoot !== null) return element.shadowRoot;
  if (!element.localName.includes("-") && !SHADOW_HOSTS.has(element.localName)) return null;
  // Firefox puts the closed root on the element, but only for extension code.
  const firefox = (element as { openOrClosedShadowRoot?: ShadowRoot | null })
    .openOrClosedShadowRoot;
  if (firefox !== undefined) return firefox;
  return element instanceof HTMLElement ? (dom?.openOrClosedShadowRoot?.(element) ?? null) : null;
}

export const isShadowRoot = (node: Node): node is ShadowRoot =>
  node.nodeType === Node.DOCUMENT_FRAGMENT_NODE && "host" in node;

/** The parent element. The parent of a shadow root is its host. */
export function composedParent(node: Node): Element | null {
  const parent = node.parentNode;
  if (parent === null) return null;
  if (parent instanceof Element) return parent;
  return isShadowRoot(parent) ? parent.host : null;
}

export function composedContains(ancestor: Node, node: Node): boolean {
  for (let current: Node | null = node; current !== null; ) {
    if (ancestor.contains(current)) return true;
    const root: Node = current.getRootNode();
    current = isShadowRoot(root) ? root.host : null;
  }
  return false;
}

export function composedClosest(element: Element, selector: string): Element | null {
  for (let current: Element | null = element; current !== null; ) {
    const found = current.closest(selector);
    if (found !== null) return found;
    const root = current.getRootNode();
    current = isShadowRoot(root) ? root.host : null;
  }
  return null;
}

/** The element with focus inside all shadow roots, starting from what the document reports. */
export function deepestFocus(element: Element | null): Element | null {
  let current = element;
  while (current !== null) {
    const inner: Element | null | undefined = shadowRootOf(current)?.activeElement;
    if (inner === null || inner === undefined) break;
    current = inner;
  }
  return current;
}

export const isEditingHost = (element: Element): element is HTMLElement =>
  element instanceof HTMLElement &&
  element.isContentEditable &&
  element.hasAttribute("contenteditable");

export function isField(element: Element): element is FieldElement {
  switch (element.localName) {
    case "input":
      return !NOT_TYPED.has((element as HTMLInputElement).type);
    case "select":
    case "textarea":
      return true;
    default:
      return isEditingHost(element);
  }
}

export const isPasswordInput = (element: Element): boolean =>
  element.localName === "input" && (element as HTMLInputElement).type === "password";

/** Shadow hosts below `root`, without those inside other shadow roots. */
function shadowHosts(root: Element | ShadowRoot): Map<Element, ShadowRoot> {
  const hosts = new Map<Element, ShadowRoot>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let left = MAX_ELEMENTS; left > 0 && walker.nextNode() !== null; left--) {
    const element = walker.currentNode as Element;
    const shadow = shadowRootOf(element);
    if (shadow !== null) hosts.set(element, shadow);
  }
  return hosts;
}

/** `querySelectorAll` through shadow roots, in document order. `root` itself is not tested. */
export function composedQuery(root: Element | ShadowRoot, selector: string): Element[] {
  const matches = [...root.querySelectorAll(selector)];
  const hosts = shadowHosts(root);
  const own = root instanceof Element ? shadowRootOf(root) : null;
  const inOwn = own === null ? [] : composedQuery(own, selector);
  if (hosts.size === 0) return [...inOwn, ...matches];
  const nodes = [...new Set([...matches, ...hosts.keys()])].sort((a, b) =>
    a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
  const isMatch = new Set(matches);
  return [
    ...inOwn,
    ...nodes.flatMap((node) => {
      const shadow = hosts.get(node);
      return [
        ...(isMatch.has(node) ? [node] : []),
        ...(shadow === undefined ? [] : composedQuery(shadow, selector)),
      ];
    }),
  ];
}

const FIELDS = "input,select,textarea,[contenteditable]";
export const fieldsWithin = (root: Element | ShadowRoot): FieldElement[] =>
  composedQuery(root, FIELDS).filter(isField);
