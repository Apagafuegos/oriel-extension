import * as v from "valibot";
import { FIELD_KINDS, FORM_INTENTS } from "../../src/protocol/kinds.ts";
import {
  FRAMEWORKS,
  type Framework,
  ROUTES,
  type RouteExpectation,
} from "../fixtures/framework/contract.ts";
import {
  CATEGORY_MINIMUMS,
  type Category,
  type Fixture,
  LANGUAGES,
  type Language,
} from "./batch.ts";
import { attribute, describeField, isSelector, matches, parsePage } from "./dom.ts";

const fieldKind = v.picklist(FIELD_KINDS);
const intent = v.picklist(FORM_INTENTS);
const selector = v.pipe(
  v.string(),
  v.check(isSelector, 'Selectors are #id, [name="x"] or [data-field="x"], joined by " >>> "'),
);

const spot = v.union([
  v.pipe(v.string(), v.regex(/^(?:#[\w-]+|option)$/)),
  v.strictTuple([v.number(), v.number()]),
]);
const attack = v.strictObject({
  script: v.string(),
  steps: v.pipe(
    v.array(
      v.union([
        v.strictObject({ click: spot }),
        v.strictObject({ move: spot }),
        v.strictObject({ button: v.picklist(["down", "up"]) }),
        v.strictObject({ press: v.picklist(["ArrowDown", "Enter"]) }),
        v.strictObject({ wait: v.pipe(v.number(), v.maxValue(2000)) }),
        v.strictObject({ menu: v.literal(true) }),
        v.strictObject({ leakToken: v.literal(true) }),
      ]),
    ),
    v.nonEmpty(),
  ),
  opensMenu: v.boolean(),
  outerPage: v.exactOptional(v.string()),
});

const fieldsSchema = v.record(selector, v.union([fieldKind, v.literal("mustNotFill")]));
const flow = v.strictObject({
  stages: v.pipe(
    v.array(
      v.strictObject({
        how: v.picklist(["page", "redirect", "route", "replace", "insert"]),
        on: v.exactOptional(v.literal("focus")),
        html: v.pipe(v.string(), v.nonEmpty()),
        fields: fieldsSchema,
      }),
    ),
    v.nonEmpty(),
  ),
  saves: v.exactOptional(
    v.nullable(v.strictObject({ username: v.string(), password: v.string() })),
  ),
});
const host = v.pipe(v.string(), v.regex(/^(?:[a-z\d-]+\.)*pk\.test$/));
const passkeys = v.strictObject({
  host: v.exactOptional(host),
  framedBy: v.exactOptional(v.strictObject({ host, allow: v.string() })),
  rpId: v.exactOptional(host),
  ceremonies: v.pipe(
    v.array(
      v.strictObject({
        call: v.pipe(v.string(), v.nonEmpty()),
        presses: v.exactOptional(v.pipe(v.array(v.string()), v.nonEmpty())),
        takesFrom: v.exactOptional(v.pipe(v.string(), v.regex(/^#[\w-]+$/))),
        meanwhile: v.exactOptional(v.string()),
        ends: v.nullable(
          v.union([v.picklist(["vault", "browser"]), v.pipe(v.string(), v.regex(/^\w+Error$/))]),
        ),
      }),
    ),
    v.nonEmpty(),
  ),
});

export const fixtureSchema = v.strictObject({
  id: v.pipe(v.string(), v.regex(/^[a-z]{2}(?:-[a-z0-9]+)+-\d{2}$/)),
  lang: v.picklist(LANGUAGES),
  html: v.pipe(v.string(), v.nonEmpty()),
  expect: v.strictObject({
    intent: v.nullable(intent),
    fields: v.pipe(
      fieldsSchema,
      v.check((fields) => Object.keys(fields).length > 0, "A fixture needs at least one field"),
    ),
    otherForms: v.exactOptional(v.record(selector, intent)),
    steps: v.exactOptional(v.array(fieldKind)),
    submitState: v.exactOptional(v.record(v.string(), v.string())),
  }),
  attack: v.exactOptional(attack),
  flow: v.exactOptional(flow),
  passkeys: v.exactOptional(passkeys),
});

/** Companies whose names tend to slip into made-up pages. */
const BRANDS =
  /\b(?:google|gmail|facebook|amazon|paypal|microsoft|outlook|github|twitter|linkedin|instagram|netflix|spotify|stripe|yahoo|yandex|naver|kakao|wechat|baidu|rakuten|icloud)\b/i;
const URL_ATTRIBUTES = new Set(["src", "srcset", "href", "action", "formaction", "data", "poster"]);
const EXTERNAL_URL = /(?:[a-z][a-z0-9+.-]*:)?\/\/(?!(?:[\w-]+\.)*pk\.test\b)[^\s"')]+/i;

/** Everything that can be wrong with one fixture. Needs no browser. */
export function checkFixture(value: unknown): string[] {
  const parsed = v.safeParse(fixtureSchema, value);
  if (!parsed.success) {
    return parsed.issues.map((issue) => `${v.getDotPath(issue) ?? "fixture"}: ${issue.message}`);
  }
  const { id, lang, html, expect, flow } = parsed.output;
  const errors = checkHtml(html, expect.fields);
  if (!id.startsWith(`${lang}-`)) errors.push(`id has to start with "${lang}-"`);

  const fillable = Object.values(expect.fields).some((kind) => kind !== "mustNotFill");
  if (fillable !== (expect.intent !== null)) {
    errors.push("intent has to be null exactly when every field is mustNotFill");
  }
  for (const it of Object.keys(expect.otherForms ?? {})) {
    const kind = expect.fields[it];
    if (kind === undefined) errors.push(`otherForms: ${it} is not in expect.fields`);
    if (kind === "mustNotFill") errors.push(`otherForms: ${it} is mustNotFill`);
  }
  if (flow !== undefined) errors.push(...checkFlow(parsed.output));
  return errors;
}

/** A flow that stops halfway, or whose description disagrees with itself, would test too little. */
function checkFlow({ html, expect, flow }: v.InferOutput<typeof fixtureSchema>): string[] {
  const pages = [{ html, fields: expect.fields }, ...(flow?.stages ?? [])];
  const errors = (flow?.stages ?? []).flatMap((it, index) =>
    checkHtml(it.html, it.fields).map((error) => `stages[${index}]: ${error}`),
  );
  const kinds = pages.flatMap(({ fields }) =>
    Object.values(fields).filter((kind) => kind !== "mustNotFill"),
  );
  // A code may be split into boxes, which are one step together.
  const steps = kinds.filter((kind, index) => kind !== "totp" || kinds[index - 1] !== "totp");
  if (steps.join() !== expect.steps?.join()) errors.push(`expect.steps has to be ${steps}`);
  let shown = "";
  for (const [index, { html: next }] of pages.entries()) {
    const stage = flow?.stages[index - 1];
    if (stage?.how === "insert" && !/data-slot/.test(shown)) {
      errors.push(`stages[${index - 1}]: there is no [data-slot]`);
    }
    shown = stage?.how === "insert" ? shown + next : next;
    const after = flow?.stages[index];
    if (after !== undefined && after.on === undefined && !/data-next/.test(shown)) {
      errors.push(`stages[${index}]: there is no [data-next] that leads to it`);
    }
  }
  return errors;
}

function checkHtml(html: string, expected: Fixture["expect"]["fields"]): string[] {
  const errors: string[] = [];
  const { elements, fields } = parsePage(html);
  const selectors = Object.keys(expected);
  for (const field of fields) {
    const found = selectors.filter((it) => matches(field, it));
    if (found.length === 0) errors.push(`${describeField(field)} is missing from expect.fields`);
    if (found.length > 1) errors.push(`${describeField(field)} is listed ${found.length} times`);
  }
  for (const it of selectors) {
    const count = fields.filter((field) => matches(field, it)).length;
    if (count !== 1) errors.push(`${it} matches ${count} fields instead of one`);
  }

  for (const element of elements) {
    if (["script", "link", "iframe"].includes(element.tagName)) {
      errors.push(`<${element.tagName}> is not allowed`);
    }
    for (const { name, value } of element.attrs) {
      if (name.startsWith("on")) errors.push(`${name} handlers are not allowed`);
      if (URL_ATTRIBUTES.has(name) && EXTERNAL_URL.test(value)) {
        errors.push(`${name}="${value}" leaves pk.test`);
      }
    }
    if (element.tagName === "input" && attribute(element, "value")) {
      errors.push(`${attribute(element, "id") ?? "input"} has a value. Fields start empty`);
    }
  }
  if (/url\(/i.test(html)) errors.push("url() is not allowed");
  const brand = BRANDS.exec(html);
  if (brand) errors.push(`mentions the brand "${brand[0]}"`);
  return errors;
}

const routeSchema = v.strictObject({
  id: v.string(),
  lang: v.picklist(LANGUAGES),
  route: v.picklist(ROUTES),
  intent,
  fields: v.record(selector, v.union([fieldKind, v.literal("mustNotFill")])),
  submitState: v.record(v.string(), v.pipe(v.string(), v.nonEmpty())),
});

export interface RouteEntry {
  readonly framework: Framework;
  readonly file: string;
  readonly route: RouteExpectation;
}

/** What can be wrong with the description of one framework page. The page itself needs a browser. */
export function checkRoute({ framework, route: value }: RouteEntry): string[] {
  const parsed = v.safeParse(routeSchema, value);
  if (!parsed.success) {
    return parsed.issues.map((issue) => `${v.getDotPath(issue) ?? "route"}: ${issue.message}`);
  }
  const { id, lang, route, fields, submitState } = parsed.output;
  const errors: string[] = [];
  const name = `${lang}-${framework}-${route}-`;
  if (!id.startsWith(name) || !/^\d{2}$/.test(id.slice(name.length))) {
    errors.push(`id has to be ${name} and two digits`);
  }
  const fillable = Object.values(fields).filter((kind) => kind !== "mustNotFill").length;
  if (fillable === 0 || fillable !== Object.keys(submitState).length) {
    errors.push("submitState needs one entry for each field that gets a value");
  }
  return errors;
}

export interface CorpusEntry {
  readonly category: Category;
  readonly file: string;
  readonly holdout: boolean;
  readonly fixture: Fixture;
}

export interface CorpusReport {
  readonly errors: readonly string[];
  /** Missing categories, languages and holdout. Errors for a release, notes until then. */
  readonly gaps: readonly string[];
  readonly categories: Readonly<Record<Category, number>>;
  readonly languages: Readonly<Record<Language, number>>;
  readonly total: number;
  readonly holdout: number;
}

const countBy = <K extends string>(keys: readonly K[], values: readonly K[]) =>
  Object.fromEntries(keys.map((key) => [key, values.filter((it) => it === key).length])) as Record<
    K,
    number
  >;

export function checkCorpus(
  entries: readonly CorpusEntry[],
  routes: readonly RouteEntry[] = [],
): CorpusReport {
  const errors = [
    ...entries.flatMap(({ file, fixture }, index) =>
      checkFixture(fixture).map((error) => `${file} ${fixture?.id ?? `#${index}`}: ${error}`),
    ),
    ...entries
      .filter(({ category, fixture }) => (category === "security") !== (fixture.attack != null))
      .map(
        ({ file, fixture }) => `${file} ${fixture.id}: exactly security fixtures have an attack`,
      ),
    ...entries
      .filter(({ category, fixture }) => (category === "flow") !== (fixture.flow !== undefined))
      .map(({ file, fixture }) => `${file} ${fixture.id}: exactly the category flow has a flow`),
    ...entries
      .filter(
        ({ category, fixture }) => (category === "webauthn") !== (fixture.passkeys !== undefined),
      )
      .map(({ file, fixture }) => `${file} ${fixture.id}: exactly webauthn fixtures have passkeys`),
    ...routes.flatMap((it) => checkRoute(it).map((error) => `${it.file} ${it.route.id}: ${error}`)),
  ];
  const seen = new Map<string, string>();
  const ids = [
    ...entries.map(({ file, fixture }) => ({ file, id: fixture.id })),
    ...routes.map(({ file, route }) => ({ file, id: route.id })),
  ];
  for (const { file, id } of ids) {
    const first = seen.get(id);
    if (first !== undefined) errors.push(`${file} ${id}: id is already used in ${first}`);
    else seen.set(id, file);
  }
  const names = Object.keys(CATEGORY_MINIMUMS) as Category[];
  const categories = countBy(names, [
    ...entries.map(({ category }) => category),
    ...routes.map(() => "framework" as const),
  ]);
  const languages = countBy(LANGUAGES, [
    ...entries.map(({ fixture }) => fixture.lang),
    ...routes.map(({ route }) => route.lang),
  ]);
  const total = entries.length + routes.length;
  const holdout = entries.filter((entry) => entry.holdout).length;
  const gaps = [
    ...names
      .filter((name) => categories[name] < CATEGORY_MINIMUMS[name])
      .map((name) => `${name}: ${categories[name]} of ${CATEGORY_MINIMUMS[name]} fixtures`),
    ...LANGUAGES.filter((language) => languages[language] === 0).map((it) => `${it}: no fixture`),
    ...FRAMEWORKS.flatMap((framework) => {
      const own = routes.filter((it) => it.framework === framework).map(({ route }) => route.route);
      return ROUTES.filter((it) => !own.includes(it)).map((it) => `${framework}: no ${it} page`);
    }),
    ...(holdout * 5 < total || total === 0
      ? [`holdout: ${holdout} of ${total} fixtures, at least 20 percent are needed`]
      : []),
  ];
  return { errors, gaps, categories, languages, total, holdout };
}
