import { type DefaultTreeAdapterTypes, parse } from "parse5";

type Node = DefaultTreeAdapterTypes.Node;
export type Element = DefaultTreeAdapterTypes.Element;

/** Input types that take no typed value, so they are not fields. */
const NOT_FIELDS = new Set([
  ...["hidden", "submit", "button", "reset", "image"],
  ...["checkbox", "radio", "file", "color", "range"],
]);

export const attribute = ({ attrs }: Element, name: string) =>
  attrs.find((it) => it.name === name)?.value;

const isElement = (node: Node): node is Element => "tagName" in node;
const isShadowTemplate = (element: Element) =>
  element.tagName === "template" && attribute(element, "shadowrootmode") !== undefined;

function isField(element: Element): boolean {
  if (element.tagName === "input") {
    return !NOT_FIELDS.has((attribute(element, "type") ?? "text").toLowerCase());
  }
  const editable = attribute(element, "contenteditable")?.toLowerCase();
  return (
    element.tagName === "select" ||
    element.tagName === "textarea" ||
    ["", "true", "plaintext-only"].includes(editable ?? "false")
  );
}

/** One field, with the hosts of the shadow roots around it from the outside to the inside. */
export interface PageField {
  readonly element: Element;
  readonly hosts: readonly Element[];
}

export interface Page {
  readonly elements: readonly Element[];
  readonly fields: readonly PageField[];
}

export function parsePage(html: string): Page {
  const elements: Element[] = [];
  const fields: PageField[] = [];
  const walk = (node: Node, hosts: readonly Element[]): void => {
    if (isElement(node)) {
      elements.push(node);
      if (isField(node)) fields.push({ element: node, hosts });
      if (node.tagName === "template") {
        // Other templates are inert.
        if (!isShadowTemplate(node)) return;
        const { content, parentNode } = node as DefaultTreeAdapterTypes.Template;
        for (const child of content.childNodes) walk(child, [...hosts, parentNode as Element]);
        return;
      }
    }
    if ("childNodes" in node) for (const child of node.childNodes) walk(child, hosts);
  };
  walk(parse(html), []);
  return { elements, fields };
}

const SELECTOR = /^(?:#([\w-]+)|\[(name|data-field)="([^"]+)"\])$/;

/** `null` when the selector is not one of the permitted forms. */
function parseSelector(selector: string): { name: string; value: string }[] | null {
  const steps = selector.split(" >>> ").map((step) => {
    const [, id, name, value] = SELECTOR.exec(step) ?? [];
    if (id !== undefined) return { name: "id", value: id };
    return name !== undefined && value !== undefined ? { name, value } : null;
  });
  return steps.includes(null) ? null : (steps as { name: string; value: string }[]);
}
export const isSelector = (selector: string) => parseSelector(selector) !== null;

export function matches({ element, hosts }: PageField, selector: string): boolean {
  const steps = parseSelector(selector) ?? [];
  const path = [...hosts, element];
  return (
    steps.length === path.length &&
    steps.every(({ name, value }, index) => attribute(path[index] as Element, name) === value)
  );
}

/** How to name a field in an error message. */
export function describeField({ element, hosts }: PageField): string {
  const name = (it: Element) => {
    const id = attribute(it, "id");
    if (id !== undefined) return `#${id}`;
    const attrs = it.attrs.map((attr) => ` ${attr.name}="${attr.value}"`).join("");
    return `<${it.tagName}${attrs}>`;
  };
  return [...hosts, element].map(name).join(" >>> ");
}
