# 0042. Pages that depend on the visitor in the page cache

- Status: Accepted
- Date: 2026-12-13
- Amended: 2026-12-13 (the owner's review of the details)
- Amends: [0028](0028-page-cache.md)

## Context

ADR 0028 caches public pages for visitors without a session and left a provision for phase 4: a render may declare that its page depends on the visitor, either `none` (never stored) or `variants` by a small, closed dimension the core computes, never a free value from a header or a cookie. Memberships, content restricted by level, is the case that forces it.

## Decision

- A plugin with `cache:visitor` declares a **variation dimension**, such as `membership:level`, with its closed list of values.
- The plugin computes the value from the **session**, without a database query on each request. The value is kept with the session, or derived from data the plugin keeps in memory, and refreshed when it changes.
- A page **declares the dimensions it varies on** in its render result, next to its tags. The cache key adds each declared dimension's value after the locale, the path and the query parameters. Values are bounded, so the LRU cannot be flooded.
- **Who gets cached pages:**
  - Visitors without a session: as in ADR 0028, under the dimension's anonymous value.
  - Signed-in users who are not editors: cached pages of their variant.
  - Editors and anyone who can edit content: never cached, as before.
- A page that declares `none` is never stored, like a preview.
- A page that declares nothing keeps the behaviour of ADR 0028.
- No `Set-Cookie` on a cached response, and the other rules of ADR 0028 stand. Cached responses to signed-in users are `Cache-Control: private` and carry `Vary: Cookie`, so a shared cache never serves one visitor's variant to another.

## Amendment (2026-12-14, phase 4 step 3i): who visits, without the database

The owner's decisions, first part:

- **The session's signed copy.** Better Auth's `session.cookieCache` is on (`compact`, signed with the site's secret, 60 s). The public site reads who visits from it (`getCookieCache`), without the database.
  - Without a session cookie, the visitor is anonymous.
  - A session cookie whose copy is gone, stale or forged costs one read of the database, which renews the copy: that response carries the new cookie, is `private, no-store`, and never comes from or goes into the cache. So at most one read per signed-in user every 60 s.
  - A session Better Auth does not know is an anonymous visitor: the anonymous page, from the cache.
- **The admin's API never trusts the copy:** it reads the session from the database (`disableCookieCache: true`), as before. A revoked session or a changed role stops at once there; the public site sees it when the copy ends, at most 60 s later.
- **Who is who:** an editor is a user whose role has `content:edit`, never served or stored from the cache (`private, no-store`). Any other signed-in user is a member: served cached pages, `Cache-Control: private, max-age=0, must-revalidate` with `Vary: Cookie` and the ETag. A page that varies on nothing is the anonymous page.
- **The variation of the cache is not access control.** Restricted content never goes in data that reaches the public API, the feed or search: a plugin keeps it in its own tables. Filtering the API, the feed and search by level is future work.

## Amendment (2026-12-14, phase 4 step 3i): dimensions

The owner's decisions, second part:

- **Declared in `plugin.json`,** so the core knows them without running code: `visitor: { level: { values: ["free", "pro"], anonymous: "free" } }`, needing `cache:visitor` and a `namespace`. The full name is `<namespace>:<name>` (`memberships:level`). At most 16 values per dimension and 4 dimensions per plugin.
- **A value is never per user.** That is why values are few and declared. Content for one person ("Hello, Ana") needs `ctx.private()` in a block's load: such a page is never stored. A "free" member and an anonymous visitor whose value is "free" share the cached variant.
- **Computed by the plugin, kept a minute.** `definePlugin({ visitor: { level(user, context) } })` must match `plugin.json` (checked at activation, as `cache:visitor` is). Its value is computed once a minute per user, a second at most. A throw, a timeout or an undeclared value gives the anonymous value with a warning; a page that read a dimension then is not stored. A changed level shows when that minute ends. Activating, deactivating or uninstalling a plugin forgets every value. Anonymous visitors never call a resolver.
- **Read by the render.** A template asks with `visitor("memberships:level")`, a block's `load` with `ctx.visitor(...)`; both give `null` when no running plugin declares it. A page is cached once per value of each dimension its render read. The pipeline remembers which dimensions each path's last render read, so a lookup adds the visitor's values to its key before anything reads the database. A render must ask the same dimensions whatever their values: asking is what makes the page vary.
- **Concurrent misses** share a render only between visitors with the same value of every dimension.
- **Headers:** a page that read a dimension carries `Vary: Cookie` for anonymous visitors too, so no shared cache gives a member the anonymous variant; members get `private` as before.
- **Previews** render with the anonymous values for now: an editor previewing restricted content sees the anonymous variant. Noted as future work, with access to the user in a block's load (for personal content) and filtering the API, the feed and search by level.
- **Memberships** is a test fixture (`apps/server/test-plugins/memberships`, plain JavaScript, never bundled nor built): levels and restricted texts in its own tables, a block whose attrs name only the text and the level it needs.

## Consequences

- A page restricted by level is never served from the cache to a visitor of another level: the Memberships test plugin checks it, and checks that anonymous pages stay cached.
- The number of stored pages grows with the number of values of the dimensions a page declares, which is why they are closed and small.

## Amendment (2026-12-23, ADR 0036): a personal block in the layout

A block whose load calls `ctx.private()`, or fails, keeps its page out of the cache, as before. When that block is in content the layout renders, it is on every page: System says so in a notice of its own ("a personal block in the layout"), with the block and the place, so the admin sees why no page is cached.
