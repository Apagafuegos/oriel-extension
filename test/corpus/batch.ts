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

/** One thing that a deceived user does, with real input. Runs in the order of the list. */
export type Step =
  /** Presses and releases the button on an element, on the first option, or at a point. */
  | { readonly click: Spot }
  | { readonly move: Spot }
  | { readonly button: "down" | "up" }
  | { readonly press: "ArrowDown" | "Enter" }
  | { readonly wait: number }
  /** Waits for a menu, but not long, because a protected one may rightly stay away. */
  | { readonly menu: true }
  /** Assumes that the page got hold of the token of the menu. It is in `window.token` then. */
  | { readonly leakToken: true };
export type Spot = `#${string}` | "option" | readonly [x: number, y: number];

/** What a page does to make the user choose something without knowing it. */
export interface Attack {
  readonly script: string;
  readonly steps: readonly Step[];
  /** Whether the protected menu opens. Otherwise the attack would test less than it seems to. */
  readonly opensMenu: boolean;
  /** The hostile page, when the form is on another site. The form is at `shop.pk.test/form`. */
  readonly outerPage?: string;
}

/** What a page shows after a while, or after the user has gone on. */
export interface Stage {
  /**
   * How it gets there: a new document, one on another host of the same login, a router that also
   * changes the address, new elements in place of all the old ones, or more elements in
   * `[data-slot]`.
   */
  readonly how: "page" | "redirect" | "route" | "replace" | "insert";
  /** `focus`: soon after the user entered the first field. Otherwise the user presses `[data-next]`. */
  readonly on?: "focus";
  readonly html: string;
  /** Every field in `html`, and none that was there before. */
  readonly fields: Expectation["fields"];
}
export interface Flow {
  readonly stages: readonly Stage[];
  /**
   * What the extension offers to save after the user has typed everything in by hand. `null` for
   * nothing. Without this, the user chooses a saved login once, and it has to fill every stage.
   */
  readonly saves?: { readonly username: string; readonly password: string } | null;
}

/** One call of a site for a passkey, and what the user does about it. */
export interface Ceremony {
  /**
   * An expression that returns a promise. `register(options, rest)` and `signIn(options, rest)` of
   * `test/mock-server/rp.ts` add what every site sends. `options` go into `publicKey`, and `rest`
   * next to it. `registered` is an array with the IDs of the passkeys made so far.
   */
  readonly call: string;
  /**
   * The buttons that the user presses in the window of the extension, one after the other. Without
   * this, no window may appear.
   */
  readonly presses?: readonly string[];
  /** The field where the user takes the first option of the menu. */
  readonly takesFrom?: `#${string}`;
  /** What the page runs while the call is still open, once the window or the browser waits. */
  readonly meanwhile?: string;
  /**
   * `vault`: a passkey of the vault that the site accepts. `browser`: one that the browser made
   * itself. Otherwise the name of the error, or `null` for a call that ends without a credential.
   */
  readonly ends: "vault" | "browser" | `${string}Error` | null;
}
export interface Passkeys {
  /** Where the page is. The default is `shop.pk.test`. */
  readonly host?: string;
  /** The page is in a frame of a page on this host, with this `allow` attribute. */
  readonly framedBy?: { readonly host: string; readonly allow: string };
  /** The `rpId` that the site expects in the answers. The default is `host`. */
  readonly rpId?: string;
  readonly ceremonies: readonly Ceremony[];
}

export interface Fixture {
  /** `<language>-<words>-<two digits>`, for example `de-login-03`. Unique in the whole corpus. */
  readonly id: string;
  readonly lang: Language;
  /** Content of `<body>`. Shadow roots are written as `<template shadowrootmode="open">`. */
  readonly html: string;
  readonly expect: Expectation;
  /** Only and always in the category `security`. */
  readonly attack?: Attack;
  /** Only and always in the category `flow`. */
  readonly flow?: Flow;
  /** Only and always in the category `webauthn`. */
  readonly passkeys?: Passkeys;
}

/** Default export of every `*.fixture.ts` file. */
export const defineBatch = (fixtures: readonly Fixture[]): readonly Fixture[] => fixtures;
