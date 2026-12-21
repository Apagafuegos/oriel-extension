import type { FieldInput } from "./classify.ts";
import {
  composedClosest,
  composedParent,
  type FieldElement,
  isField,
  isShadowRoot,
  shadowRootOf,
} from "./dom.ts";

// Reads what the page says about a field. Never reads the value of a field.

const MAX_TEXT = 200;
/** A caption is short. Longer text next to a field is a description. */
const MAX_CAPTION = 60;
const MAX_CLIMB = 3;
const MAX_NODES = 500;

const SILENT = new Set([
  ...["script", "style", "noscript", "template", "svg", "option", "datalist"],
  ...["button", "a", "input", "select", "textarea", "iframe", "object", "video", "audio"],
]);
const isHeading = (element: Element) =>
  /^(?:h[1-6]|legend|caption)$/.test(element.localName) ||
  element.getAttribute("role") === "heading";

const clean = (text: string) => text.replace(/\s+/g, " ").trim();
const orUndefined = (text: string | null | undefined) => {
  const cleaned = clean(text ?? "").slice(0, MAX_TEXT);
  return cleaned === "" ? undefined : cleaned;
};

interface WalkOptions {
  /** Called for every field on the way. */
  readonly onField?: (field: Element) => void;
  readonly onText: (text: string) => void;
  readonly skip?: (element: Element) => boolean;
}

/** Visits text as it is rendered: shadow roots replace children, and slots show assigned nodes. */
function walkText(node: Node, options: WalkOptions, budget = { left: MAX_NODES }): void {
  if (budget.left-- <= 0) return;
  if (node.nodeType === Node.TEXT_NODE) {
    options.onText((node as Text).data);
    return;
  }
  let children: Iterable<Node> = node.childNodes;
  if (node instanceof Element) {
    if (isField(node)) options.onField?.(node);
    if (SILENT.has(node.localName) || node.hasAttribute("hidden")) return;
    if (options.skip?.(node) === true) return;
    if (node instanceof HTMLSlotElement) {
      const assigned = node.assignedNodes();
      if (assigned.length > 0) children = assigned;
    }
    children = shadowRootOf(node)?.childNodes ?? children;
  }
  for (const child of children) walkText(child, options, budget);
}

/** Visible words of an element, without links, buttons and the content of fields. */
export function textOf(node: Node): string | undefined {
  let text = "";
  walkText(node, {
    onText: (part) => {
      if (text.length < MAX_TEXT * 2) text += ` ${part}`;
    },
  });
  return orUndefined(text);
}

const joinTexts = (texts: readonly (string | undefined)[]) =>
  orUndefined(texts.filter((text) => text !== undefined).join(" "));

function referencedText(element: Element, attribute: string): string | undefined {
  const ids = element.getAttribute(attribute)?.split(/\s+/) ?? [];
  const root = element.getRootNode() as Document | ShadowRoot;
  return joinTexts(
    ids.map((id) => {
      const target = id === "" ? null : (root.getElementById?.(id) ?? null);
      return target === null ? undefined : textOf(target);
    }),
  );
}

const labelsOf = (element: Element): readonly Element[] => [
  ...((element as Partial<HTMLInputElement>).labels ?? []),
];

/** Label of a component whose shadow root holds only this field. */
function hostLabel(field: FieldElement): string | undefined {
  const root = field.getRootNode();
  if (!isShadowRoot(root)) return undefined;
  let fields = 0;
  walkText(root, { onText: () => {}, onField: () => fields++ });
  if (fields !== 1) return undefined;
  const { host } = root;
  const outer = host.getRootNode() as Document | ShadowRoot;
  const label = host.id === "" ? null : outer.querySelector(`label[for="${CSS.escape(host.id)}"]`);
  const slotted = joinTexts([...host.childNodes].map(textOf));
  return (
    joinTexts([label, composedClosest(host, "label")].map((it) => (it ? textOf(it) : undefined))) ??
    orUndefined(host.getAttribute("label")) ??
    referencedText(host, "aria-labelledby") ??
    slotted
  );
}

/**
 * Text next to a field without a proper label, such as the cell before it in a table.
 *
 * The fields of a container cut its text into pieces. A field belongs to the piece before it. If
 * nothing precedes the first field and something follows the last, the labels come after.
 */
