import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import compact from "@oriel/autofill-lexicon/compact.json" with { type: "json" };
import {
  type CompactLexicon,
  decodeLexicon,
  type FieldInput,
  classify as referenceClassify,
} from "@oriel/autofill-lexicon/reference";
import { describe, expect, it } from "vitest";
import { createClassifier } from "../../src/engine/classify.ts";
import { FIELD_KINDS } from "../../src/protocol/kinds.ts";
import { createRandom } from "./support/fuzz.ts";

interface Vector {
  readonly id: string;
  readonly input: FieldInput;
  readonly expected: {
    readonly kind: string | null;
    readonly score: number;
    readonly veto: string | null;
    readonly ambiguous?: boolean;
  };
}

const packageRoot = dirname(
  createRequire(import.meta.url).resolve("@oriel/autofill-lexicon/compact.json"),
);
const vectors = globSync("vectors/*.json", { cwd: packageRoot }).flatMap(
  (file) => JSON.parse(readFileSync(join(packageRoot, file), "utf8")).vectors as Vector[],
);
const lexicon = decodeLexicon(compact as CompactLexicon);
const classifier = createClassifier(lexicon);
const result = (input: FieldInput) => {
  const { kind, score, veto, ambiguous } = classifier.classify(input);
  return { kind, score, veto, ambiguous };
};

describe("conformance vectors", () => {
  it("covers 13 languages", () => {
    expect(new Set(vectors.map(({ id }) => id.slice(0, 2))).size).toBe(13);
    expect(vectors.length).toBeGreaterThanOrEqual(439);
  });

  it.each(vectors)("$id", ({ input, expected }) => {
    const { kind, score, veto, ambiguous = false } = expected;
    expect(result(input)).toEqual({ kind, score, veto, ambiguous });
  });
});

describe("agreement with the reference classifier", () => {
  /** Mixes the inputs of all vectors, so that texts meet structures they never had together. */
  it("gives the same result for 20,000 mixed inputs", { timeout: 120_000 }, () => {
    const random = createRandom(4_700);
    const inputs = vectors.map(({ input }) => input);
    const texts = inputs.flatMap(({ label, ariaLabel, placeholder, name, nearbyText, form }) =>
      [label, ariaLabel, placeholder, name, nearbyText, form?.text, form?.submit].filter(
        (text) => text !== undefined,
      ),
    );
    const text = () =>
      random.below(3) === 0
        ? { value: undefined }
        : {
            value: Array.from({ length: 1 + random.below(2) }, () => random.pick(texts)).join(
              random.pick(["", " ", "-"]),
            ),
          };
    const optional = <K extends string, V>(key: K, value: V | undefined) =>
      (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
    for (let round = 0; round < 20_000; round++) {
      const pick = <K extends keyof FieldInput>(key: K) => random.pick(inputs)[key];
      const base = random.pick(inputs);
      const input: FieldInput = {
        ...base,
        ...optional("label", text().value),
        ...optional("ariaLabel", random.below(4) === 0 ? text().value : undefined),
        ...optional("placeholder", random.below(3) === 0 ? text().value : undefined),
        ...optional("name", random.below(2) === 0 ? text().value : undefined),
        ...optional("nearbyText", random.below(4) === 0 ? text().value : undefined),
        ...optional("type", pick("type")),
        ...optional("autocomplete", pick("autocomplete")),
        ...optional("maxlength", pick("maxlength")),
        ...optional("inputmode", pick("inputmode")),
        ...optional("readonly", random.below(20) === 0 ? true : undefined),
        ...optional("hasListOptions", random.below(20) === 0 ? true : undefined),
        ...optional("quirkKind", random.below(20) === 0 ? random.pick(FIELD_KINDS) : undefined),
        form: {
          ...pick("form"),
          ...optional("text", text().value),
          ...optional("submit", random.below(2) === 0 ? text().value : undefined),
          ...optional("passwordIndex", random.below(3) === 0 ? random.below(4) : undefined),
        },
      };
      const { kind, score, veto, ambiguous } = referenceClassify(input, lexicon);
      expect(result(input), JSON.stringify(input)).toEqual({ kind, score, veto, ambiguous });
    }
  });
});

describe("explanations", () => {
  it("adds up to the score and quotes no text", () => {
    const { score, kind, signals } = classifier.classify({
      tag: "input",
      type: "email",
      label: "Email address of Jane Canary",
      name: "email",
      form: { precedesPassword: true, submit: "Sign in" },
    });
    expect(signals.filter((it) => it.kind === kind).reduce((sum, it) => sum + it.weight, 0)).toBe(
      score,
    );
    expect(JSON.stringify(signals)).not.toMatch(/canary|jane/i);
  });
});
