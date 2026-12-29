# 0028. Page cache with tag invalidation

- Status: Accepted
- Date: 2026-12-07
- Amended: 2026-12-07 (the owner's review of the task 0 decisions; a provision for pages that depend on the visitor, for phase 4), 2026-12-09 (implementation, task 5)

## Context

The architecture promises a full-page cache with tag-based invalidation: publishing an entry invalidates only the pages that show it. A page cache has well-known failure modes: keys that any visitor can multiply (`?x=random`), pages stored after the content changed (a render racing an invalidation), stampedes when a popular page expires, private pages served to anonymous visitors, and cached URLs built from the `Host` header. Phase 3 runs in a single process.

## Decision

### The store

- An interface in `@coreleaf/server`, where the public pipeline runs, `PageCacheStore`: `get(key)`, `set(key, page, tags)`, `invalidateTags(tags)`, `clear()`. The in-memory store is the only one in phase 3; a shared store (such as Redis) is a later adapter of the same interface.
- The in-memory store is an LRU bounded in **bytes** (body plus headers), configurable in `cms.config.ts` (`cache: { maxBytes }`, validated by `CmsConfigSchema`), 64 MiB by default; `0` disables the cache, which helps while developing a theme.
- A page larger than 1/16 of `maxBytes` is not stored, so one huge page cannot empty the LRU.

### What is stored

Only answers that are all of these:

- to a `GET` or `HEAD`;
- with status 200;
- to a request without a session cookie (its presence is enough; it is not validated to decide);
- that set no cookie;
- that are not a preview;
- that fit the size limit above.

404, 500, redirects and previews are never stored. A request with a session cookie skips the cache both ways.

### The key

The locale, the path, and **only the query parameters the render reads**: `page` and the filters the route declares (ADR 0032), normalized (decoded, trimmed, repeated values sorted) and sorted by name. Any other parameter is left out of the key and ignored by the render, so it cannot create entries nor change the page. An invalid filter value is dropped before rendering (ADR 0032) and does not enter the key either. Absolute URLs never come from `Host` (ADR 0027), so a forged `Host` cannot change a stored page.

### Pages that depend on the visitor (provision for phase 4)

Decided for phase 4 in [ADR 0042](0042-visitor-dependent-page-cache.md).

Phase 3 implements none of this; it records the shape the contract keeps open, so that phase 4 (memberships, restricted content, forms, per-visitor plugins) adds to it without breaking it.

- A render will be able to declare that its page **depends on the visitor**, in one of two ways: `none` (the page is never stored, like a preview) or `variants` by a small, closed dimension the core computes from the request (for example, a membership level), never a free value taken from a header or a cookie.
- A page that declares nothing keeps the behaviour of this ADR. The declaration travels with the render's result, next to its tags, and is decided by the core, not by the theme.
- With `variants`, the dimension's value becomes part of the key, after the locale, the path and the query parameters above, and the number of values is bounded so the LRU cannot be flooded.
- The rules above (no session cookie, no `Set-Cookie`, status 200) still apply. Phase 4 decides how a visitor without a session gets a level, and whether such pages answer `Vary` or `private`.
- The phase 3 interface (`PageCacheStore` and the result of a render) must leave room for this field: the key is built in one place, and the render's result is an object, not a bare string, so adding the declaration is additive.

### Tags

Collected while rendering: `entry:<id>` for every entry shown (the route's own and those of its queries), `collection:<slug>` for archives and `entries()` queries, `term:<id>`, `menu:<id>`, `singleton:<slug>`.

### Invalidation

- It runs **after the commit** of the change, never inside its transaction: the entries' `after*` hooks (they already run after the commit), and change events that the core emits after the commit for terms, menus, singletons, settings, definitions, the theme and the tokens.
- These events are core-internal listeners, not plugin hooks: the circuit breaker of ADR 0008 never switches invalidation off.
- By tag: entries (created, updated, published, unpublished, trashed, restored, deleted, moved), terms, menus and singletons.
- The whole cache: definitions (collections, singletons, taxonomies), a collection's routing, the posts' permalink, the Reading settings, the site's settings shown on pages (name, locale), the active theme, and the tokens.
- **Generations:** each tag has a counter, incremented on invalidation (a full clear increments a global one). A render records the counters of its tags when it starts; when it finishes, it is stored only if none changed. A render that started before an invalidation of any of its tags is served to its visitor but never stored.
- **Single-flight:** concurrent misses for the same key wait for one render.
- A test lists every hook and change event with its classification (tags, full clear, or no effect on pages), and fails when one appears unclassified.

### HTTP headers

- Anonymous visitors: `Cache-Control: public, max-age=0, must-revalidate`, an `ETag` from the body's hash, and 304 to a matching `If-None-Match`.
- With a session or in a preview: `Cache-Control: private, no-store`.

## Amendment of 2026-12-09: how task 5 implements it

- **Size.** `maxBytes` counts each entry's key, body, headers, ETag and the parameters it read, and one copy of the key per tag in the index, plus a fixed overhead per entry and per tag.
- **The key, in two steps.** A lookup tries the key with every parameter a render may read (`page` today, the filters of ADR 0032 later), then the key of the path alone; the entry stored there lists the parameters its render read, and the request is narrowed to them. A render is stored under the key of what it read: `/about?page=7` is kept as `/about` when the page has no paginated query.
- **No database before a hit.** The site's locale, part of the key, is read once and read again after each full clear; changing it clears the cache.
- **Who changes what.** Entries emit only when the site shows the entry before or after the change: saving a draft that stays a draft drops nothing. `user:<id>` is a tag of every page that shows an entry by that author: a new name or a deletion drops them; a password, role or email change does not. `reading.perPage` and `reading.discourageSearchEngines` empty the cache with the other Reading settings. A setting with no classification empties it too, and a test fails until it has one.
- **The session cookie** is recognised by Better Auth's exact names (`cms.session_token` and `__Secure-cms.session_token`), derived from the same options as the auth instance.
- **No compression.** The server compresses nothing, so the strong ETag of the body is the ETag of what is sent. A compressing proxy in front must weaken or replace it.
- **Clearing by hand.** `POST /api/system/cache/clear` (`settings:manage`, the site's origin) empties it and logs who did it; Settings → System shows pages kept, bytes used of the limit and the hit rate since the server started.
- **Other processes.** `cms config import` run from the CLI in another process does not reach the running server's cache. The server needs a restart to load what it changed anyway, and a new process starts with an empty cache.
- **Time.** Nothing expires by time. Scheduled publishing (phase 6) will need a time-based event that emits `entries:changed` when an entry's moment arrives.

## Consequences

- Publishing shows at once: the pages with the entry's tags are dropped after the commit, and a render that raced the change is not kept.
- Several processes behind a load balancer would each keep their own cache and miss each other's invalidations; that needs the shared adapter, out of phase 3. The same holds for plugins' redirect rules (ADR 0038), served from a map in each process's memory: another process sees a change at its next boot.
- Every new hook or change event needs a cache classification, enforced by a test.
- The cache holds only anonymous, cookie-free pages: phase 3 has no way to cache personalised content, by design. Phase 4 can add pages that depend on the visitor (uncached, or with bounded variants) through the provision above, without changing the cache's contract.
