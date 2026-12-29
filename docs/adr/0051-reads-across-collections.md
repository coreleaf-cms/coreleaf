# 0051. Reads across collections

- Status: Accepted
- Date: 2026-12-21
- Amends: [0017](0017-http-api.md)

## Context

The admin's new dashboard shows how many entries each collection has by status, the drafts the user can see, and the last entries edited across collections. The API read one collection at a time: the figures took a request per collection and status, and the recent entries a request per collection merged in the browser, both growing with the site. The owner chose two general reads over one made for the screen, so the headless API of phase 6 can reuse them, and asked that both answer exactly what the user may see.

## Decision

- **`GET /api/entries/counts`** answers `{ items: [{ collection, status, count }] }`: the live entries by collection and status, one grouped query.
- **`GET /api/entries/recent?limit=`** answers `{ items: [{ collection, entry }] }`: the live entries edited last across collections, newest first, each as the entry routes answer it (its author's public profile included). `limit` is 10 by default and 50 at most; another value is a `400`.
- **What each user sees** is what the entry list shows them, with the same condition, now one function of `@coreleaf/db` used by both (`visibilityCondition`): published entries; every live one with `content:read_private`; one's own, whatever their status. Never the trash: neither read counts nor lists a trashed entry, even for those who may see it. A collection whose plugin is not running is left out, except for those who edit content, as `list` does (ADR 0044).
- **Signed-in only:** both are `session` routes. An anonymous caller gets `401`; the public site has no use for them yet.
- **Their contracts are a module of their own** (`overviewApi`, `@coreleaf/sdk/overview`), kept out of `api` like `statusApi`: the admin imports it when the dashboard asks, so its schemas are not in the boot. `API_ROUTES` lists them.
- **In `@coreleaf/db`:** `countEntriesByStatus` and `recentEntryIds` (the ids and collections; the core then loads each entry with its collection's repository, so the values and terms are read as usual). **In `@coreleaf/core`:** `entries.counts()` and `entries.recent()`.

## Consequences

- The dashboard costs three requests whatever the number of collections: the counts, the recent entries, and the collections' definitions it already had. The admin's per-collection count queries are gone.
- `recent` reads up to one list per collection among its results, at most 50 entries in all.
- Scoped capabilities (`content:read_private:posts`) are read as the entry list reads them: unscoped. When phase 6 brings scoped reads, both change with `list`.
