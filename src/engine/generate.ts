// Makes passwords that a site accepts. Reads the `passwordrules` attribute, whose format is
// described at https://developer.apple.com/password-rules/. Runs in the background.

const range = (from: string, to: string) =>
  Array.from({ length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_, index) =>
    String.fromCharCode(from.charCodeAt(0) + index),
  ).join("");
const PRINTABLE = range("!", "~");
const CLASSES: Readonly<Record<string, string>> = {
  upper: range("A", "Z"),
  lower: range("a", "z"),
  digit: range("0", "9"),
  special: PRINTABLE.replace(/[a-zA-Z0-9]/g, ""),
  "ascii-printable": PRINTABLE,
  // More than ASCII would be allowed, but is hard to type on another device.
  unicode: PRINTABLE,
};
/** Symbols that sites rarely refuse when they say nothing about them. */
const COMMON_SYMBOLS = "!#$%&*+-=?@_";

export interface PasswordRules {
  /** At least one character of each. */
  readonly required: readonly string[];
  /** Every character that may appear, including the required ones. */
  readonly allowed: string;
  readonly minlength?: number;
  readonly maxlength?: number;
  /** How often one character may follow itself. */
  readonly maxConsecutive?: number;
}

const unique = (characters: string) => [...new Set(characters)].join("");

const DEFAULT: PasswordRules = {
  required: [CLASSES["upper"], CLASSES["lower"], CLASSES["digit"], COMMON_SYMBOLS] as string[],
  allowed: [CLASSES["upper"], CLASSES["lower"], CLASSES["digit"], COMMON_SYMBOLS].join(""),
};

/** `[...]` with any characters inside, of which `]` may only be the last, or the name of a class. */
const CLASS = /\s*(?:\[([^\]]*\]?)\]|([a-z-]+))\s*(?:,|$)/iy;

/** Characters of a list of classes, one string per entry. `null` when it cannot be read. */
function parseClasses(text: string): string[] | null {
  const classes: string[] = [];
  CLASS.lastIndex = 0;
  while (CLASS.lastIndex < text.length) {
    const [match, custom, name = ""] = CLASS.exec(text) ?? [];
    if (match === undefined) return null;
    const characters =
      custom === undefined
        ? CLASSES[name.toLowerCase()]
        : unique([...custom].filter((it) => PRINTABLE.includes(it)).join(""));
    if (characters === undefined) return null;
    if (characters !== "") classes.push(characters);
  }
  return classes;
}

/** Splits at semicolons outside brackets. */
const properties = (text: string) => text.match(/(?:\[[^\]]*\]?\]|[^;[])+/g) ?? [];

/** Reads the attribute. A property that makes no sense is ignored, like browsers do. */
export function parseRules(text: string): PasswordRules {
  const required: string[] = [];
  let allowed: string | undefined;
  const numbers: { minlength?: number; maxlength?: number; maxConsecutive?: number } = {};
  for (const property of properties(text)) {
    const [, name = "", value = ""] = /^\s*([a-z-]+)\s*:\s*(.*?)\s*$/is.exec(property) ?? [];
    const number = /^\d{1,4}$/.test(value) ? Number(value) : undefined;
    switch (name.toLowerCase()) {
      case "required": {
        // Whether one property with two classes wants both or either, a password with both is right.
        required.push(...(parseClasses(value) ?? []));
        break;
      }
      case "allowed": {
        const classes = parseClasses(value);
        if (classes !== null) allowed = unique((allowed ?? "") + classes.join(""));
        break;
      }
      case "minlength":
        // Two minimums can only both hold with the larger one.
        if (number) numbers.minlength = Math.max(numbers.minlength ?? 0, number);
        break;
      case "maxlength":
        if (number) numbers.maxlength = Math.min(numbers.maxlength ?? number, number);
        break;
      case "max-consecutive":
        if (number) numbers.maxConsecutive = Math.min(numbers.maxConsecutive ?? number, number);
        break;
    }
  }
  const classes =
    required.length === 0 && allowed === undefined
      ? DEFAULT
      : { required, allowed: unique(required.join("") + (allowed ?? "")) };
  return { ...classes, ...numbers };
}

/** What the background learned about the field. */
export interface PasswordLimits {
  readonly rules?: string;
  readonly minlength?: number;
  readonly maxlength?: number;
}

const DEFAULT_LENGTH = 20;
/** Enough against guessing offline, also when the site allows only few characters. */
const MIN_BITS = 80;
const MAX_LENGTH = 128;
const MAX_ATTEMPTS = 20_000;

/** Fills an array with random numbers, like `crypto.getRandomValues`. */
export type FillRandom = (array: Uint32Array<ArrayBuffer>) => unknown;

/** One random character per place, all equally likely. */
function randomText(characters: string, length: number, fillRandom: FillRandom): string {
  const limit = 2 ** 32 - (2 ** 32 % characters.length);
  let text = "";
  while (text.length < length) {
    for (const number of drawn(fillRandom, length)) {
      if (number < limit && text.length < length) text += characters[number % characters.length];
    }
  }
  return text;
}
function drawn(fillRandom: FillRandom, length: number): Uint32Array<ArrayBuffer> {
  const array = new Uint32Array(length);
  fillRandom(array);
  return array;
}

const longestRun = (text: string) =>
  Math.max(0, ...(text.match(/(.)\1*/g) ?? []).map(({ length }) => length));

export function satisfies(password: string, rules: PasswordRules): boolean {
  const { required, allowed, minlength = 0, maxlength = MAX_LENGTH, maxConsecutive } = rules;
  return (
    password.length >= minlength &&
    password.length <= maxlength &&
    [...password].every((it) => allowed.includes(it)) &&
    required.every((characters) => [...password].some((it) => characters.includes(it))) &&
    (maxConsecutive === undefined || longestRun(password) <= maxConsecutive)
  );
}

/** The rules of the attribute together with the limits of the field, of which the stricter count. */
export function combineLimits({ rules = "", minlength, maxlength }: PasswordLimits): PasswordRules {
  const parsed = parseRules(rules);
  const min = Math.max(parsed.minlength ?? 0, minlength ?? 0);
  const max = Math.min(parsed.maxlength ?? MAX_LENGTH, maxlength || MAX_LENGTH, MAX_LENGTH);
  return { ...parsed, minlength: min, maxlength: max };
}

/**
 * A new password, or `null` when nothing can satisfy the site. Draws whole passwords until one
 * fits, so that every acceptable password is equally likely.
 */
export function generatePassword(
  limits: PasswordLimits,
  fillRandom: FillRandom = (array) => crypto.getRandomValues(array),
): string | null {
  const rules = combineLimits(limits);
  const { allowed, minlength = 0, maxlength = MAX_LENGTH } = rules;
  if (allowed === "" || minlength > maxlength) return null;
  const forBits = Math.ceil(MIN_BITS / Math.log2(Math.max(2, allowed.length)));
  const length = Math.min(Math.max(DEFAULT_LENGTH, forBits, minlength), maxlength);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const password = randomText(allowed, length, fillRandom);
    if (satisfies(password, rules)) return password;
  }
  return null;
}
