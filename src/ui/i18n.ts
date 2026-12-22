import {
  type Catalog,
  formatMessage,
  type Locale,
  type MessageArgs,
  type MessageKey,
} from "@pk/i18n";
import type { ErrorCode } from "@/src/protocol/errors.ts";
import type en from "./locales/en.ts";

// The text of the extension's pages. Every language is a file of its own, and only one is loaded.

type Own = (typeof en)["own"];
type OwnKey = keyof Own;
export interface Texts {
  readonly shared: Catalog;
  readonly own: Readonly<Record<OwnKey, string>>;
}
export type TextKey = MessageKey | OwnKey;

/** The names between braces in a text. */
type NamesIn<T extends string> = T extends `${string}{${infer Name}}${infer Rest}`
  ? Name | NamesIn<Rest>
  : never;
type ArgsOf<K extends TextKey> = K extends OwnKey
  ? [NamesIn<Own[K]>] extends [never]
    ? []
    : [Readonly<Record<NamesIn<Own[K]>, string | number>>]
  : K extends MessageKey
    ? MessageArgs[K] extends undefined
      ? []
      : [MessageArgs[K]]
    : never;

export const LOCALES: Readonly<Record<Locale, () => Promise<{ default: Texts }>>> = {
  en: () => import("./locales/en.ts"),
  es: () => import("./locales/es.ts"),
  de: () => import("./locales/de.ts"),
  fr: () => import("./locales/fr.ts"),
  pt: () => import("./locales/pt.ts"),
  it: () => import("./locales/it.ts"),
  nl: () => import("./locales/nl.ts"),
  pl: () => import("./locales/pl.ts"),
  ru: () => import("./locales/ru.ts"),
  ja: () => import("./locales/ja.ts"),
  zh: () => import("./locales/zh.ts"),
  ko: () => import("./locales/ko.ts"),
  tr: () => import("./locales/tr.ts"),
};

/** `pt-BR` becomes `pt`. English where there is no translation. */
export function chooseLocale(language: string): Locale {
  const [base = ""] = language.toLowerCase().split(/[-_]/);
  return Object.hasOwn(LOCALES, base) ? (base as Locale) : "en";
}

let texts: Texts | null = null;

/** Has to be done before anything is shown. `language` is what the browser's own pages use. */
export async function loadTexts(language: string): Promise<Locale> {
  const locale = chooseLocale(language);
  texts = (await LOCALES[locale]()).default;
  document.documentElement.lang = locale;
  return locale;
}

/** The text for a key in the language of the user. The result is text and never markup. */
export function t<K extends TextKey>(key: K, ...args: ArgsOf<K>): string {
  if (texts === null) throw new Error("The texts are not loaded");
  const { shared, own } = texts;
  if (!Object.hasOwn(own, key)) {
    const format = formatMessage as (catalog: Catalog, key: TextKey, ...args: unknown[]) => string;
    return format(shared, key, ...args);
  }
  const values = (args[0] ?? {}) as Readonly<Record<string, string | number>>;
  return own[key as OwnKey].replace(/\{(\w+)\}/g, (all, name: string) => `${values[name] ?? all}`);
}

/** What the user calls a field of an item. `null` for one that this version does not know. */
export function fieldText(name: string): string | null {
  const key = `field.${name}`;
  if (texts === null || !Object.hasOwn(texts.own, key)) return null;
  return texts.own[key as OwnKey];
}

const ERRORS: Partial<Record<ErrorCode, () => string>> = {
  VaultLocked: () => t("error.vaultLocked"),
  AuthenticationFailed: () => t("unlock.wrongPassword"),
  Offline: () => t("error.offline"),
  SignInNeeded: () => t("error.sessionExpired"),
};
/** What to tell the user about a request that failed. */
export const errorText = (code: ErrorCode): string => ERRORS[code]?.() ?? t("popup.failed");
