import type { FieldKind } from "@/src/protocol/kinds.ts";
import type { SiteRules } from "@/src/protocol/messages.ts";
import type { FieldElement } from "./dom.ts";

// Corrections that the background sent for this page. They change what a field is taken for and
// how it is filled. Whether it may get a value is decided elsewhere, as for every other field.

let current: SiteRules = { fields: [] };

export const siteRules = (): SiteRules => current;
export function setSiteRules(rules: SiteRules): void {
  current = rules;
}

/** What a rule says about a field: a kind, `null` to keep it empty, or nothing. */
export const ruleFor = (field: FieldElement): FieldKind | null | undefined =>
  current.fields.find(({ selector }) => {
    try {
      return field.matches(selector);
    } catch {
      return false;
    }
  })?.kind;

/** A selector that finds only this field, also on a later visit. */
export function selectorOf(field: FieldElement): string | undefined {
  const root = field.getRootNode() as Document | ShadowRoot;
  return ["name", "id", "aria-label", "placeholder"]
    .map((name) => `${field.localName}[${name}=${CSS.escape(field.getAttribute(name) ?? "")}]`)
    .find((it) => !it.endsWith("=]") && root.querySelectorAll(it).length === 1);
}
