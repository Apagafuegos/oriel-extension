import type { FieldKind } from "@/src/protocol/kinds.ts";

// Writes card values the way a field asks for them. Pure functions that run in the background.

/** What a page says about the format it wants. */
export interface FieldFormat {
  /** Type, placeholder, pattern and label of the field, in this order. */
  readonly hint?: string;
  readonly maxlength?: number;
}
export interface Expiry {
  /** 1 to 12 */
  readonly month: number;
  /** Four digits */
  readonly year: number;
}

const expiry = (month: string, year: string): Expiry | null => {
  const [m, y] = [Number(month), Number(year)];
  return m >= 1 && m <= 12 ? { month: m, year: y < 100 ? 2000 + y : y } : null;
};

/** Reads `12/30`, `12/2030`, `2030-12`, `1230` and `122030`. */
export function parseExpiry(text: string): Expiry | null {
  const [, yearFirst, monthAfter] = /^\s*(\d{4})\s*[-/. ]\s*(\d{1,2})\s*$/.exec(text) ?? [];
  if (yearFirst !== undefined && monthAfter !== undefined) return expiry(monthAfter, yearFirst);
  const [, month, year] =
    /^\s*(\d{1,2})\s*[-/. ]\s*(\d{4}|\d{2})\s*$/.exec(text) ??
    /^\s*(\d{2})(\d{4}|\d{2})\s*$/.exec(text) ??
    [];
  return month !== undefined && year !== undefined ? expiry(month, year) : null;
}

/** Letters for the year in the lexicon languages: year, año or anno, Jahr or jaar, rok, год. */
const YEAR = "Y{4}|A{4}|J{4}|R{4}|Г{4}|年{4}|Y{2}|A{2}|J{2}|R{2}|Г{2}|年{2}";
/** Turkish writes `AA/YY` for month and year, so an `AA` in front of `YY` is the month. */
const MONTH = "M{2}|М{2}|月{2}|A{2}(?=\\W*Y{2})";
const GAP = "(\\s*[-/.]\\s*|\\s*)";
const MONTH_FIRST = new RegExp(`(?<!\\p{L})(${MONTH})${GAP}(${YEAR})(?!\\p{L})`, "iu");
const YEAR_FIRST = new RegExp(`(?<!\\p{L})(${YEAR})${GAP}(${MONTH})(?!\\p{L})`, "iu");
/** A pattern such as `\d{4}` or `20[0-9]{2}`, which wants a year with four digits. */
const LONG_YEAR = /(?:\\d|\[0-9\])\{4\}|20(?:\\d|\[0-9\])\{2\}/;

const twoDigits = (value: number) => String(value % 100).padStart(2, "0");

export function formatExpiry(
  { month, year }: Expiry,
  { hint = "", maxlength }: FieldFormat,
): string {
  const m = twoDigits(month);
  // The only format of `<input type="month">`, whatever it looks like.
  if (/^month(?: |$)/.test(hint)) return `${year}-${m}`;
  const long = String(year);
  const short = twoDigits(year);
  const yearLike = (template = "") => (template.length === 4 ? long : short);

  const [, , gap = "", template] = MONTH_FIRST.exec(hint) ?? [];
  const [, firstTemplate, secondGap = ""] = YEAR_FIRST.exec(hint) ?? [];
  const asHinted =
    template !== undefined
      ? `${m}${gap}${yearLike(template)}`
      : firstTemplate !== undefined
        ? `${yearLike(firstTemplate)}${secondGap}${m}`
        : LONG_YEAR.test(hint)
          ? `${m}/${long}`
          : undefined;
  const fits = (text: string) => maxlength === undefined || text.length <= maxlength;
  const candidates = [asHinted, asHinted?.replace(/\s/g, "")];
  const byLength =
    maxlength === 7 ? `${m}/${long}` : maxlength === 6 ? `${m}${long}` : `${m}/${short}`;
  return (
    [...candidates, byLength, `${m}/${short}`].find((it) => it !== undefined && fits(it)) ??
    `${m}${short}`
  );
}

export function formatYear(year: number, { hint = "", maxlength }: FieldFormat): string {
  const isShort =
    maxlength !== undefined
      ? maxlength < 4
      : /(?<!\p{L})(?:YY|AA|JJ|RR|ГГ)(?!\p{L})/iu.test(hint) && !LONG_YEAR.test(hint);
  return isShort ? twoDigits(year) : String(year);
}

export const formatMonth = (month: number, { hint = "", maxlength }: FieldFormat): string =>
  maxlength === 1 || /(?<!\p{L})M(?!\p{L})/u.test(hint) ? String(month) : twoDigits(month);

/** A card as the vault has it. */
export interface Card {
  readonly cardholder?: string;
  readonly number?: string;
  readonly expiry?: Expiry;
  readonly cvv?: string;
}

/** The parts of a card, before a field asks for a format. */
export function cardValues({ cardholder, number, expiry, cvv }: Card): Map<FieldKind, string> {
  const all: readonly (readonly [FieldKind, string | undefined])[] = [
    ["cardholder", cardholder],
    ["cardNumber", number?.replace(/[\s-]/g, "")],
    ["cardExpMonth", expiry && String(expiry.month)],
    ["cardExpYear", expiry && String(expiry.year)],
    ["cardExpCombined", expiry && `${expiry.month}/${expiry.year}`],
    ["cardCvv", cvv],
  ];
  return new Map(all.flatMap(([kind, value]) => (value ? [[kind, value] as const] : [])));
}
