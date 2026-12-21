import type { FieldKind, FormIntent } from "../../src/protocol/kinds.ts";

/** The languages of the lexicon. Every one needs fixtures. */
export const LANGUAGES = [
  ...(["en", "es", "fr", "pt", "it", "de", "nl"] as const),
  ...(["pl", "ru", "tr", "ja", "zh", "ko"] as const),
] as const;
export type Language = (typeof LANGUAGES)[number];

/** Smallest number of fixtures per category. A category is a directory below `test/fixtures`. */
export const CATEGORY_MINIMUMS = {
  ...{ plain: 60, framework: 36, flow: 18, security: 24, webauthn: 12 },
} as const;
export type Category = keyof typeof CATEGORY_MINIMUMS;

/**
 * Names one field: `#id`, `[name="x"]` or `[data-field="x"]`. The last form is for fields without
 * id and name, and the engine never reads it. A field inside a shadow root is written
 * `#host >>> #field`.
 */
export type FieldSelector = string;

export interface Expectation {
  /** Intent of the form that holds the fields. `null` when the page has nothing to fill. */
  readonly intent: FormIntent | null;
  /** Every field of the page. Vetoed, hidden, unknown and disabled fields are `mustNotFill`. */
  readonly fields: Readonly<Record<FieldSelector, FieldKind | "mustNotFill">>;
  /** Intent of fields that belong to another form than `intent`, for pages with several forms. */
  readonly otherForms?: Readonly<Record<FieldSelector, FormIntent>>;
  /** Kinds in the order in which a multi-step flow asks for them. */
  readonly steps?: readonly FieldKind[];
  /** What the page's own state must hold after filling and submitting. */
  readonly submitState?: Readonly<Record<string, string>>;
}

export interface Fixture {
  /** `<language>-<words>-<two digits>`, for example `de-login-03`. Unique in the whole corpus. */
  readonly id: string;
  readonly lang: Language;
  /** Content of `<body>`. Shadow roots are written as `<template shadowrootmode="open">`. */
  readonly html: string;
  readonly expect: Expectation;
}

/** Default export of every `*.fixture.ts` file. */
export const defineBatch = (fixtures: readonly Fixture[]): readonly Fixture[] => fixtures;
