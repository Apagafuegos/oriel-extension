import type { FieldKind, FormIntent } from "@/src/protocol/kinds.ts";
import type { Classification, Classifier, FieldInput } from "./classify.ts";
import { type FieldElement, isPasswordInput } from "./dom.ts";
import { type FieldGroup, groupOf, splitCodes, submitButtonOf } from "./group.ts";
import { intentOf } from "./intent.ts";
import { ruleFor } from "./overrides.ts";
import { buttonText, nearbyText, openingText, precedingHeading, readField } from "./signals.ts";
import { isRendered } from "./visibility.ts";

export interface FormField {
  readonly element: FieldElement;
  /** What to fill here, or `null` for vetoed, unknown, hidden, disabled and read-only fields. */
  readonly kind: FieldKind | null;
  readonly classification: Classification;
  /** Position in a code that is split into one box per character. */
  readonly codeIndex?: number;
}

export interface Form extends FieldGroup {
  readonly intent: FormIntent | null;
  readonly entries: readonly FormField[];
}

/** Classifies all fields of the form around `field`. Reads the page and changes nothing. */
export function readForm(field: FieldElement, classifier: Classifier): Form {
  const group = groupOf(field, classifier.actionIn);
  const rendered = new Set(group.fields.filter(isRendered));
  // A field the user cannot see must not influence how the others are understood.
  const visible = group.fields.filter((it) => rendered.has(it));
  const passwords = visible.filter(isPasswordInput);

  const button = submitButtonOf({ ...group, fields: visible }, classifier.actionIn);
  const submit = button === undefined ? undefined : buttonText(button);
  const opening = openingText(group.container, visible[0]);
  const heading =
    classifier.actionIn(opening) === undefined ? precedingHeading(group.container) : undefined;
  const text = [heading, opening].filter((it) => it !== undefined).join(" ");
  const submitAction = classifier.actionIn(submit);
  const action =
    submitAction === undefined || submitAction === "next"
      ? (classifier.actionIn(text) ?? submitAction)
      : submitAction;

  const codeIndex = new Map(
    splitCodes(visible).flatMap((run) => run.map((it, index) => [it, index] as const)),
  );
  const entries = group.fields.map((element): FormField => {
    const passwordIndex = passwords.indexOf(element);
    const next = visible[visible.indexOf(element) + 1];
    const input: FieldInput = {
      ...readField(element),
      visible: rendered.has(element),
      form: {
        ...(text === "" ? {} : { text }),
        ...(submit === undefined ? {} : { submit }),
        passwordFieldCount: passwords.length,
        ...(passwordIndex < 0 ? {} : { passwordIndex }),
        precedesPassword: rendered.has(element) && next !== undefined && isPasswordInput(next),
      },
    };
    let classification = classifier.classify(input);
    if (classification.kind === null && classification.veto === null) {
      // The walk around a field is the most expensive signal, so only unresolved fields need it.
      const nearby = nearbyText(element);
      if (nearby !== undefined) {
        classification = classifier.classify({ ...input, nearbyText: nearby });
      }
    }
    const usable = input.disabled !== true && input.readonly !== true;
    const rule = ruleFor(element);
    if (rule === null) classification = { ...classification, kind: null, veto: "decoy" };
    else if (rule !== undefined && usable && rendered.has(element)) {
      const corrected = { ...classification, kind: rule, veto: null, ambiguous: false };
      return { element, kind: rule, classification: corrected };
    }
    const index = codeIndex.get(element);
    if (index !== undefined && usable && classification.veto === null) {
      return { element, kind: "totp", classification, codeIndex: index };
    }
    return { element, kind: usable ? classification.kind : null, classification };
  });
  // Sites mark the repetition as a new password as well, because there is no other token for it.
  const first = entries.findIndex(({ kind }) => kind === "newPassword");
  for (const [index, it] of entries.entries()) {
    if (first < 0 || index <= first) continue;
    if (it.kind !== "newPassword" && it.kind !== "confirmPassword") continue;
    const { classification } = it;
    // What made it uncertain may be that its own words already say so.
    const isNamed = classification.signals.some(({ kind }) => kind === "confirmPassword");
    entries[index] = {
      ...{ ...it, kind: "confirmPassword" },
      classification: { ...classification, ambiguous: classification.ambiguous && !isNamed },
    };
  }
  const kinds = entries.flatMap(({ kind }) => (kind === null ? [] : [kind]));
  return { ...group, entries, intent: intentOf(kinds, action) };
}

/** Why a field was or was not recognized. For tests and the "why not?" view, without any values. */
export function explain(field: FieldElement, classifier: Classifier) {
  const form = readForm(field, classifier);
  const entry = form.entries.find(({ element }) => element === field);
  return entry === undefined
    ? null
    : { intent: form.intent, kind: entry.kind, ...explanation(entry.classification) };
}
const explanation = ({ score, veto, ambiguous, signals }: Classification) => ({
  ...{ score, veto, ambiguous, signals },
});
