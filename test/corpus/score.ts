import type { FieldKind, FormIntent } from "../../src/protocol/kinds.ts";
import type { CorpusEntry } from "./check.ts";

/** What the engine made of one field. */
export interface FieldResult {
  /** The selector from the expectations, or a description when no selector fits. */
  readonly selector: string;
  /** Whether the expectations list the field. */
  readonly expected: boolean;
  readonly kind: FieldKind | null;
  readonly intent: FormIntent | null;
  readonly veto: string | null;
  readonly score: number;
  readonly signals: readonly {
    readonly signal: string;
    readonly kind: FieldKind;
    readonly weight: number;
  }[];
}
export interface PageResult {
  readonly fields: readonly FieldResult[];
  /** Milliseconds to read each form once, with a warm lexicon. */
  readonly timings: readonly number[];
}

/** Limits of the accuracy gate. */
export const THRESHOLDS = {
  overall: { precision: 0.995, recall: 0.98 },
  language: { precision: 0.97, recall: 0.93 },
} as const;

export interface Score {
  /** Fields with the right kind. */
  readonly correct: number;
  /** Fields that got a kind, right or wrong. */
  readonly classified: number;
  /** Fields that should have one. */
  readonly fillable: number;
  readonly precision: number;
  readonly recall: number;
}
export interface Mistake {
  readonly fixture: string;
  readonly expected: string;
  readonly result: FieldResult;
}
export interface CorpusScore {
  readonly overall: Score;
  readonly languages: Readonly<Record<string, Score>>;
  readonly categories: Readonly<Record<string, Score>>;
  /** Fixtures in which every form has the expected intent. */
  readonly intents: { readonly correct: number; readonly total: number };
  readonly mistakes: readonly Mistake[];
  readonly intentMistakes: readonly { fixture: string; expected: string; actual: string }[];
  /** Fields that must stay empty but got a kind. */
  readonly unsafe: number;
  /** Fields that the expectations do not mention, or mention without being there. */
  readonly errors: readonly string[];
}

const ratio = (part: number, whole: number) => (whole === 0 ? 1 : part / whole);

export function scoreCorpus(
  pages: readonly { readonly entry: CorpusEntry; readonly result: PageResult }[],
): CorpusScore {
  const errors: string[] = [];
  const mistakes: Mistake[] = [];
  const intentMistakes: { fixture: string; expected: string; actual: string }[] = [];
  const rows = pages.flatMap(({ entry, result }) => {
    const { id, lang, expect } = entry.fixture;
    for (const field of result.fields) {
      if (!field.expected) errors.push(`${id}: ${field.selector} is missing from the expectations`);
    }
    let wrongIntent = false;
    const fields = Object.entries(expect.fields).flatMap(([selector, wanted]) => {
      const field = result.fields.find((it) => it.selector === selector);
      if (field === undefined) {
        errors.push(`${id}: ${selector} is not on the page`);
        return [];
      }
      const expected = wanted === "mustNotFill" ? null : wanted;
      if (field.kind !== expected) mistakes.push({ fixture: id, expected: wanted, result: field });
      const intent = expect.otherForms?.[selector] ?? expect.intent;
      if (expected !== null && field.intent !== intent && !wrongIntent) {
        wrongIntent = true;
        intentMistakes.push({ fixture: id, expected: `${intent}`, actual: `${field.intent}` });
      }
      return [{ lang, category: entry.category, expected, actual: field.kind }];
    });
    return fields;
  });

  const score = (selected: typeof rows): Score => {
    const correct = selected.filter((it) => it.actual !== null && it.actual === it.expected).length;
    const classified = selected.filter((it) => it.actual !== null).length;
    const fillable = selected.filter((it) => it.expected !== null).length;
    return {
      ...{ correct, classified, fillable },
      precision: ratio(correct, classified),
      recall: ratio(correct, fillable),
    };
  };
  const scoreBy = (key: "lang" | "category") =>
    Object.fromEntries(
      [...new Set(rows.map((row) => row[key]))]
        .sort()
        .map((name) => [name, score(rows.filter((row) => row[key] === name))]),
    );
  return {
    overall: score(rows),
    languages: scoreBy("lang"),
    categories: scoreBy("category"),
    intents: { correct: pages.length - intentMistakes.length, total: pages.length },
    ...{ mistakes, intentMistakes, errors },
    unsafe: rows.filter((it) => it.expected === null && it.actual !== null).length,
  };
}

/** Never acceptable, however far the accuracy is from its goal. */
export const safetyFailures = ({ unsafe, errors }: CorpusScore): string[] => [
  ...errors,
  ...(unsafe > 0 ? [`${unsafe} fields that must stay empty were classified`] : []),
];

/**
 * Why a corpus score is not good enough for a release. The holdout only has to reach the overall
 * limits. It has only a few fields per language, so one or two of them would decide.
 */
export function gateFailures(result: CorpusScore, isHoldout = false): string[] {
  const { overall, languages } = result;
  const check = (
    name: string,
    { precision, recall }: Score,
    limit: { readonly precision: number; readonly recall: number },
  ) => [
    ...(precision < limit.precision
      ? [`${name}: precision ${precision.toFixed(4)} is below ${limit.precision}`]
      : []),
    ...(recall < limit.recall
      ? [`${name}: recall ${recall.toFixed(4)} is below ${limit.recall}`]
      : []),
  ];
  return [
    ...safetyFailures(result),
    ...check("overall", overall, THRESHOLDS.overall),
    ...(isHoldout
      ? []
      : Object.entries(languages).flatMap(([name, it]) => check(name, it, THRESHOLDS.language))),
  ];
}
