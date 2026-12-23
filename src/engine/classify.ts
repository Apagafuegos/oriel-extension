import compact from "@oriel/autofill-lexicon/compact.json" with { type: "json" };
import {
  autocompleteKind,
  type CompactLexicon,
  decodeLexicon,
  type FieldInput,
  type Lexicon,
  normalize,
  type VetoCategory,
} from "@oriel/autofill-lexicon/reference";
import { FIELD_KINDS, type FieldKind } from "@/src/protocol/kinds.ts";

// Scores fields exactly like `classify` of the lexicon package, whose vectors decide what is right.
// This version is separate for two reasons. The reference compares every substring of a text with
// the lexicon, which takes milliseconds per field, and it does not say how it came to a result.

export type { FieldInput, VetoCategory };

type Meaning = Lexicon["keywords"] extends ReadonlyMap<string, readonly (infer M)[]> ? M : never;
type FieldMeaning = Extract<Meaning, { type: "field" }>;
type WeightName = keyof Lexicon["scoring"]["weights"];

/** When a text names several actions, the first in this order counts. */
const ACTIONS = ["changePassword", "signUp", "signIn", "next"] as const;
export type ActionName = (typeof ACTIONS)[number];

/** One reason for a score. Names what was looked at, never what it said. */
export interface Signal {
  readonly signal: WeightName;
  readonly kind: FieldKind;
  readonly weight: number;
}

export interface Classification {
  readonly kind: FieldKind | null;
  /** Score of the best kind, also when it was not accepted. 0 after a veto. */
  readonly score: number;
  readonly veto: VetoCategory | null;
  /** The runner-up is close. The field is offered on request, but never filled by a shortcut. */
  readonly ambiguous: boolean;
  readonly signals: readonly Signal[];
}

/** What a field says about itself. The text around it is weaker, and may be about something else. */
const OWN_TEXTS = ["label", "ariaLabel", "placeholder", "name", "id"] as const;
const SOURCE_GROUPS = [
  { sources: ["label"], weight: "labelStrong" },
  { sources: ["ariaLabel", "placeholder"], weight: "ariaLabelOrPlaceholderStrong" },
  { sources: ["name", "id"], weight: "nameOrIdStrong" },
  { sources: ["nearbyText"], weight: "nearbyTextStrong" },
] as const;

const CREDENTIALS: readonly FieldKind[] = ["username", "currentPassword", "newPassword", "totp"];
const PASSWORDS: readonly FieldKind[] = ["currentPassword", "newPassword", "confirmPassword"];
const IDENTIFIERS: readonly FieldKind[] = ["username", "email", "phone"];
/** Other secrets that sites conceal with `type=password`. */
const CONCEALED: readonly FieldKind[] = [
  ...(["totp", "cardNumber", "cardCvv", "nationalId", "apiKey", "apiSecret"] as const),
];
const ACTION_KINDS: Readonly<Record<ActionName, readonly FieldKind[]>> = {
  signIn: [...IDENTIFIERS, "currentPassword", "totp"],
  signUp: [...IDENTIFIERS, "newPassword", "confirmPassword"],
  changePassword: PASSWORDS,
  next: [...IDENTIFIERS, "totp"],
};

