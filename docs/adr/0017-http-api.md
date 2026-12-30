# 0017. HTTP API

- Status: Accepted
- Date: 2026-12-05
- Amended: 2026-12-05 (issue locations, the `header` location, `config_invalid`); 2026-12-07 (definition changes are planned, then applied: `planHash`, `plan_changed`); 2026-12-09 (the limit of request bodies)

## Context

Phase 1 needs an HTTP API over the core services (task 11): the admin of phase 2 and headless sites use it, and phase 6 publishes it as OpenAPI. Constraints:

- Collections can be created and changed at runtime, so the API cannot be a fixed list of routes per collection.
- Every input is validated, and every error has the same shape whatever the service that raised it.
- The session lives in a cookie (ADR 0014), so requests that change data are exposed to cross-site request forgery.
- Media files are user uploads served from the site's own origin.

## Decision

### Route registry

- Every route is declared once with its method, path, access, Zod schemas for `params`, `query` and `body`, its response schema and its handler. The same declaration mounts the route on Hono and describes it for OpenAPI (phase 6). A test checks that every route mounted on the app is in the registry; routes served by a library (Better Auth's `/api/auth/*`) are declared as external.
- Routes are generic: `/api/collections/:collection/entries`, checked against the schema registry on each request. A collection created through the API works without a restart. For documentation, a generic route lists its variants per definition, with the concrete schemas of each, computed from the schema registry when it is described.
- Access is a gate in front of the services: `public`, `session` (signed in) or a capability. The services still check the finer capabilities (per collection, own or others' content).
- In development and tests, every JSON response is checked against its schema; a mismatch is a 500.

### Errors

Every error response has the shape `{ "error": { "code", "message", "issues"?, "details"? } }`. `code` is the stable code of the core errors:

| `code`                                      | Status                                                      |
| ------------------------------------------- | ----------------------------------------------------------- |
| `validation`                                | 400                                                         |
| `unauthenticated`                           | 401                                                         |
| `forbidden`                                 | 403                                                         |
| `not_found`                                 | 404                                                         |
| `conflict`, `migration_needs_confirmation`  | 409                                                         |
| `payload_too_large`                         | 413                                                         |
| `hook_rejected`, `migration_not_applicable` | 422                                                         |
| `config_invalid`                            | 422, with the problems of each file in `details.files`      |
| `rate_limited`                              | 429, with `Retry-After`                                     |
| `not_implemented`                           | 501                                                         |
| `import_failed`                             | 500, with what was applied and where the snapshot is        |
| `secret_unavailable`                        | 503: a secret setting has no usable value (ADR 0025)        |
| anything else                               | 500 `internal`, with a generic message; the error is logged |

- `issues` lists the invalid fields, with the location first: `body`, `query`, `params` or `header` (`["body", "title"]`, `["query", "limit"]`, `["header", "content-type"]`). Malformed JSON and a body that is not `application/json` are `validation` errors.
- `details` carries what the client needs to act: the dry run of a migration, the references of a media item in use, the capability that is missing, the size limit.
- Better Auth's own 429 is rewritten into this shape with a standard `Retry-After`.

### Cross-site requests

A request that changes data (`POST`, `PUT`, `PATCH`, `DELETE`) and is authenticated by the session cookie must carry an `Origin` equal to the site's (`CMS_BASE_URL`). A missing `Origin` is refused too: browsers always send it with these methods. Requests authenticated otherwise (API keys, phase 6) skip the check. Better Auth checks the origin of its own routes.

### Lists and concurrency

- Lists take `?limit&offset`: `limit` defaults to 20 and is at most 100. A larger value is a 400, not cut down silently. Responses are `{ items, total, limit, offset }`.
- Updates take `expectedVersion` in the body (ADR 0008). Every entry in a response carries its current `version`, so a client always has the one to send. `ETag` and `If-Match` can come later.

### Media files

- Uploads send the file as the raw request body, with its type as `Content-Type` and the name in `?filename=`. The size limit and the checksum apply to the stream as it is read (ADR 0015). `multipart/form-data` can be added if a client needs it.
- `GET /media/<storage key>` serves only keys that exist in `cms_media`; any other path is a 404 without touching the disk. Every response has:
  - `X-Content-Type-Options: nosniff` and the `Content-Type` of the row;
  - `Content-Security-Policy: default-src 'none'; sandbox`, so a file that a browser treats as a document cannot run anything;
  - `Cache-Control: public, max-age=31536000, immutable`: the key contains a UUID, so the content under a URL never changes.
- Every response under `/media/` carries `nosniff` and the sandbox CSP, errors included; error responses are `Cache-Control: no-store`, so a 404 is not cached for a year.
- Images are served `inline`. PDFs are served as `attachment` by default, configurable with the setting `media.pdfDisposition` (`attachment` or `inline`), like `media.maxBytes` and `media.allowedMimeTypes`: edited in the admin, or locked in `cms.config.ts` with `settings` (ADR 0025; in phase 1, `media: { limits }`). A PDF shown inline on the site's own origin exposes it to bugs in the browser's PDF viewer; a site that wants to show its menu or catalog in the browser can accept that risk. When files are served from S3 or a CDN on another domain (phase 2), the risk goes away and `inline` is safe.
- `media` joins `admin`, `api` and `assets` as a reserved path prefix: no entry slug, URL pattern or route can start with one.
- Every route the server mounts starts with a reserved prefix, so no system route hides a content path. The liveness check is `GET /api/health` (it was `/health` in phase 0, which hid a page with the slug `health`). A test walks the mounted routes and fails on any other path.

## Consequences

- One declaration per route keeps validation, documentation and the coverage test in step.
- Generic routes mean a collection's routes cannot have middleware of their own; per-collection behavior belongs in hooks.
- A client must send `Origin` on writes; non-browser clients that use the cookie must set it, and should use API keys once they exist.
- Checking responses against their schemas costs time, so it is off in production.

## Amendment (2026-12-05, phase 2 task 2)

### Issues always point to the request

The services of the core know nothing about HTTP (ADR 0021), so their validation errors carry paths relative to their own input (`["values", "title"]`, `["locale"]`, `["mime"]`). They were sent as they were, against the rule above.

- Each route declares where the input of its service comes from: by default the JSON body when the route has one, else the query; a route can map keys to other places (`mime` → `["header", "content-type"]`) or put a prefix before the rest (`["body", "definition"]`).
- When a handler fails with a validation error, the server puts that location before each issue: `["values", "title"]` → `["body", "values", "title"]`, `["locale"]` on a list → `["query", "locale"]`. The registry's own checks of params, query and body are located already.
- An issue that cannot be located is a bug: in development and tests the request fails with a 500 and the error is logged; in production it is logged and sent under `["body", …]`, so clients keep working.
- `header` joins the locations: `issues` paths start with `body`, `query`, `params` or `header`, and nothing else. The test client of the server checks it on every error response.

### Invalid config files are `config_invalid`

`POST /api/config/import` with files that cannot be imported answered `validation` with issues that pointed to files on disk, not to the request. It answers `config_invalid` (422) instead, with no `issues`: `details.files` lists each file with the issues inside it, `[{ "file": "collections/notes.json", "issues": [{ "path": ["fields", 0, "type"], "message": "…" }] }]`. A problem the registry finds in a definition (a reference to a collection that does not exist) is reported on that definition's file. `cms config import` prints the same problems, grouped by file.

## Amendment (2026-12-05, phase 2 task 4): issue codes

The admin translates errors; `message` is English and technical, and a client must not show it.

- Every issue has a stable `code`, and `params` when a message needs them. The field is additive: a client that reads an issue without a code takes it as `invalid`.
- One function of `@coreleaf/schema`, `issuesFromZod`, gives the codes. The server uses it for the request's own checks and the core uses it for its validations. The admin uses it for its forms' checks before sending. Moving an issue to its place in the request changes only its path.
- Codes from Zod are kept, with their parameters:
  - `too_small` and `too_big`: `minimum` or `maximum`, `origin`, `inclusive`;
  - `invalid_format`: `format`;
  - `invalid_value`: `values`;
  - `invalid_type`: `expected`;
  - `unrecognized_keys`: `keys`.
- An `invalid_type`, `invalid_value` or `invalid_union` on a value that is absent is `required`. Zod reports a missing select option as `invalid_value`.
- Codes of the rules of `@coreleaf/schema`:
  - `decimal` (`decimals`): an exact decimal with too many places, or that is not a number;
  - `too_small` and `too_big`, for the bounds of an exact decimal;
  - `duplicate`: a value repeated in a list.
- Codes of the core's own checks:
  - `not_found`: a reference to something that does not exist;
  - `slug_taken`, `slug_invalid` and `slug_reserved`;
  - `setting_locked` and `no_encryption_key`;
  - `invalid`: any check without a more precise code.
- A `conflict` about a value carries it as an issue: a slug in use is a `409 conflict` with `issues: [{ "path": ["body", "slug"], "code": "slug_taken" }]`, so a form shows it under its field. Other conflicts, such as a stale `expectedVersion`, have no issues.
- `fieldErrors()` in `@coreleaf/sdk` returns issues with their codes, not messages. It takes an `ApiError`, or the issues of a form's own checks located in the request (`["body", …]`): the server's issues and the form's go through one mapper and one table of translations.

## Amendment (2026-12-05, phase 2 task 5): entries list, conflicts and moves

- **Search.** (Superseded by the amendment on search without accents below.) `GET /api/collections/:collection/entries?q=` finds text in the slug and in the collection's `slugSource` field. The letters A–Z match either case; every other character, `%` and `_` included, matches only itself. SQLite and Postgres run the same comparison: SQLite's `lower()` folds only A–Z, and Postgres gets an explicit `translate` of A–Z, because its `lower()` follows the database's locale.
- **Authors.** `GET /api/authors` lists the users' public profiles (`id`, `name`; never the email or the role). It needs `content:read_private`, the capability that already shows others' entries, so an editor can filter by author without `users:manage`.
- **Stale versions.** A `409 conflict` caused by an `expectedVersion` that is no longer the entry's version carries `details: { reason: "stale_version", currentVersion }`, so a client can tell it from other conflicts (an entry in the trash, a slug in use). Conflicts may carry `details` in general.
- **Moves.** `POST /api/collections/:collection/entries/:id/move` with `{ parentId, before | after, expectedVersion }` is the only way to change the parent or the position of an entry. Siblings are named by id, not by index. The server renumbers the siblings in one transaction, without changing their versions. `PATCH` refuses `parent` and `position` with a message that points to the move. Creating an entry still takes them, to place it.
- A move whose new parent changes published addresses answers `409 migration_needs_confirmation` with `details.routes = { changed, changes: [{ entryId, from, to }] }`, computed inside the transaction and rolled back; `?confirm=true` applies it (ADR 0016).

## Amendment (2026-12-05, phase 2 task 5 review): search without accents

- **Search labels.** `q` ignores case and accents: "jose" finds "José". Each entry keeps an internal `cms_entries.search_label`, its label (the `slugSource` value when it is text, else the slug) folded by `foldForSearch` from `@coreleaf/schema`: NFD, combining marks removed, lower case, trimmed, runs of white space as one space. `q` is folded by the same function and matched with an escaped `LIKE` against `search_label` and the slug. The folding happens in JavaScript, so SQLite and Postgres return the same results without depending on a collation. Letters that do not decompose (ø, æ, ł, ß) match only themselves. `LIKE '%q%'` uses no index; acceptable at this scale.
- **Keeping the labels.** The entries service writes the label in the same transaction as every create and update (a restored revision included). `cms_collections.search_source` records what a collection's labels were made of (`<fold version>:<field>`). At boot, and after a change of collections at runtime, the registry compares it with the current source and looks for entries without a label (a partial index); when both match, nothing is read or written. Otherwise it labels the entries in batches of 500, one transaction each, under the schema lease (renewed between batches), saving its cursor in `search_progress` with each batch so a stopped run resumes where it stopped; `search_source` is written after the last batch. The run happens while the site serves: until an entry has its label, `q` still finds it by its slug. Start and end are logged with the collection and the number of entries.

## Amendment (2026-12-06, phase 2 task 6b): the site

- `GET /api/site`, for any signed-in user: `{ name, url, locale }`, the site's name (`null` until set), its base URL without a trailing slash (`CMS_BASE_URL`), and its language (`defaultLocale`). It is not in `/api/me`, which is "who I am". The admin reads it next to `/api/me` for the shell ("View site") and to show entry URLs, and refreshes it after saving the settings.
- The settings response carries the server's own limits: `limits.maxUploadBytes` (ADR 0015).

## Amendment (2026-12-07, phase 2 task 9): plan, then apply

Before this amendment, a non-destructive change to a definition was applied at once, and the dry run was only seen in the `migration_needs_confirmation` error of a destructive one. The collection builder shows the dry run of every change, and what it shows must be what is applied.

- `POST`, `PUT` and `DELETE` on `/api/schema/{collections,singletons,taxonomies}` take `?dryRun=true`: the answer is `status: "planned"` with the same `result` that applying gives, and nothing changes. A planned create still answers 201, the status of its contract; clients read `status`.
- Every answer carries `planHash`: a SHA-256 of the computed plan (steps, row counts, the routes that move, the notices, and the hashes of the definitions; the sample of failing values is left out, their number is in). Applying requires `?expectedPlanHash=`; without it, or without `dryRun`, the request is a `validation` error on `query.expectedPlanHash`.
- Under the schema lock (ADR 0007), the server plans again. When the hash differs (another admin changed the definition, or the counts moved), it answers 409 `plan_changed` with the new plan in `details` and changes nothing. Nobody confirms "37 values are lost" and loses 50. Of two applies with the same hash, one wins; the other plans again, finds a different plan and gets `plan_changed`.
- A destructive plan still needs `confirm`; the two are separate: the hash says which plan, `confirm` says its losses are accepted.
- The dry run of a collection also reports, without blocking, `notices`: fields made required with the published entries that have no value (they stay published but cannot be published again without it), and taxonomies no longer supported with their assignments, which are kept and hidden.
- The CLI and the config import are not affected: an import plans every change of a set and applies it at once (ADR 0010).
- `@coreleaf/sdk` describes the dry run for clients: `MigrationDryRunSchema` and `TaxonomyDryRunSchema`.

## Amendment (2026-12-09, phase 3 task 7): the limit of request bodies

Found while planning the preview: only uploads had a limit. Any other body of the API, JSON or a form, was read whole, so one request could fill the server's memory.

- Every request body under `/api/*` but an upload's has one limit, `CMS_MAX_JSON_BYTES`: 2 MiB by default, at most 32 MiB, checked when the server starts. Uploads keep `CMS_MAX_UPLOAD_BYTES`.
- It is checked before anything reads the body, by Hono's `bodyLimit`, as the first middleware of `/api/*`: routes of the contract, routes that declare nothing, Better Auth's and unknown paths alike. A route with a binary body (an upload) is the only exception today. A route that ever needs more declares it in its contract; there is no higher global limit.
- Over the limit: 413 with the code `payload_too_large` and `details.maxBytes`. The SDK's `fieldErrors` passes `maxBytes` to the form, and the admin says how large a body may be, translated.
- The owner asked for an exception of 10 MiB for `POST /api/config/import`; that route takes no body (it reads the server's config folder), so it needs none.
- Tests: every route of the registry with a body, Better Auth's and an unknown path, over a lowered limit; an entry over 2 MiB; the variable's bounds.

## Amendment (2026-12-21): the error code `unavailable`

`unavailable` (503): the site cannot answer now, such as when `GET /api/health` finds that its database does not respond ([ADR 0054](0054-https-from-the-base-url-and-the-health-check.md)).

## Amendment (2026-12-30, 0.6.1): a manual order without a hierarchy

- **`supports.sortable`.** A collection can order its entries by hand without a parent. Its entries use the same `position` as a hierarchical collection's siblings, at the top level only; `hasManualOrder` in `@coreleaf/schema` says whether a collection has one (sortable or hierarchical).
- **Moves.** The move above works on a sortable collection with `parentId: null`, named neighbours (`before` or `after`) and `expectedVersion`, as it does among siblings. Another parent is refused: the collection is not hierarchical. It needs the same permission as editing the entry, and the change event drops the cached pages that list the collection.
- **Entries never moved** keep no position: they come after every numbered one, by creation date. Moving one numbers the whole level in the order it showed, so turning `sortable` on keeps the order a collection already had. The list orders by `position` with the same tiebreak, creation then id, so what the admin shows and what a move counts agree.
- **Queries.** `orderBy=position` in the list, and `order.by: "position"` in a theme's query, work on a sortable collection too.
- **The admin.** A sortable collection's list opens in its manual order. Up to 200 entries (two of the API's pages) it shows them all, each with a handle to drag it by pointer or keyboard; past that it keeps its pages, and each row's menu has Move up, Move down and Move to position, which look up a neighbour on another page when they need one. With a search or a filter the order shows but does not change. The tree of a hierarchical collection drags siblings the same way.

## Amendment (2026-12-30, 0.6.1): internal routes, and what a template reads

A route may be marked `internal` in its contract: it exists for the admin
alone, the reference says so, and it may change in any version, patch
releases included. A client of the API should not rely on one.

The first is `GET /api/collections/:collection/entries/:id/template-reads`,
for the entry editor's "This page also shows…". It needs permission to edit
the entry, chooses the template as the public site does (the front page, the
posts page, a named template or the collection's own), and answers:

- the singletons and other collections its data block queries, only those the
  user may edit; never the layout's, which every page shares, nor the entry's
  own collection, where the editor already is;
- `showsText: false` only when neither the template, its parts nor the layout
  may show the entry's first rich text field. Any doubt (the entry passed
  whole to a part, a computed key, an analysis that failed) counts as shown:
  a false warning is worse than none. `null` without such a field.

The answer comes from the static analysis the page cache already uses
(ADR 0058): no configuration, and no rendering.
