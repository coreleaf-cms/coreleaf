# 0020. Admin translations

- Status: Accepted
- Date: 2026-12-05

## Context

The admin ships in English and Spanish from its first screen: adding translations later would mean touching every screen. Plugins will add admin pages with their own text (phase 4). Large i18n libraries bring message parsers and runtimes the admin does not need; the platform already has `Intl.PluralRules`, `Intl.DateTimeFormat` and `Intl.NumberFormat`.

The admin language is independent of the content locale: ADR 0012 covers the languages of entries, and a site in English can be edited from an admin in Spanish.

## Decision

- A typed message catalog of our own, in `@coreleaf/admin-ui`, on top of `Intl`. No new dependency.
- Messages are grouped by namespace: `core` for the admin, and the plugin's id for each plugin. A plugin registers its catalogs with `registerMessages(namespace, { en, es, … })`.
- The English catalog is the reference. Its keys and parameters define the type, so `t("entries.saved", { title })` is checked at compile time. Other languages must have the same keys (`satisfies`), and a test fails on a missing or extra key.
- Message syntax is small: `{name}` parameters, and plurals as an object of `Intl.PluralRules` categories (`{ one: "…", other: "…" }`) chosen with the count. No ICU parser.
- Dates and numbers use `Intl.DateTimeFormat` and `Intl.NumberFormat` for the admin language, with cached formatters.
- The admin language is independent of the content locale (ADR 0012); neither changes the other.
- The user's admin language is a nullable field on the user. A value is the user's choice. `null` means "use the browser's language" (`Accept-Language`, `navigator.languages`) when the admin has it, with English as the fallback.
- A missing translation falls back to English, then to the key; in development it also logs a warning.

## Consequences

- Translations are plain TypeScript objects: a contributor can add a language without tools, and the compiler finds mistakes.
- Plugins get the same mechanism and fallback as the core; a plugin that ships only English still works in a Spanish admin.
- Messages that need more than parameters and plurals (gender, nested selects) are out of scope until a real case appears.
- Choosing the language per user needs a nullable field on the user, added in phase 2.
