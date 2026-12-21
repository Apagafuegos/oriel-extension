import type { ActionName } from "./classify.ts";
import {
  composedClosest,
  composedParent,
  composedQuery,
  type FieldElement,
  fieldsWithin,
  isField,
  isPasswordInput,
} from "./dom.ts";
import { buttonText } from "./signals.ts";

/** Fields that belong together. */
export interface FieldGroup {
  /** The form element, or the smallest element around the fields. */
  readonly container: Element;
  /** Visible and hidden fields in document order. */
  readonly fields: readonly FieldElement[];
}

export type ReadAction = (text: string | undefined) => ActionName | undefined;

const MAX_FIELDS = 40;

export const BUTTONS =
  "button,input[type=submit],input[type=image],input[type=button],[role=button]";

/** A button that a user would press to send the form, by its words or its declared type. */
function submitRank(button: Element, action: ActionName | undefined, afterFields: boolean): number {
  const { type, form } = button as Partial<HTMLButtonElement | HTMLInputElement>;
  // Without a form, "submit" is only what a button says when it says nothing.
  const declared = type === "image" || (type === "submit" && form != null);
  return (afterFields ? 4 : 0) + (declared ? 2 : 0) + (action === undefined ? 0 : 1);
}

/** Document order across shadow roots. */
function follows(field: Element, other: Element): boolean {
  const path = (element: Element) => {
    const nodes: Element[] = [];
    for (let it: Element | null = element; it !== null; it = composedParent(it)) nodes.unshift(it);
    return nodes;
  };
  const [a, b] = [path(field), path(other)];
  const split = a.findIndex((node, index) => node !== b[index]);
  const [left, right] = [a[split], b[split]];
  if (left === undefined || right === undefined) return left === undefined;
  return (left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** The most likely submit button of a group. The first one wins a tie. */
export function submitButtonOf(
  { container, fields }: FieldGroup,
  readAction: ReadAction,
): Element | undefined {
  const last = fields.at(-1);
  let best: Element | undefined;
  let bestRank = 0;
  for (const element of composedQuery(container, BUTTONS)) {
    const text = buttonText(element);
    if (text === undefined && (element as Partial<HTMLButtonElement>).type !== "submit") continue;
    const rank = submitRank(
      element,
      readAction(text),
      last === undefined || follows(last, element),
    );
    if (rank > bestRank) [best, bestRank] = [element, rank];
  }
  return best;
}

/** Fields of a form, including those that name it with a `form` attribute from elsewhere. */
function formGroup(form: HTMLFormElement): FieldGroup {
  const owner = (field: Element) => (field as Partial<HTMLInputElement>).form ?? form;
  const inside = fieldsWithin(form).filter((field) => owner(field) === form);
  const elsewhere = [...form.elements].filter(
    (element): element is FieldElement => isField(element) && !inside.includes(element),
  );
  return { container: form, fields: [...inside, ...elsewhere] };
}

/**
 * Groups fields of a page without form elements. Climbs until the container has a button that names
 * an action, or a button of its own next to a lone field, such as a search box. The container then
 * grows for as long as this adds fields and no further button.
 */
function looseGroup(field: FieldElement, readAction: ReadAction): FieldGroup {
  let group: FieldGroup = { container: field, fields: [field] };
  /** Smallest container with another field, in case no button turns up. */
  let withOthers: FieldGroup | undefined;
  let found: FieldGroup | undefined;
  let buttons = 0;
  for (
    let parent = composedParent(field);
    parent !== null && parent !== document.documentElement;
    parent = composedParent(parent)
  ) {
    // Fields of a real form belong to that form.
    const fields = fieldsWithin(parent).filter((it) => composedClosest(it, "form") === null);
    const named = composedQuery(parent, BUTTONS)
      .map(buttonText)
      .filter((text) => text !== undefined);
    const forms = composedQuery(parent, "form").length;
    if (fields.length > MAX_FIELDS) break;
    if (found !== undefined) {
      if (forms > 0 || named.length > buttons) break;
      if (fields.length > found.fields.length) found = { container: parent, fields };
      continue;
    }
    group = { container: parent, fields };
    if (fields.length > 1) withOthers ??= group;
    const [only] = fields;
    // A lone button beside a password usually reveals it. Beside another field it sends the field.
    const isOwnButton =
      named.length > 0 && fields.length === 1 && only !== undefined && !isPasswordInput(only);
    if (isOwnButton || named.some((text) => readAction(text) !== undefined)) {
      found = group;
      buttons = named.length;
    }
  }
  return found ?? withOthers ?? group;
}

export function groupOf(field: FieldElement, readAction: ReadAction): FieldGroup {
  const form =
    (field as Partial<HTMLInputElement>).form ??
    (composedClosest(field, "form") as HTMLFormElement | null);
  return form === null ? looseGroup(field, readAction) : formGroup(form);
}

const isCodeBox = (field: FieldElement): boolean =>
  field instanceof HTMLInputElement &&
  field.maxLength === 1 &&
  ["text", "tel", "number", "password"].includes(field.type);

/** Runs of 4 to 8 neighboring fields for one character each, which together take one code. */
export function splitCodes(fields: readonly FieldElement[]): FieldElement[][] {
  const runs: FieldElement[][] = [[]];
  for (const field of fields) {
    if (isCodeBox(field)) runs.at(-1)?.push(field);
    else runs.push([]);
  }
  return runs.filter(({ length }) => length >= 4 && length <= 8);
}
