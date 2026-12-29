// Typed message catalogs on top of Intl (ADR 0020).

/** A message with a form per plural category of `Intl.PluralRules`; `other` is required. */
export interface PluralMessage {
  readonly zero?: string;
  readonly one?: string;
  readonly two?: string;
  readonly few?: string;
  readonly many?: string;
  readonly other: string;
}

export type Message = string | PluralMessage;

/** A catalog: message keys to messages. The English catalog is the reference for the others. */
export type Catalog = { readonly [key: string]: Message };

/** Languages the admin ships. */
export const ADMIN_LOCALES = ["en", "es"] as const;
export type AdminLocale = (typeof ADMIN_LOCALES)[number];
const DEFAULT_LOCALE: AdminLocale = "en";

/** Another language for a reference catalog: the same keys, and plural messages stay plural. */
export type Translation<C extends Catalog> = {
  readonly [K in keyof C]: C[K] extends string ? string : PluralMessage;
};

export type Catalogs<C extends Catalog> = { readonly en: C } & {
  readonly [L in Exclude<AdminLocale, "en">]?: Translation<C>;
};

/** The `{name}` parameters of a message string. */
type ParamsOf<S extends string> = S extends `${string}{${infer P}}${infer Rest}`
  ? P | ParamsOf<Rest>
  : never;

type MessageParams<M> = M extends string
  ? ParamsOf<M>
  : M extends PluralMessage
    ? "count" | ParamsOf<M[keyof M] & string>
    : never;

type ParamValues<P extends string> = {
  readonly [K in P]: K extends "count" ? number : string | number;
};

/** The arguments of `t` for a message: none, or its parameters. */
export type MessageArgs<M> = [MessageParams<M>] extends [never]
  ? []
  : [params: ParamValues<MessageParams<M>>];

export interface Messages<C extends Catalog> {
  readonly namespace: string;
  readonly catalogs: Catalogs<C>;
}

export type Translate<C extends Catalog> = <K extends keyof C & string>(
  key: K,
  ...args: MessageArgs<C[K]>
) => string;

const registry = new Map<string, Messages<Catalog>>();

/**
 * Registers the catalogs of a namespace: `core` for the admin, a plugin's id for each plugin.
 * Registering a namespace twice with different catalogs is an error.
 */
export function registerMessages<const C extends Catalog>(
  namespace: string,
  catalogs: Catalogs<C>,
): Messages<C> {
  const existing = registry.get(namespace);
  if (existing !== undefined && existing.catalogs !== catalogs) {
    throw new Error(`Messages for "${namespace}" are already registered`);
  }
  const messages: Messages<C> = { namespace, catalogs };
  registry.set(namespace, messages);
  return messages;
}

/** Namespaces registered so far. */
export function registeredNamespaces(): string[] {
  return [...registry.keys()];
}

export interface TranslatorOptions {
  /** Called when a message is missing in the locale or in English; the admin logs it in development. */
  readonly onMissing?: (namespace: string, locale: string, key: string) => void;
}

/**
 * A translator for one namespace and locale. A missing message falls back to English,
 * then to the key.
 */
export function translator<C extends Catalog>(
  messages: Messages<C>,
  locale: string,
  options: TranslatorOptions = {},
): Translate<C> {
  const catalogs: Partial<Record<string, Catalog>> = messages.catalogs;
  const own = catalogs[locale];
  const english = catalogs[DEFAULT_LOCALE];
  return ((key: string, params?: InterpolationParams) => {
    let message = own?.[key];
    if (message === undefined) {
      if (locale !== DEFAULT_LOCALE) options.onMissing?.(messages.namespace, locale, key);
      message = english?.[key];
    }
    if (message === undefined) {
      options.onMissing?.(messages.namespace, DEFAULT_LOCALE, key);
      return key;
    }
    const text = typeof message === "string" ? message : pluralForm(message, locale, params?.count);
    return interpolate(text, params);
  }) as Translate<C>;
}

function pluralForm(message: PluralMessage, locale: string, count: unknown): string {
  if (typeof count !== "number") return message.other;
  if (count === 0 && message.zero !== undefined) return message.zero;
  return message[pluralRules(locale).select(count)] ?? message.other;
}

