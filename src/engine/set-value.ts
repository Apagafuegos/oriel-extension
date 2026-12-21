import type { Part, SkipReason } from "@/src/protocol/kinds.ts";
import type { FieldElement } from "./dom.ts";
import { chooseOption } from "./options.ts";
import { siteRules } from "./overrides.ts";
import { nextFrame } from "./visibility.ts";

// Puts a value into a field so that the page's own code notices. Checks whether it stayed there,
// and tries harder if not. Values are never logged, and results say only whether it worked.

type TextControl = HTMLInputElement | HTMLTextAreaElement;

/** Kinds that must arrive character by character as they are saved. */
const EXACT: readonly Part[] = [
  ...(["username", "email", "currentPassword", "newPassword", "confirmPassword"] as const),
  ...(["apiKey", "apiSecret"] as const),
];

/**
 * Sets the value like a browser would. Frameworks such as React put their own `value` property on
 * an input to recognize changes. Going around it leaves their record outdated, so they see the
 * following event as a real change.
 */
function setNative(field: TextControl | HTMLSelectElement, value: string): void {
  const { prototype } =
    field instanceof HTMLInputElement
      ? HTMLInputElement
      : field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement
        : HTMLSelectElement;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, value);
}

const isTextControl = (field: FieldElement): field is TextControl =>
  field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;

const readValue = (field: FieldElement): string =>
  isTextControl(field) || field instanceof HTMLSelectElement
    ? field.value
    : // Editors end their content with a line break.
      field.textContent.replace(/\u00a0/g, " ").trim();

const withoutFormat = (value: string) => value.replace(/[\s\-./()]/g, "").toLowerCase();

/** Whether the field holds the value. Sites may format numbers, but not credentials. */
const holds = (field: FieldElement, value: string, kind: Part): boolean => {
  const actual = readValue(field);
  return (
    actual === value ||
    (!EXACT.includes(kind) &&
      !kind.startsWith("custom:") &&
      withoutFormat(actual) === withoutFormat(value))
  );
};

function fireInput(field: FieldElement, inputType: string, data: string | null): void {
  field.dispatchEvent(
    // `composed` lets the event leave the shadow root of a component.
    new InputEvent("input", { bubbles: true, composed: true, inputType, data }),
  );
}
const fireChange = (field: FieldElement) =>
  field.dispatchEvent(new Event("change", { bubbles: true }));

/** Pages react at once, in a microtask, or with their next rendering. */
async function settle(): Promise<void> {
  await Promise.resolve();
  await nextFrame();
}

function focus(field: FieldElement): void {
  if ((field.getRootNode() as Document | ShadowRoot).activeElement !== field) {
    field.focus({ preventScroll: true });
  }
}

/** Leaves the field, because some forms take a value over only then. */
function blur(field: FieldElement): void {
  let isReported = false;
  const report = () => {
    isReported = true;
  };
  field.addEventListener("blur", report, { once: true });
  field.blur();
  field.removeEventListener("blur", report);
  // Without focus on the window, for example while the popup is open, the browser stays silent.
  if (isReported) return;
  field.dispatchEvent(new FocusEvent("blur", { composed: true }));
  field.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
}

