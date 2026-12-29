# 0016. Routes and permalinks

- Status: Accepted
- Date: 2026-12-05

## Context

Phase 1 ships pages and posts as built-in collections (task 10), and phase 3 renders them. Each entry needs one public URL, decided before anything is rendered:

- Pages and posts both want short URLs (`/about`, `/hello-world`), like WordPress. A page and a post with the same slug would claim the same URL.
- Slugs are unique per collection and locale (ADR 0012), not across collections, so the slug alone cannot settle who owns a URL.
- URLs change: a slug is edited, a page moves under another parent, a collection gets a new pattern. Old URLs must keep working through 301 redirects (phase 3).

Solving collisions at render time, as WordPress does with its rewrite rules, makes the answer depend on the order of the rules and is invisible until someone visits the URL.

## Decision

### Patterns

- **Pages:** fixed pattern `/:path`, the slugs of the page's ancestors and its own (`/about/team`). It cannot be configured; `cms.config.ts` that tries to fails at boot.
- **Posts:** the site's permalink setting, default `/:slug` (WordPress's "Post name"). In phase 1 it is set in `cms.config.ts` with `posts: { routing: { pattern } }`; from phase 2 it is the setting `posts.permalink`, edited in the admin or locked in `cms.config.ts` with `settings: { "posts.permalink": … }` (ADR 0025).
- **Other collections**, from code or from the admin: default `/<collection slug>/:slug`, like WordPress custom post types, configurable with `routing.pattern`, even as `/:slug`. `routing: false` means no public URL.
- **Params in phase 1:** `:slug`, `:id`, `:year`, `:month` and `:day` (of `publishedAt`, in UTC) and `:path` (hierarchical collections only, never with `:slug`). Field values are not route params: a field change would move URLs silently.

### Routes table

- `cms_routes (id, locale, path, entry_id, collection)`, with a unique index on `(locale, path)` and one row per entry. A path belongs to one entry per locale, whatever its collection.
- The entries service keeps it in the same transaction as each write:
  - Publishing an entry, or changing the slug, parent or `publishedAt` of a published one, computes its path and inserts or moves its row.
  - Unpublishing, trashing or deleting removes it.
  - When a page changes slug or parent, the paths of its descendants are recomputed too.
  - The parent changes only by a move (ADR 0017, amended in phase 2 task 5). A move that changes published paths needs confirmation like a pattern change, with the same rules for collisions, and the old paths go to `cms_slug_history`.
- **Collisions**, when the path belongs to another entry of any collection:
  - A generated slug gets `-2`, `-3`… until the path is free. The slug of the entry changes with it.
  - A slug written by hand is never changed silently: publishing fails with a `ConflictError` that names the entry holding the URL. A draft can keep that slug; publishing is what needs the URL.
- **Pattern changes:** a new pattern for a collection with published entries recomputes its routes. Like any definition change, it has a dry run (`routes: { changed, suffixed, conflicts }`) and needs confirmation (`confirm` at runtime, `CMS_CONFIRM_DESTRUCTIVE` for code definitions at boot). A hand-written slug that would collide refuses the change.
- `cms_slug_history` also stores the previous path, so phase 3 can answer 301 redirects straight from it.
- Two collections with the same pattern are not an error at boot, only an informational notice: the table resolves their collisions.
- **An entry's route in the API (phase 2, task 6b):** every entry response carries `route: { path, live } | null`. `path` is relative to the site's URL (`GET /api/site`). `live: true` when the route is in `cms_routes` and served; `live: false` for the path it will have once published (drafts, entries in review), computed by the server with the rules of publishing: today's date when it has none, its ancestors' slugs, and the `-2` suffix when a generated slug's path is taken. It only reads. `null` when the collection has `routing: false`.

### Disabled and detached collections

- `posts: false` disables posts with its taxonomies, categories and tags. They become detached (ADR 0013): their content and terms are kept, they are not served, and their routes are removed. Enabling posts again brings them back and rebuilds their routes.
- If the site defines a taxonomy named `categories` or `tags` while posts is disabled, it reuses the stored terms.
- A relation, `term` field or `supports.taxonomies` that points to something disabled or detached fails at boot with a message that names the field and says what to enable or remove.

### Renamed fields in code

- A field defined in code can declare `renamedFrom`. Against the stored definition: the old field exists and the new one does not → the column is renamed; the new one exists and the old one does not → nothing to do, and the log says `renamedFrom` can be removed; both exist → boot error.
- The declaration confirms its own rename; other destructive steps in the same change still need confirmation.

## Consequences

- Who owns a URL is decided when publishing, visibly, and phase 3 resolves a request with one indexed lookup.
- Publishing can fail because of another collection's entry. The error names it, so the editor can change one of the two slugs.
- Every write of a published entry does a few more queries, and moving a page with many descendants rewrites all their routes in one transaction.
- Routes are derived data: they can be rebuilt from the entries at any time.
- Changing a collection's pattern is not atomic with its DDL migration: the routes are rebuilt in their own transaction right after it.
- Dates in URLs use UTC until the site has a timezone setting.

## Note (2026-12-16, phase 4 step 5a-3)

Pages, posts, categories and tags are declared by the bundled plugins `@coreleaf/plugin-pages` and `@coreleaf/plugin-posts` (ADR 0045). The permalink of posts is their plugin's setting `plugin.@coreleaf/plugin-posts.permalink` (ADR 0047), and `posts: false` turns that plugin off: its content types stay registered and not served, instead of becoming detached.