type InterpolationParams = Readonly<Record<string, string | number>> & {
  readonly count?: string | number;
};

function interpolate(text: string, params?: InterpolationParams): string {
  if (params === undefined) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    return value === undefined ? whole : String(value);
  });
}

const cache = new Map<string, Intl.PluralRules | Intl.DateTimeFormat | Intl.NumberFormat>();

function cached<T extends Intl.PluralRules | Intl.DateTimeFormat | Intl.NumberFormat>(
  key: string,
  create: () => T,
): T {
  let value = cache.get(key);
  if (value === undefined) {
    value = create();
    cache.set(key, value);
  }
  return value as T;
}

function pluralRules(locale: string): Intl.PluralRules {
  return cached(`plural:${locale}`, () => new Intl.PluralRules(locale));
}

/** Formats a date in the admin language, with a cached formatter. */
export function formatDate(
  locale: string,
  date: Date | number,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium" },
): string {
  return cached(
    `date:${locale}:${JSON.stringify(options)}`,
    () => new Intl.DateTimeFormat(locale, options),
  ).format(date);
}

/** Formats a number in the admin language, with a cached formatter. */
export function formatNumber(
  locale: string,
  value: number,
  options: Intl.NumberFormatOptions = {},
): string {
  return cached(
    `number:${locale}:${JSON.stringify(options)}`,
    () => new Intl.NumberFormat(locale, options),
  ).format(value);
}

/**
 * The admin language: the user's choice when the admin has it; with no choice (`null`),
 * the first browser language the admin has, by exact tag or by language; otherwise English.
 */
export function resolveAdminLocale(
  choice: string | null,
  browserLanguages: readonly string[],
  available: readonly string[] = ADMIN_LOCALES,
): string {
  const candidates = choice === null ? browserLanguages : [choice, ...browserLanguages];
  for (const tag of candidates) {
    const match = matchLocale(tag, available);
    if (match !== null) return match;
  }
  return DEFAULT_LOCALE;
}

/**
 * The locale of `available` for a tag: the same tag (in any case), else its
 * base language (`es` for `es-MX`); `null` when neither is there.
 */
export function matchLocale(tag: string, available: readonly string[]): string | null {
  const lower = tag.toLowerCase();
  const exact = available.find((locale) => locale.toLowerCase() === lower);
  if (exact !== undefined) return exact;
  const language = lower.split("-")[0];
  return available.find((locale) => locale.toLowerCase() === language) ?? null;
}

/**
 * A label of a theme's `theme.json` in the admin's language (ADR 0026): its
 * translation for the exact locale, else for the base language, else `label`.
 */
export function themeLabel(
  view: { readonly label: string; readonly translations: Readonly<Record<string, string>> },
  locale: string,
): string {
  const match = matchLocale(locale, Object.keys(view.translations));
  return (match === null ? undefined : view.translations[match]) ?? view.label;
}

/**
 * Differences between the reference catalog and a translation: missing and extra keys,
 * plural messages that are not plural, and parameters that do not match.
 */
export function catalogProblems(reference: Catalog, translation: Catalog): string[] {
  const problems: string[] = [];
  for (const [key, message] of Object.entries(reference)) {
    const other = translation[key];
    if (other === undefined) {
      problems.push(`missing "${key}"`);
      continue;
    }
    if (typeof message !== typeof other) {
      problems.push(`"${key}" must be ${typeof message === "string" ? "a string" : "plural"}`);
      continue;
    }
    const expected = [...paramsOf(message)].sort().join(", ");
    const actual = [...paramsOf(other)].sort().join(", ");
    if (expected !== actual) {
      problems.push(`"${key}" has parameters {${actual}}, expected {${expected}}`);
    }
  }
  for (const key of Object.keys(translation)) {
    if (!(key in reference)) problems.push(`extra "${key}"`);
  }
  return problems;
}

function paramsOf(message: Message): Set<string> {
  const texts = typeof message === "string" ? [message] : Object.values(message);
  const names = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(/\{(\w+)\}/g))
      if (match[1] !== undefined) names.add(match[1]);
  }
  return names;
}
