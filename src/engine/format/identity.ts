import type { FieldKind } from "@/src/protocol/kinds.ts";
import type { FieldFormat } from "./card.ts";

// Writes names and addresses the way a field asks for them. Runs in the background.

export interface PersonName {
  readonly givenName: string;
  readonly familyName: string;
}

/** Words that belong to the family name after them. */
const PARTICLES = new Set([
  ...["van", "von", "der", "den", "de", "del", "della", "di", "da", "dos", "das", "do", "du"],
  ...["la", "le", "las", "los", "ter", "ten", "zu", "zur", "af", "av", "bin", "al", "el"],
]);
/** Korean, Chinese and Japanese names are written without a space, the family name first. */
const CJK = /^[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]{2,4}$/;

/** Divides a full name. A single word counts as the given name. */
export function splitName(fullName: string): PersonName {
  const text = fullName.trim().replace(/\s+/g, " ");
  const [before, after] = text.split(/\s*,\s*/, 2);
  if (after) return { givenName: after, familyName: before ?? "" };
  if (CJK.test(text)) return { givenName: text.slice(1), familyName: text.slice(0, 1) };
  const words = text.split(" ");
  if (words.length < 2) return { givenName: text, familyName: "" };
  let start = words.length - 1;
  while (start > 1 && PARTICLES.has((words[start - 1] ?? "").toLowerCase())) start--;
  return {
    givenName: words.slice(0, start).join(" "),
    familyName: words.slice(start).join(" "),
  };
}

export const joinName = ({ givenName, familyName }: PersonName): string =>
  CJK.test(familyName + givenName)
    ? familyName + givenName
    : [givenName, familyName].filter(Boolean).join(" ");

/** An identity as the vault has it. */
export interface Identity
  extends Partial<
    Record<Exclude<FieldKind, "username" | `card${string}` | `${string}Password`>, string>
  > {}

/** Fills in the kinds of name that the identity does not have itself. */
export function identityValues(identity: Identity): Map<FieldKind, string> {
  const { fullName, givenName, familyName } = identity;
  const own = { givenName: givenName ?? "", familyName: familyName ?? "" };
  const split = givenName || familyName ? own : fullName ? splitName(fullName) : own;
  const all = { ...identity, ...split, fullName: fullName || joinName(split) };
  return new Map(
    Object.entries(all).flatMap(([kind, value]) =>
      value ? [[kind as FieldKind, value] as const] : [],
    ),
  );
}

/** Lists take a code and find its name themselves. Text fields want a name, unless too short. */
export function formatCountry(value: string, { maxlength, hint = "" }: FieldFormat): string {
  if (!/^[a-z]{2}$/i.test(value)) return value;
  const code = value.toUpperCase();
  if (hint.startsWith("select") || (maxlength !== undefined && maxlength < 4)) return code;
  return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
}

/** Without separators where these would not fit. */
export function formatPhone(value: string, { maxlength }: FieldFormat): string {
  if (maxlength === undefined || value.length <= maxlength) return value;
  const compact = value.replace(/[^\d+]/g, "");
  return compact.length <= maxlength ? compact : compact.replace(/^\+/, "");
}
