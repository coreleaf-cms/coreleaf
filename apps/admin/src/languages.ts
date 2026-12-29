import type { ComboboxOption } from "@coreleaf/admin-ui";

/**
 * The languages offered for the site: base languages and their common
 * regional variants. Any other tag can still be set in `cms.config.ts` or
 * through the API; it is then offered too.
 */
export const SITE_LANGUAGES = [
  "ar",
  "ca",
  "cs",
  "da",
  "de",
  "de-AT",
  "de-CH",
  "de-DE",
  "el",
  "en",
  "en-AU",
  "en-CA",
  "en-GB",
  "en-IE",
  "en-IN",
  "en-NZ",
  "en-US",
  "es",
  "es-AR",
  "es-CL",
  "es-CO",
  "es-ES",
  "es-MX",
  "es-PE",
  "es-US",
  "eu",
  "fi",
  "fr",
  "fr-BE",
  "fr-CA",
  "fr-CH",
  "fr-FR",
  "gl",
  "he",
  "hi",
  "hu",
  "id",
  "it",
  "it-CH",
  "it-IT",
  "ja",
  "ko",
  "nb",
  "nl",
  "nl-BE",
  "nl-NL",
  "pl",
  "pt",
  "pt-BR",
  "pt-PT",
  "ro",
  "ru",
  "sv",
  "th",
  "tr",
  "uk",
  "vi",
  "zh",
  "zh-CN",
  "zh-HK",
  "zh-TW",
] as const;

function capitalized(text: string, locale: string): string {
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}

/** A language's name in a given language ("Español (México)" in Spanish), or the tag itself. */
export function languageName(tag: string, inLanguage: string = tag): string {
  try {
    const name = new Intl.DisplayNames([inLanguage], {
      type: "language",
      languageDisplay: "standard",
    }).of(tag);
    return name === undefined || name === tag ? tag : capitalized(name, inLanguage);
  } catch {
    return tag;
  }
}

/**
 * The options of the site language selector: each language by its own name,
 * with its name in the admin's language below when it differs, sorted for
 * the admin's language. `current` is offered even when it is not in the list.
 */
export function languageOptions(adminLanguage: string, current: string): ComboboxOption[] {
  const tags = SITE_LANGUAGES.includes(current as (typeof SITE_LANGUAGES)[number])
    ? [...SITE_LANGUAGES]
    : [...SITE_LANGUAGES, current];
  const collator = new Intl.Collator(adminLanguage);
  return tags
    .map((tag) => {
      const own = languageName(tag);
      const translated = languageName(tag, adminLanguage);
      return {
        value: tag,
        label: own,
        ...(translated !== own && { description: translated }),
        keywords: tag,
      };
    })
    .sort((a, b) => collator.compare(a.label, b.label));
}
