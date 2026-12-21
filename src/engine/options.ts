import type { FieldKind } from "@/src/protocol/kinds.ts";

// Finds the option of a list that stands for a saved value.

/** The lexicon languages. Lists often use another one than the page says. */
const LOCALES = ["en", "es", "fr", "pt", "it", "de", "nl", "pl", "ru", "tr", "ja", "zh", "ko"];

const normalize = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Names by month, from the browser, so that no table has to be shipped. */
let monthNames: ReadonlyMap<string, number> | undefined;
function months(): ReadonlyMap<string, number> {
  if (monthNames !== undefined) return monthNames;
  const names = new Map<string, number>();
  for (const locale of [...LOCALES, document.documentElement.lang].filter(Boolean)) {
    // `day` gives the form that Slavic languages use inside a date.
    for (const options of [
      { month: "long" },
      { month: "short" },
      { month: "long", day: "numeric" },
    ] as const) {
      let format: Intl.DateTimeFormat;
      try {
        format = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
      } catch {
        // The page made up its language.
        continue;
      }
      for (let month = 1; month <= 12; month++) {
        const part = format
          .formatToParts(Date.UTC(2024, month - 1, 1))
          .find(({ type }) => type === "month");
        const name = normalize(part?.value ?? "");
        // Japanese "1月" is a number, and is read as one.
        if (/^\p{L}/u.test(name)) names.set(name, month);
      }
    }
  }
  monthNames = names;
  return names;
}

/** The month that a text such as "March", "03 - Mar" or "3月" means. */
function monthOf(text: string): number | undefined {
  const words = normalize(text).split(" ");
  for (const word of words) {
    const month = months().get(word);
    if (month !== undefined) return month;
  }
  const number = Number(/^\d{1,2}(?=\D|$)/.exec(words[0] ?? "")?.[0]);
  return number >= 1 && number <= 12 ? number : undefined;
}

function yearOf(text: string): number | undefined {
  const digits = /(?:^|\D)(\d{4}|\d{2})(?:\D|$)/.exec(text)?.[1];
  return digits === undefined ? undefined : Number(digits) % 100;
}

/** A country code together with its names, or just the text when it is no code. */
function countryNames(value: string): string[] {
  if (!/^[a-z]{2}$/i.test(value)) return [normalize(value)];
  const code = value.toUpperCase();
  const names = [...LOCALES, document.documentElement.lang].filter(Boolean).map((locale) => {
    try {
      return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? "";
    } catch {
      return "";
    }
  });
  return [value, ...names].map(normalize).filter(Boolean);
}

/**
 * The only option that fits, or `null` when none or several do. Months are read from the visible
 * text first, because their values may count from 0.
 */
export function chooseOption(
  { options }: HTMLSelectElement,
  value: string,
  kind: FieldKind,
): HTMLOptionElement | null {
  const usable = [...options].filter(
    (option) =>
      !option.disabled && !(option.parentElement as Partial<HTMLOptGroupElement>).disabled,
  );
  const unique = (matches: readonly HTMLOptionElement[]) => (matches.length === 1 ? matches : []);
  const by = (test: (option: HTMLOptionElement) => boolean) => unique(usable.filter(test));
  const parsed = (parse: (text: string) => number | undefined) => {
    const wanted = parse(value);
    if (wanted === undefined) return [];
    const texts = by((option) => parse(option.text) === wanted);
    const hasTexts = usable.some((option) => parse(option.text) !== undefined);
    return hasTexts ? texts : by((option) => parse(option.value) === wanted);
  };

  if (kind === "cardExpMonth") return parsed(monthOf)[0] ?? null;
  if (kind === "cardExpYear") return parsed(yearOf)[0] ?? null;
  const wanted = kind === "country" ? countryNames(value) : [normalize(value)];
  const steps = [
    (option: HTMLOptionElement) => option.value === value,
    (option: HTMLOptionElement) => wanted.includes(normalize(option.text)),
    (option: HTMLOptionElement) => wanted.includes(normalize(option.value)),
  ];
  for (const step of steps) {
    const matches = usable.filter(step);
    if (matches.length > 0) return unique(matches)[0] ?? null;
  }
  return null;
}
