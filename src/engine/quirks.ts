import type { FieldKind } from "@/src/protocol/kinds.ts";
import type { SiteRules } from "@/src/protocol/messages.ts";

// Turns the reviewed quirks of `oriel-design` into rules for one page. A quirk is data: it can name
// fields, a way to fill and a button, and has no words for anything that decides whether a value
// may be released. Runs in the background.

/** One entry as `quirks.schema.json` describes it. */
export interface Quirk {
  readonly id: string;
  /** A host. Covers its subdomains. */
  readonly site: string;
  /** Matched against the path from its start. */
  readonly path?: string;
  readonly fields?: readonly { readonly selector: string; readonly kind: FieldKind }[];
  readonly ignore?: readonly string[];
  readonly strategy?: NonNullable<SiteRules["strategy"]>;
  readonly events?: NonNullable<SiteRules["events"]>;
  readonly submit?: string;
  readonly step?: "identifier" | "password" | "totp";
  readonly fixture: string;
  readonly issue: string;
}

export interface QuirkResult {
  readonly rules: SiteRules;
  /** The only step that the page asks for, whatever else it shows. */
  readonly step?: NonNullable<Quirk["step"]>;
}

const isOn = (site: string, host: string) => host === site || host.endsWith(`.${site}`);

function hasPath(pattern: string | undefined, path: string): boolean {
  if (pattern === undefined) return true;
  try {
    // `oriel-design` checks that no pattern can take long.
    return new RegExp(pattern, "u").test(path);
  } catch {
    return false;
  }
}

/** All quirks for a page together. The more specific site wins, and then the earlier entry. */
export function resolveQuirks(quirks: readonly Quirk[], host: string, path: string): QuirkResult {
  const matching = quirks
    .filter((it) => isOn(it.site, host) && hasPath(it.path, path))
    .sort((a, b) => b.site.length - a.site.length);
  const first = <K extends "strategy" | "events" | "submit" | "step">(key: K) => {
    const value = matching.find((it) => it[key] !== undefined)?.[key];
    return value === undefined ? {} : { [key]: value };
  };
  return {
    rules: {
      fields: matching.flatMap(({ ignore = [], fields = [] }) => [
        ...ignore.map((selector) => ({ selector, kind: null })),
        ...fields.map(({ selector, kind }) => ({ selector, kind })),
      ]),
      ...first("strategy"),
      ...first("events"),
      ...first("submit"),
    },
    ...first("step"),
  };
}
