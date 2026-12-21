import type { Part } from "@/src/protocol/kinds.ts";
import type { FormField } from "./form.ts";
import { readField } from "./signals.ts";

// Fields that the user added to an item. They have no kind, so they go to the field of the form
// with exactly the same name, id or label. Runs in the page and in the background, so that both
// sides compare the same text.

/** Letters and digits without accents, in lower case. */
export const normalizeName = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The part of an item for a custom field, or `null` when its name has no letters or digits. */
export function customPart(name: string): Part | null {
  const text = normalizeName(name).slice(0, 64).trim();
  return text === "" ? null : `custom:${text}`;
}

/** The only field of a form that has the name of a custom field. */
export function matchCustom(entries: readonly FormField[], part: Part): FormField | undefined {
  const [found, ...others] = entries.filter(({ element, classification }) => {
    const { name, id, label, ariaLabel } = readField(element);
    return (
      classification.veto === null &&
      [name, id, label, ariaLabel].some((it) => it !== undefined && customPart(it) === part)
    );
  });
  return others.length === 0 ? found : undefined;
}