function adjacentText(field: FieldElement, captionsOnly: boolean): string | undefined {
  let container: Element | null = field;
  for (let climb = 0; climb < MAX_CLIMB; climb++) {
    container = composedParent(container);
    if (container === null || container === document.body) return undefined;
    const pieces = [""];
    let index = -1;
    walkText(container, {
      onText: (text) => {
        pieces[pieces.length - 1] += ` ${text}`;
      },
      onField: (it) => {
        if (it === field) index = pieces.length - 1;
        pieces.push("");
      },
      skip: (element) => captionsOnly && (isHeading(element) || element.localName === "p"),
    });
    if (index < 0) return undefined;
    const texts = pieces.map(clean);
    const labelsFollow = texts[0] === "" && texts.at(-1) !== "";
    const text = texts[labelsFollow ? index + 1 : index] ?? "";
    if (text !== "") {
      if (captionsOnly) return text.length <= MAX_CAPTION ? text : undefined;
      return labelsFollow ? text.slice(0, MAX_TEXT) : text.slice(-MAX_TEXT);
    }
    if (pieces.length > 2) return undefined;
  }
  return undefined;
}

export const nearbyText = (field: FieldElement) => orUndefined(adjacentText(field, false));

function labelOf(field: FieldElement): string | undefined {
  return (
    joinTexts(labelsOf(field).map(textOf)) ??
    referencedText(field, "aria-labelledby") ??
    hostLabel(field) ??
    orUndefined(adjacentText(field, true))
  );
}

/** The first option of a list often stands for its label: "Month". */
function selectPrompt(field: FieldElement): string | undefined {
  if (!(field instanceof HTMLSelectElement)) return undefined;
  const first = field.options[0];
  return first !== undefined && (first.value === "" || first.disabled)
    ? orUndefined(first.text)
    : undefined;
}

/** The attributes and label of one field, in the form that the classifier takes. */
export function readField(field: FieldElement): FieldInput {
  const root = field.getRootNode();
  const host = isShadowRoot(root) ? root.host : null;
  const own = (name: string) => orUndefined(field.getAttribute(name));
  const input = field instanceof HTMLInputElement ? field : null;
  const limited = field as Partial<HTMLInputElement>;
  const signals = {
    type: input?.type,
    inputmode: orUndefined(field.inputMode)?.toLowerCase(),
    autocomplete: own("autocomplete"),
    label: labelOf(field),
    ariaLabel: own("aria-label") ?? own("title"),
    placeholder:
      own("placeholder") ??
      own("aria-placeholder") ??
      own("data-placeholder") ??
      selectPrompt(field),
    name: own("name") ?? orUndefined(host?.getAttribute("name")),
    id: own("id") ?? orUndefined(host?.id),
    maxlength: (limited.maxLength ?? -1) >= 0 ? limited.maxLength : undefined,
    readonly: limited.readOnly === true ? true : undefined,
    disabled: field.matches(":disabled") ? true : undefined,
    hasListOptions: (input?.list?.options.length ?? 0) > 0 ? true : undefined,
  };
  const tag = field.localName;
  return {
    tag: tag === "input" || tag === "select" ? tag : "textarea",
    ...(Object.fromEntries(
      Object.entries(signals).filter(([, value]) => value !== undefined),
    ) as Partial<FieldInput>),
  };
}

/** Text of a button, also when it is only an icon with a name. */
export const buttonText = (button: Element): string | undefined =>
  button instanceof HTMLInputElement
    ? orUndefined(button.value || button.alt || button.getAttribute("aria-label"))
    : (joinTexts([...button.childNodes].map(textOf)) ??
      orUndefined(button.getAttribute("aria-label")) ??
      orUndefined(button.getAttribute("title")));

/** Headings of a container that come before its first field, or else its opening text. */
export function openingText(container: Element, firstField: Element | undefined) {
  const headings: string[] = [];
  let text = "";
  let before = true;
  const own = joinTexts([
    orUndefined(container.getAttribute("aria-label")),
    referencedText(container, "aria-labelledby"),
  ]);
  walkText(container, {
    onText: (part) => {
      if (before) text += ` ${part}`;
    },
    onField: (field) => {
      if (field === firstField) before = false;
    },
    skip: (element) => {
      // A legend names the fields after it, wherever the fieldset is.
      if (!isHeading(element) || (!before && element.localName !== "legend")) return false;
      headings.push(textOf(element) ?? "");
      return true;
    },
  });
  return joinTexts([own, ...headings]) ?? orUndefined(text);
}

/** The closest heading above a container that belongs to no other form. */
export function precedingHeading(container: Element): string | undefined {
  let current: Element = container;
  for (let climb = 0; climb < 5; climb++) {
    const parent = composedParent(current);
    if (parent === null) return undefined;
    const own = joinTexts([
      orUndefined(parent.getAttribute("aria-label")),
      referencedText(parent, "aria-labelledby"),
    ]);
    for (let it = current.previousElementSibling; it !== null; it = it.previousElementSibling) {
      if (it.localName === "form" || it.querySelector("form") !== null) continue;
      const heading = isHeading(it)
        ? it
        : [...it.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]")].at(-1);
      if (heading !== undefined) return joinTexts([own, textOf(heading)]);
    }
    if (own !== undefined) return own;
    current = parent;
  }
  return undefined;
}
