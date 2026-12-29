import { readSetting, type Session, writeSetting } from "@coreleaf/db";
import { canonicalLocale } from "@coreleaf/schema";
import { ValidationError } from "./errors.ts";

/** Used when the site has no locale settings (tests, installs without options). */
export const FALLBACK_LOCALE = "en";

export const DEFAULT_LOCALE_SETTING = "defaultLocale";
export const ENABLED_LOCALES_SETTING = "enabledLocales";

export interface LocaleSettings {
  defaultLocale: string;
  enabledLocales: string[];
}

/** The site's locales (ADR 0012). Invalid stored values fall back to `"en"`. */
export async function readLocaleSettings(session: Session): Promise<LocaleSettings> {
  const storedDefault = await readSetting(session, DEFAULT_LOCALE_SETTING);
  const storedEnabled = await readSetting(session, ENABLED_LOCALES_SETTING);
  const defaultLocale =
    (typeof storedDefault === "string" ? canonicalLocale(storedDefault) : null) ?? FALLBACK_LOCALE;
  const enabled = Array.isArray(storedEnabled)
    ? storedEnabled.flatMap((tag) => {
        const locale = typeof tag === "string" ? canonicalLocale(tag) : null;
        return locale === null ? [] : [locale];
      })
    : [];
  return {
    defaultLocale,
    enabledLocales: enabled.includes(defaultLocale) ? enabled : [defaultLocale, ...enabled],
  };
}

/**
 * Stores the site's locales. Changing the default does not rewrite existing
 * entries (ADR 0012).
 */
export async function writeLocaleSettings(
  session: Session,
  settings: LocaleSettings,
): Promise<LocaleSettings> {
  const defaultLocale = canonicalLocale(settings.defaultLocale);
  if (defaultLocale === null) {
    throw ValidationError.at(["defaultLocale"], `Invalid locale: "${settings.defaultLocale}"`);
  }
  const enabledLocales: string[] = [];
  for (const [i, tag] of settings.enabledLocales.entries()) {
    const locale = canonicalLocale(tag);
    if (locale === null)
      throw ValidationError.at(["enabledLocales", i], `Invalid locale: "${tag}"`);
    if (!enabledLocales.includes(locale)) enabledLocales.push(locale);
  }
  if (!enabledLocales.includes(defaultLocale)) {
    throw ValidationError.at(["enabledLocales"], "The default locale must be enabled");
  }
  await writeSetting(session, DEFAULT_LOCALE_SETTING, defaultLocale);
  await writeSetting(session, ENABLED_LOCALES_SETTING, enabledLocales);
  return { defaultLocale, enabledLocales };
}

/**
 * The locale of new content: the default one when absent, otherwise a
 * canonical tag that must be enabled (ADR 0012).
 */
export async function resolveLocale(session: Session, input: string | undefined): Promise<string> {
  const settings = await readLocaleSettings(session);
  if (input === undefined) return settings.defaultLocale;
  const locale = canonicalLocale(input);
  if (locale === null) throw ValidationError.at(["locale"], `Invalid locale: "${input}"`);
  if (!settings.enabledLocales.includes(locale)) {
    throw ValidationError.at(["locale"], `Locale not enabled: "${locale}"`);
  }
  return locale;
}