/** The character ranges that the lexicon matches without word boundaries. */
const CJK =
  /[\u1100-\u11ff\u3005-\u3007\u3040-\u30ff\u3130-\u318f\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/;
const MAX_CACHED_TEXTS = 256;

/** Which password a password field asks for: its own words first, then its place in the form. */
function passwordKind(
  { form = {} }: FieldInput,
  explicit: FieldKind | undefined,
  named: readonly FieldMeaning[],
  action: ActionName | undefined,
): FieldKind {
  if (explicit === "currentPassword") return explicit;
  const names = (kind: FieldKind) => named.some((it) => it.kind === kind);
  if (names("confirmPassword")) return "confirmPassword";
  if (names("newPassword")) return "newPassword";
  if (named.some((it) => it.existing)) return "currentPassword";

  const index = form.passwordIndex ?? 0;
  const count = Math.max(form.passwordFieldCount ?? 1, index + 1);
  const at = (...kinds: FieldKind[]) => kinds[Math.min(index, kinds.length - 1)] as FieldKind;
  if (count >= 3) return at("currentPassword", "newPassword", "confirmPassword");
  if (count === 2 && action === "changePassword") return at("currentPassword", "newPassword");
  const isNew = explicit === "newPassword" || action === "signUp" || action === "changePassword";
  if (isNew || (count === 2 && action !== "signIn")) return at("newPassword", "confirmPassword");
  return "currentPassword";
}

export interface Classifier {
  classify(input: FieldInput): Classification;
  /** What a button or heading says the form does. */
  actionIn(text: string | undefined): ActionName | undefined;
}

export function createClassifier({ keywords, scoring, vetoRules }: Lexicon): Classifier {
  const { weights } = scoring;
  const longestKey = Math.max(...[...keywords.keys()].map((key) => key.length));
  const vetoOrder = Object.keys(vetoRules) as VetoCategory[];
  /** The texts of a form repeat for each of its fields and on every pass. */
  const cache = new Map<string, readonly Meaning[]>();

  /**
   * Keywords in a text that have one of the wanted meanings. A keyword inside a longer one is
   * dropped: "card number" is not a "number".
   */
  function search(text: string, wanted: (meaning: Meaning) => boolean): Meaning[] {
    const tokens = normalize(text);
    const joined = tokens.join("");
    const boundaries = new Set([0]);
    let length = 0;
    for (const token of tokens) {
      length += token.length;
      boundaries.add(length);
    }
    const hasCjk = CJK.test(joined);
    const spans: { start: number; end: number; meanings: Meaning[] }[] = [];
    for (let start = 0; start < joined.length; start++) {
      const atBoundary = boundaries.has(start);
      const last = Math.min(joined.length, start + longestKey);
      for (let end = start + 1; end <= last; end++) {
        const isWord = atBoundary && boundaries.has(end);
        if (!isWord && !hasCjk) continue;
        const key = joined.slice(start, end);
        const meanings = keywords.get(key)?.filter(wanted) ?? [];
        if (meanings.length === 0) continue;
        // Only a key with CJK characters may start or end inside a token.
        if (isWord || CJK.test(key)) spans.push({ start, end, meanings });
      }
    }
    return spans
      .filter(
        ({ start, end }) =>
          !spans.some(
            (other) =>
              other.start <= start && other.end >= end && other.end - other.start > end - start,
          ),
      )
      .flatMap(({ meanings }) => meanings);
  }
  function cached(purpose: "field" | "action", text: string): readonly Meaning[] {
    const key = `${purpose} ${text}`;
    const known = cache.get(key);
    if (known !== undefined) return known;
    if (cache.size >= MAX_CACHED_TEXTS) cache.clear();
    const found = search(text, ({ type }) => (type === "action") === (purpose === "action"));
    cache.set(key, found);
    return found;
  }
  const meaningsIn = (text: string | undefined) => (text ? cached("field", text) : []);

  function actionIn(text: string | undefined): ActionName | undefined {
    const found = text ? cached("action", text) : [];
    return ACTIONS.find((name) => found.some((it) => it.type === "action" && it.action === name));
  }

  function findVeto(
    input: FieldInput,
    own: readonly Meaning[],
    explicit: FieldKind | undefined,
    action: ActionName | undefined,
  ): VetoCategory | undefined {
    const found = new Set<VetoCategory>();
    if (input.visible === false) found.add("decoy");
    if (input.type === "search") found.add("search");
    for (const it of own) if (it.type === "veto") found.add(it.category);
    if ((input.form?.passwordFieldCount ?? 0) === 0 && action !== "signIn") {
      for (const text of [input.nearbyText, input.form?.text, input.form?.submit]) {
        for (const it of meaningsIn(text)) {
          if (it.type === "veto" && vetoRules[it.category].scope === "form") found.add(it.category);
        }
      }
    }
    const overridden = explicit !== undefined && CREDENTIALS.includes(explicit);
    return vetoOrder.find((it) => found.has(it) && (vetoRules[it].absolute || !overridden));
  }

  function classify(input: FieldInput): Classification {
    const own = OWN_TEXTS.flatMap((source) => meaningsIn(input[source]));
    const explicit = autocompleteKind(input.autocomplete);
    const submitAction = actionIn(input.form?.submit);
    // "Continue" says nothing about the form, so its description may.
    const formAction =
      submitAction === undefined || submitAction === "next"
        ? (actionIn(input.form?.text) ?? submitAction)
        : submitAction;

    const veto = findVeto(input, own, explicit, formAction);
    if (veto !== undefined) return { kind: null, score: 0, veto, ambiguous: false, signals: [] };

    const signals: Signal[] = [];
    const scores = new Map<FieldKind, number>();
    const add = (kind: FieldKind, signal: WeightName) => {
      const weight = weights[signal];
      signals.push({ signal, kind, weight });
      scores.set(kind, (scores.get(kind) ?? 0) + weight);
    };
    if (explicit !== undefined) add(explicit, "autocompleteToken");
    if (input.quirkKind !== undefined) add(input.quirkKind, "quirkForceField");

    const named = own.filter((it): it is FieldMeaning => it.type === "field" && it.strong);
    const password = passwordKind(input, explicit, named, formAction);
    for (const { sources, weight } of SOURCE_GROUPS) {
      const strong = new Set<FieldKind>();
      const all = new Set<FieldKind>();
      for (const it of sources.flatMap((source) => meaningsIn(input[source]))) {
        if (it.type !== "field") continue;
        // "Password" alone means the password that this field asks for.
        const kind = it.kind === "currentPassword" ? password : it.kind;
        all.add(kind);
        if (it.strong) strong.add(kind);
      }
      for (const kind of strong) add(kind, weight);
      for (const kind of all) if (!strong.has(kind)) add(kind, "weakKeyword");
    }

    if (input.type === "password") {
      const isPassword =
        (explicit !== undefined && PASSWORDS.includes(explicit)) ||
        named.some((it) => PASSWORDS.includes(it.kind));
      const [concealed] = CONCEALED.filter(
        (kind) => explicit === kind || named.some((it) => it.kind === kind),
      ).sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0));
      add((isPassword ? undefined : concealed) ?? password, "passwordType");
    }
    if (input.type === "email" || input.inputmode === "email") add("email", "inputModeOrType");
    if (input.type === "tel" || input.inputmode === "tel") add("phone", "inputModeOrType");

    if (input.form?.precedesPassword === true && input.type !== "password") {
      const known = IDENTIFIERS.filter((kind) => scores.has(kind));
      for (const kind of known.length === 0 ? (["username"] as const) : known) {
        add(kind, "usernamePrecedesPassword");
      }
    }
    const { min, max } = scoring.totpMaxLengthRange;
    const length = input.maxlength ?? 0;
    const numeric = input.inputmode === "numeric" || input.type === "number";
    if (numeric && length >= min && length <= max) add("totp", "totpMaxLength");

    for (const kind of submitAction === undefined ? [] : ACTION_KINDS[submitAction]) {
      if (scores.has(kind)) add(kind, "submitActionMatch");
    }
    if (input.readonly === true || input.disabled === true || input.hasListOptions === true) {
      for (const kind of [...scores.keys()]) add(kind, "readonlyDisabledOrList");
    }

    const preferred = input.quirkKind ?? explicit;
    const [best, second] = [...scores].sort(
      ([a, scoreA], [b, scoreB]) =>
        scoreB - scoreA ||
        Number(b === preferred) - Number(a === preferred) ||
        FIELD_KINDS.indexOf(a) - FIELD_KINDS.indexOf(b),
    );
    const [kind, score] = best ?? [null, 0];
    const accepted = score >= scoring.acceptThreshold;
    return {
      kind: accepted ? kind : null,
      score,
      veto: null,
      ambiguous: accepted && score - (second?.[1] ?? 0) < scoring.ambiguityMargin,
      signals,
    };
  }

  return { classify, actionIn };
}

let shared: Classifier | undefined;
/** The classifier with the bundled lexicon. Decoded on first use, so idle pages do not pay for it. */
export function defaultClassifier(): Classifier {
  shared ??= createClassifier(decodeLexicon(compact as CompactLexicon));
  return shared;
}