function selectAll(field: FieldElement): void {
  if (isTextControl(field)) field.select();
  else {
    const selection = getSelection();
    const range = document.createRange();
    range.selectNodeContents(field);
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
}

type Strategy = (field: FieldElement, value: string) => void;

const native: Strategy = (field, value) => {
  if (isTextControl(field)) setNative(field, value);
  else field.textContent = value;
  fireInput(field, "insertReplacementText", value);
  fireChange(field);
};

/** The only way for an extension to cause trusted input events. Deprecated, but without successor. */
const insertText: Strategy = (field, value) => {
  selectAll(field);
  document.execCommand("insertText", false, value);
  fireChange(field);
};

/** For inputs that format or move on with every character. */
const keystrokes: Strategy = (field, value) => {
  if (!isTextControl(field)) return;
  setNative(field, "");
  fireInput(field, "deleteContentBackward", null);
  for (const character of value) type(field, character);
  fireChange(field);
};
function type(field: TextControl, character: string): void {
  const init = { bubbles: true, composed: true, cancelable: true };
  field.dispatchEvent(new KeyboardEvent("keydown", { ...init, key: character }));
  field.dispatchEvent(
    new InputEvent("beforeinput", { ...init, inputType: "insertText", data: character }),
  );
  // A mask may already have added a separator to what is there.
  setNative(field, field.value + character);
  fireInput(field, "insertText", character);
  field.dispatchEvent(new KeyboardEvent("keyup", { ...init, key: character }));
}

function fillSelect(field: HTMLSelectElement, value: string, kind: Part): SkipReason | null {
  const option = chooseOption(field, value, kind);
  if (option === null) return "NoUniqueOption";
  // By index, since two options may have the same value.
  const { prototype } = HTMLSelectElement;
  Object.getOwnPropertyDescriptor(prototype, "selectedIndex")?.set?.call(field, option.index);
  field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  fireChange(field);
  return null;
}

const isTooLong = (field: FieldElement, value: string) =>
  isTextControl(field) && field.maxLength >= 0 && value.length > field.maxLength;

/** An editor keeps its own model and would undo or ignore a direct change. */
const strategiesFor = (field: FieldElement): readonly Strategy[] => {
  if (!isTextControl(field)) return [insertText, native];
  const { strategy } = siteRules();
  const preferred = { native, insertText, keystroke: keystrokes }[strategy ?? "native"];
  return [...new Set([preferred, native, insertText, keystrokes])];
};

/** Some sites react only to certain events, whatever else happened. */
function fireExtra(field: FieldElement): void {
  for (const type of siteRules().events ?? []) {
    const Kind = type.startsWith("key") ? KeyboardEvent : Event;
    field.dispatchEvent(new Kind(type, { bubbles: true, composed: true }));
  }
}

export interface Write {
  readonly field: FieldElement;
  readonly value: string;
  readonly kind: Part;
}
/** Decides right before a field is changed whether that is still allowed. */
export type Gate = (field: FieldElement) => Promise<SkipReason | null>;

/** The first attempt, which is enough on most pages. Leaves the result to be checked. */
function attempt({ field, value, kind }: Write): SkipReason | null {
  if (isTooLong(field, value)) return "TooLong";
  focus(field);
  const reason = field instanceof HTMLSelectElement ? fillSelect(field, value, kind) : null;
  if (!(field instanceof HTMLSelectElement)) strategiesFor(field)[0]?.(field, value);
  fireExtra(field);
  blur(field);
  return reason;
}

/** Checks a field after the page had time to react, and goes through the other strategies. */
async function insist({ field, value, kind }: Write, gate: Gate): Promise<SkipReason | null> {
  if (!field.isConnected) return "FieldGone";
  if (field instanceof HTMLSelectElement) {
    const chosen = field.selectedOptions[0];
    return chosen !== undefined && chosen === chooseOption(field, value, kind)
      ? null
      : "ValueRejected";
  }
  if (holds(field, value, kind)) return null;
  for (const strategy of strategiesFor(field).slice(1)) {
    const reason = await gate(field);
    if (reason !== null) return reason;
    focus(field);
    strategy(field, value);
    // Some forms validate or restore when the field is left, so the result counts only after that.
    blur(field);
    await settle();
    if (!field.isConnected) return "FieldGone";
    if (holds(field, value, kind)) return null;
  }
  return "ValueRejected";
}

/**
 * Fills several fields and returns for each why it failed, or `null`. All of them get their value
 * at once, and only then is there a pause to see how the page reacts.
 */
export async function setValues(
  writes: readonly Write[],
  gate: Gate,
): Promise<(SkipReason | null)[]> {
  const results: (SkipReason | null)[] = [];
  for (const write of writes) results.push((await gate(write.field)) ?? attempt(write));
  await settle();
  for (const [index, write] of writes.entries()) {
    if (results[index] === null) results[index] = await insist(write, gate);
  }
  return results;
}

/** Fills a code with one box per character. Pages move the focus themselves, so every box is set. */
export async function setSplitCode(
  boxes: readonly HTMLInputElement[],
  code: string,
): Promise<SkipReason | null> {
  const characters = [...code.replace(/\s/g, "")];
  if (characters.length !== boxes.length) return "TooLong";
  const isFilled = () => boxes.every((box, index) => box.value === characters[index]);
  for (const strategy of [native, keystrokes, insertText]) {
    for (const [index, box] of boxes.entries()) {
      // Submitting after the last digit is common and removes the boxes.
      if (!box.isConnected) return index === 0 ? "FieldGone" : null;
      if (box.value === characters[index]) continue;
      focus(box);
      strategy(box, characters[index] as string);
    }
    await settle();
    if (!boxes.every((box) => box.isConnected) || isFilled()) break;
  }
  const last = boxes.at(-1);
  if (last === undefined || !last.isConnected) return null;
  blur(last);
  return isFilled() ? null : "ValueRejected";
}
