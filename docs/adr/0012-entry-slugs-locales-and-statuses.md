# 0012. Entry slugs, locales and statuses

- Status: Accepted
- Date: 2026-12-04

## Context

Phase 1 builds the entries service. Three behaviors were not fixed by earlier decisions: where an entry's slug comes from and when it changes, which locale an entry gets, and how statuses, `publishedAt` and the trash interact. They decide whether URLs stay stable and whether content can be published by accident, so they are recorded here.

## Decision

### Slugs

- **Optional input.** When an entry is created without a slug, one is generated.
- **Source field:** the collection may declare `slugSource` (the name of one of its `text` fields). Without it, the first required `text` field is used. Without one, or when the field is empty, the slug is the entry's id.
- **Normalization** (`slugify` in `@coreleaf/schema`): lowercase; transliteration (`á` → `a`, `ñ` → `n`, `ü` → `u`, `ß` → `ss`…); only `[a-z0-9-]`; no repeated hyphens and none at the ends; at most 96 characters. If nothing is left (a title with only emoji), the id is used.
- **Typed slugs** are normalized the same way and then validated; uppercase letters or accents are not an error.
- **Collisions:** a generated slug that is taken in the same `(collection, locale)` gets an incremental suffix: `-2`, `-3`… A slug typed by hand that is taken is an error. Trashed entries do not hold their slug (ADR 0003).
- **Reserved slugs** (`RESERVED_ENTRY_SLUGS`: `admin`, `api`, `assets`, plus any the core adds) clash with system routes. A typed reserved slug is refused; a generated one gets a suffix.
- **Synchronization:** while an entry has never been published (it has no `publishedAt`) and its slug was not written by hand, the slug is regenerated when the source field changes. The flag is `cms_entries.slug_manual`. From the first publication the slug is fixed: changing the title no longer touches it.
- **History:** when the slug of an entry that has been published changes, the previous one is stored in `cms_slug_history` (generalized to entries and terms by ADR 0013: `subject_type`, `subject_id`, `slug`, `locale`, `changed_at`). The 301 redirects come with rendering in phase 3; the data is kept from now on.

### Locales

- The site has two settings: `defaultLocale` and `enabledLocales`. An entry without a locale gets `defaultLocale`.
- `"en"` is only the fallback when nothing is configured (tests, installs without options). The installer asks for the site's language.
- Locales are BCP 47 tags in canonical form (`es`, `es-MX`, `en-US`). A locale that is not in `enabledLocales` is refused.
- Changing `defaultLocale` does not rewrite existing entries; it only applies to new ones. _Amended in phase 2, task 6b, below._
- **Amendment (2026-12-06), the site's language while it has one:** left as it was, a change of `defaultLocale` orphaned the content: entries, routes, slug history, singleton rows and the media used in rich text kept the old locale, so singletons showed empty and entries sat in a locale the site no longer served. The common case is a wrong language chosen at install. Until multilingual content exists (phase 6), changing `defaultLocale` moves all the content to the new locale with it, in one transaction: entries (trashed ones included), `cms_routes`, `cms_slug_history`, `cms_content_media` and the rows of every singleton (copied to the new key, then the old row deleted, since their child rows point to the locale). It has a dry run and needs confirmation (`migration_needs_confirmation` with `details.locale: { from, to, entries, singletons }`), like the posts permalink. When the content is in more than one locale the change is refused (`conflict`), rather than merged; content can only be in one locale until then, so the moved rows never collide. The admin offers one field, "Site language", that saves `defaultLocale` and `enabledLocales` together. A `defaultLocale` locked in `cms.config.ts` is stored at boot without this effect; that case waits for phase 6.
- While `enabledLocales` has a single element, the admin shows nothing about i18n (phase 2).

### Statuses and `publishedAt`

- At the data level, any status can change to any other. Who may make each change is decided by capabilities (ADR 0009, phase 1 task 8).
- Changing to `published` or `scheduled` validates with the publish rules; `draft`, `review` and `archived` validate with the draft rules (ADR 0007).
- `scheduled` is in the contract, but until phase 6 the service refuses it with a clear error, so that no entry waits for a publisher that does not exist yet.
- **`publishedAt`** is set automatically the first time an entry becomes `published`, unless the input provides it. It is fixed: unpublishing and publishing again keeps the original value. It can be edited by hand, including past dates (to import WordPress content with its real dates). A future date with status `published` is refused: that is `scheduled`.
- `updatedAt` is independent and changes on every save.

### Trash

- Any entry can be trashed (`deletedAt`), whatever its status.
- Restoring returns the entry as `draft`, even if it was published, so nothing is published again by accident (as WordPress does since 5.6). `publishedAt` is kept.
- If another entry took the slug while this one was in the trash, restoring fails with a clear error: the editor decides which entry keeps the slug instead of the restored one silently getting a new URL.

## Consequences

- Published URLs are stable by default, and the slug history is ready for redirects.
- Drafts get readable slugs without any work from the author, and typed slugs are forgiving.
- Single-language sites pay nothing for i18n, and adding a locale later does not touch existing content.
- Imports from WordPress keep their dates.
