# @coreleaf/db

## 0.6.1

### Patch Changes

- 5294623: Collections can order their entries by hand: `supports.sortable`. The admin's list of a sortable collection opens in that order and drags entries by a handle, with the pointer or the keyboard, or moves them with Move up, Move down and Move to position; the tree of a hierarchical collection drags its siblings too. Theme queries and the API order by `position` in either kind of collection.
- 00ead81: SQLite connections set `PRAGMA synchronous = FULL` explicitly, whatever the default SQLite was compiled with: every commit is synced to the disk. A restored database is prepared the same way.
- Updated dependencies [2baf026]
- Updated dependencies [5294623]
  - @coreleaf/schema@0.6.1

## 0.6.0

### Minor Changes

- 8fd816d: `cms backup` writes a `.tar.gz` of a running SQLite site, which any `tar` opens: the database, the uploaded plugins and themes, the local media and, when asked, the bucket's; never the encryption key. A deleted data's copy whose snapshot file is gone shows as not available.
- 18bce69: `cms restore` puts a backup on an empty, stopped site; without the backup's key, `--without-key` leaves the secrets out and System lists them. A secret a plugin makes can be declared `"generated": true`.
- c99774c: A core update with migrations pending copies a SQLite database first (`VACUUM INTO`, mode 600, the three most recent kept), and does not migrate without the copy; the log and System say where it is.
- 782be06: The core's mail (ADR 0059): `mail` in `cms.config.ts` sets one SMTP server, TLS required. A plugin with the new `mail:send` permission queues a message with `context.mail.send` (bare recipients, a one-line subject, plain text, an optional reply-to), delivered from the site's address by a job of the core with retries, limited per plugin and hour, and deleted once delivered or at most 7 days later. Job names that start with `cms:` are the core's.
- ed43989: `Secure` cookies and HSTS follow `CMS_BASE_URL` (`https:`), never on localhost; `GET /api/health` asks the database (`pingDatabase`) and answers 503 `unavailable` when it does not answer.
- 1228d53: A user's last sign-in (ADR 0052): a column of the user with its migration, set on each successful sign-in, and `lastSignInAt` in the user's response for whoever manages users.
- 058f8ed: Image variants are WebP, with one at the image's own width up to 1,920 px; `src` and `srcset` list variants only, link previews never get a WebP, and `cms media process` regenerates the variants of the older recipe.
- 33a090f: Reads across collections (ADR 0051): `GET /api/entries/counts` (live entries by collection and status) and `GET /api/entries/recent` (the last edited), as the user may see them, never the trash. Their contracts are `overviewApi` in `@coreleaf/sdk/overview`.

### Patch Changes

- Updated dependencies [18bce69]
- Updated dependencies [2ea6bff]
- Updated dependencies [afd868f]
- Updated dependencies [a859970]
- Updated dependencies [782be06]
- Updated dependencies [97e58d7]
- Updated dependencies [5ed7e08]
- Updated dependencies [3cad8da]
- Updated dependencies [38bc7f4]
- Updated dependencies [058f8ed]
- Updated dependencies [014e46b]
- Updated dependencies [5df85b8]
- Updated dependencies [e8eb451]
- Updated dependencies [b4f41e4]
- Updated dependencies [321ddc9]
- Updated dependencies [ff98f01]
- Updated dependencies [7f8b80e]
  - @coreleaf/schema@0.6.0

## 0.4.0

### Minor Changes

- d3fd9af: Pages, posts, categories and tags are declared by the bundled plugins `@coreleaf/plugin-pages` and `@coreleaf/plugin-posts`, which take over a site's stored definitions at boot without moving any data (ADR 0045).

  Breaking changes (0.x):
  - The setting `posts.permalink` is now `plugin.@coreleaf/plugin-posts.permalink`. Its stored value moves at boot; the old key is still read from `cms.config.ts` and from a config import, with a notice.
  - `cms.config.ts` refuses the slugs `pages`, `posts`, `categories` and `tags`, and the `pages` key.
  - `posts: false` is deprecated: use `plugins: { disabled: ["@coreleaf/plugin-posts"] }`. A plugin turned off there cannot be activated from the admin.
  - `BUILT_IN_COLLECTIONS`, `POSTS_TAXONOMIES` and `PostPermalinkSchema` are removed from `@coreleaf/schema`.
  - A plugin in the API lists says whether it is `locked`: `"required"` (the site needs it: `pages`) or `"config"` (turned off in `cms.config.ts`).
  - A plugin whose tables or content types need a confirmed change stays active and waits at boot, instead of being made inactive.
- What a forms plugin needs from the core. Public forms whose fields come from data, within the core's limits (ADR 0040), and the core's page for a refused plain form; a dropped submission is answered as an accepted one and counted in System. `http:fetch` to the host of a setting (ADR 0034). A plugin's own capabilities, admin-only, while it runs (ADR 0009). Routes that answer a file, streamed, with a name the core builds (`download`), a route's own 404 and 409 (`routeError`) and `no-store` on every plugin route (ADR 0038). Orders, keyset pages, counts and ranges on plugin tables (ADR 0035); `links.entryPath`; `settings.setSecret` and `secretStatus` (ADR 0039). The honeypot is hidden by the core's stylesheet, not by an inline style the public policy refused.
- 217897e: A site without a front page and without an index (a landing site with posts deactivated) answers `/` with the theme's 404, never cached, and System and Reading show `front_page_missing`. The posts page without an index shows its own content. Deactivating a plugin shows the addresses its content types stop serving and, when `/` would be left empty, offers a page as the front page in the same step (ADR 0046). Breaking (0.x): the deactivation's dry run gains `routes` and `frontPage`, and `blockUses` may be 0.
- 4286913: A `member` role without capabilities, for people who sign in to the public site: never an author, told the admin is not for them. The public site reads who visits from the session's signed cookie (60 s), without the database, and serves members cached pages privately; the admin's API still reads the session from the database. SQLite migrations run with foreign keys off and are checked afterwards, so rebuilding a table never cascades.
- 2db35da: Plugins' blocks in the core and the public render (ADR 0036): the namespace stored in `cms_plugins` and claimed once per package; installed plugins' blocks registered from their manifests, active or not; renders of running plugins, nothing for the others; a module whose blocks do not match `plugin.json` is refused; plugin changes empty the page cache.
- 5011c4d: The uses of a deactivated plugin's blocks are counted (ADR 0036): deactivating asks for confirmation when entries use them, System shows how many entries do, and a save recounts. Site notices may carry a `count`.
- e0eda13: Plugins declare their own collections, taxonomies and singletons in `plugin.json`, with the `content:define` permission. Their slugs are claimed at install; the definitions are applied at activation, adding before the plugin's code runs and removing after it runs, and an update whose code fails takes back only what it added. While the plugin does not run, its content stays editable in the admin but is not served: no page, no API for anonymous readers, no sitemap entry, no filter terms, no redirect to it, and menus hide it with the reason `pluginInactive`. Uninstalling keeps its content detached, and installing the same package again brings it back.
- 940a76e: Plugins' scheduled jobs (ADR 0041): `definePlugin({ jobs })` with one-off jobs queued by `context.jobs.enqueue` and recurring ones by interval, in the `cms_jobs` table, taken with a lease, at most four at once per process, with a timeout per attempt, retries with backoff and a dead state. System lists them, with "Retry" for a dead job. Needs `jobs`.
- 93d0c66: Add the plugin lifecycle (ADR 0033): install, approve, activate, deactivate and uninstall, with safe boot and `CMS_SAFE_MODE`. A plugin's context grants only what its approved permissions allow (ADR 0034); a plugin that fails to load is left deactivated with the `plugin_failed` notice of System.
- 45c9cff: Plugins keep redirect rules (`redirects`, ADR 0038): `context.redirects` adds, changes, lists and removes exact or prefix rules, checked when saved (reserved paths, published pages, owners, cycles, 10 000 per plugin), stored in `cms_redirects` and applied from memory after the routes and the slug history while the plugin runs.
- 667f7c0: Plugin columns take a constant `default`, so a `notNull` column can be added to an existing table. Copies of a plugin's tables are kept two per plugin, listed and deletable. Activation failures say which step failed: the module, the migration of its tables, or `activate`.
- 4fdcf26: Add plugin tables (ADR 0035): the `cms_plugins` and `cms_plugin_migrations` core tables, the table segment assigned at install, the plan and dry run of a plugin's declared tables, a copy of only its tables before a change, restore and drop, and the typed repository through which a plugin reaches its own tables.
- 17e911e: Installing again a plugin whose data was deleted offers to restore its tables from the copy taken then, after a dry run that counts the rows it brings back.

### Patch Changes

- Updated dependencies
- Updated dependencies [d3fd9af]
- Updated dependencies [4bc7ab0]
- Updated dependencies [c4b074c]
- Updated dependencies [941878c]
- Updated dependencies
- Updated dependencies [a60aed6]
- Updated dependencies [4286913]
- Updated dependencies [5e14f12]
- Updated dependencies [5c15799]
- Updated dependencies [4e83a5f]
- Updated dependencies [099a322]
- Updated dependencies [6382a65]
- Updated dependencies [67fed65]
- Updated dependencies [632c568]
- Updated dependencies [e0eda13]
- Updated dependencies
- Updated dependencies [a97e365]
- Updated dependencies [79ae2a1]
- Updated dependencies [93d0c66]
- Updated dependencies [2213e28]
- Updated dependencies
- Updated dependencies [45c9cff]
- Updated dependencies [667f7c0]
- Updated dependencies [713dc5c]
- Updated dependencies [17e911e]
- Updated dependencies [6c96182]
- Updated dependencies [808ef4d]
  - @coreleaf/schema@0.5.0

## 0.3.0

### Minor Changes

- 9dfb4fa: Entries choose a named template (ADR 0027). The new `template` column is kept in revisions and rendered through the template hierarchy. A write accepts `null`, a template the active theme offers for the collection, or the stored value unchanged; anything else is refused with `template_not_offered` on `body.template`.

  `GET /api/collections/:collection/templates` lists what the active theme offers. `countEntryTemplates` counts the chosen templates in one grouped query.

  The entry form has a Template selector in its side column, with a notice when the active theme does not offer the stored template, and the template takes part in the conflict merge. "Merge and save" no longer reverts a slug the other person changed.
- a0b777c: Image variants of fixed widths (320–1920 px) made with sharp on upload and by `cms media process`, with the EXIF orientation applied; recorded in the new `cms_media.variants` column, returned by the media API, served only under their recorded keys, deleted with their media, and used by the render for `srcset` (the original only up to 2,560 px) and `src` (the largest variant up to 1,280 px).
- 0de28d3: Menus: their contract and their tables.
  - **`@coreleaf/schema`:** menu items point to an entry, a term, a collection's archive or a custom URL (the rule of links). A menu has at most 200 items and nests one level; labels are at most 120 characters and URLs 2048.
  - **`@coreleaf/db`:** `cms_menus`, `cms_menu_items` and `cms_menu_locations` on SQLite and Postgres, with their repository. Deleting an entry or a term deletes its items, and their children move up. Menus move with the site's language.
- f7eee77: The menus service and its API.
  - **`/api/menus`:** saves a menu whole, with its version. New items get ids, and each item says what it points to now and why it is hidden.
  - **`/api/menu-locations`:** assigns menus to the active theme's locations.
  - **Rendering:** `MenusService.forLocation` returns only what shows, with the tags of the page cache.
  - **Dry runs:** deleting an entry for good asks to confirm when it is in a menu, a term's usage lists its menus, and deleting a menu that fills locations asks to confirm.
  - **Appearance:** the activation summary lists the new theme's locations without a menu.
  - **Entry lists:** they accept `ids`.
- 35ddee3: Add URL, email and location fields to collection contracts, storage, generated forms and the collection builder. Render public links and locations using a configurable external map URL, without loading map scripts or tiles. Include field definitions in configuration round trips and keep the admin initial bundle within its existing budget.

  The media list's `mime` filter takes several exact types or families separated by commas, and the media picker filters by its field's `accept` on the server.
- 35ddee3: Add opt-in, indexed public listing filters for first-level number, date, boolean, select, term and location fields. Share normalization across API lists, template queries, native HTML forms and page-cache keys. Include dry-run index changes, collection-builder controls, translated base-theme forms and isolated SQLite/Postgres integration coverage.
- 2982979: The public pipeline: every `GET` or `HEAD` outside `/admin`, `/api`, `/assets` and `/media` is a page of the site, with 405 for other methods, 301 for a trailing slash, `?page=1` and old slugs, 404 for unknown paths and invalid pages, and the core's 500 when a template throws. Every answer carries the public Content-Security-Policy and the security headers; redirects are built on `CMS_BASE_URL`. `renderDocument`, `renderCorePage` and `createRenderErrorLog` in `@coreleaf/render`; `createPublicSite` and `webStreamOf` in `@coreleaf/core`; `lastHolderOfPath` and `publishedEntryPage` in `@coreleaf/db`.
- ec7b131: The route's entry carries its terms, and the base theme links them.
  - **Terms:** term fields and the terms assigned through the collection's taxonomies come with their pages, read in one query.
  - **Base theme:** posts show their categories and tags. The posts' index takes the posts page's title. Numbers keep their decimals.
- 358ea3a: Public paths for collection archives and terms. `cms_routes` gains a `kind` (`entry`, `archive`, `term`) with a check per kind; existing rows become entry routes. Collections take `archive: true` for a listing at `/<collection>`, and taxonomies take `routing: false` for terms without public pages. Term pages live at `/<taxonomy>/<term slug>` and follow renames with a redirect. `findRoute` now returns any kind of route (`PublicRoute`), and the routing dry run reports `archive`.
- f3d0330: Public pages carry a description, a canonical URL from the base URL, Open Graph with the featured image and the feed's link. The site serves `robots.txt`, `sitemap.xml` (an index above 50,000 URLs) and the posts' RSS feed at `feed.xml`. New setting `site.tagline`. Every API request body but an upload's is limited by `CMS_MAX_JSON_BYTES` (2 MiB by default): over it, 413 `payload_too_large`.

  The entry form's "Preview" button shows a saved entry's page with its unsaved values in a named tab: `POST /api/preview/collections/:collection/entries/:id`, a form body holding JSON (`form()` in the SDK), never cached.

  Settings → Reading: the front page (latest posts or a static page), the posts page, entries per page and "Discourage search engines".
- e0c9cd2: Template data runs the queries of templates with the visitor's access.
  - **Core:** `createTemplateData` runs the queries, with their tags, the media ids they show and the notices of what it worked around.
  - **Entries repository:** it filters by slug and by term sets, and sorts by title.
  - **db helpers:** `termIdsBySlug` and `getMediaByIds`.
  - **Indexes:** one for each order of public listings.

### Patch Changes

- 35ddee3: Allow editing stored collection and singleton definitions after additive schema defaults change their normalized hash. Compare definitions under the current schema while preserving the transactional stale-plan guard and checking the integrity of the stored hash.
- Updated dependencies [9dfb4fa]
- Updated dependencies [a0b777c]
- Updated dependencies [cb374dd]
- Updated dependencies [0de28d3]
- Updated dependencies [35ddee3]
- Updated dependencies [b747812]
- Updated dependencies [35ddee3]
- Updated dependencies [3c1cffb]
- Updated dependencies [13c70fe]
- Updated dependencies [d47a5a2]
- Updated dependencies [ec7b131]
- Updated dependencies [358ea3a]
- Updated dependencies [f3d0330]
- Updated dependencies [fa6b189]
- Updated dependencies [51ebd71]
- Updated dependencies [25e0760]
- Updated dependencies [172e521]
- Updated dependencies [f2ee650]
- Updated dependencies [44438c5]
  - @coreleaf/schema@0.4.0

## 0.2.0

### Minor Changes

- d89653d: At boot, once, the media used in already stored rich text is registered, so it cannot be deleted either.
- f456d53: `CMS_DATA_DIR` (default `./data`) gives the defaults of the database and the uploads; `CMS_ENCRYPTION_KEY` or the key file `<CMS_DATA_DIR>/encryption.key` is the key of the secrets entered in the admin (ADR 0025), and `cli key generate` creates the file. `@coreleaf/core` encrypts secrets with AES-256-GCM (`encryptSecret`, `decryptSecret`, `parseEncryptionKey`); `@coreleaf/db` adds `listSettings`.
- 1b03167: Definition changes are planned, then applied. `?dryRun=true` on creating, changing or removing a collection, singleton or taxonomy answers the plan and its `planHash` without changing anything; applying requires `?expectedPlanHash=` and answers 409 `plan_changed`, with the new plan, when the plan computed under the schema lock is no longer that one. **Breaking:** applying without a planned hash is refused. A collection's dry run reports fields made required with the published entries that have no value, and taxonomies no longer supported with their hidden assignments (`countPublishedWithout`, `countTermAssignments` in `@coreleaf/db`). The SDK describes the dry run with `MigrationDryRunSchema` and `TaxonomyDryRunSchema`, and the error code `plan_changed`.
- 2f33227: Entries can be searched with `q`: text in the slug or the collection's `slugSource` field, A–Z in either case, wildcards as text, the same on SQLite and Postgres. `GET /api/authors` lists the public profiles of the users (id and name) for whoever may see others' entries (`content:read_private`).
- 99a5a20: Entries of hierarchical collections move with `POST /api/collections/:collection/entries/:id/move` (`MoveEntryInputSchema`: `parentId`, `before` or `after` a sibling, `expectedVersion`), which renumbers the siblings in one transaction and asks to confirm changed published addresses. Breaking: `PATCH` and `UpdateEntryInputSchema` no longer take `parent` or `position`. A conflict with a stale `expectedVersion` carries `details: { reason: "stale_version", currentVersion }`; `ConflictError` takes `details`.
- 0b870cc: `cms media process` processes the images stored without `sharp`. A re-encoded image gets a new key (`-p` before the extension): the new file is written, the row updated, then the old file removed. Files that cannot be removed, here or when media are deleted, are recorded in `cms_media_orphans` and removed on the next run.
- e425a0d: Each media item records the storage that holds its file (`storage`: `local` or `s3:<id>`); media of another storage answer 404. The media library filters by name with `q`, ignoring case and accents.
- f8090cc: A password an admin sets for another user must be changed at the next sign-in (`must_change_password`, migration `must_change_password`): until then the API answers 403 `password_change_required` to everything but `GET /api/me` and `POST /api/me/password`. Users and `/api/me` carry `mustChangePassword`. Every user changes their own name with `PATCH /api/me` (`UpdateOwnAccountInputSchema`) and their own password with `POST /api/me/password` and the current one (`ChangeOwnPasswordInputSchema`); the other sessions end.
- 3fd1350: The server validates rich text with the base nodes and marks (`createBaseContentRegistry`): links limited to safe addresses, embeds limited to YouTube and Vimeo and stored normalized, images required to have an alternative text to be published. Media used inside rich text cannot be deleted. New table `cms_content_media`.
- 0f8f21b: Entry search (`q`) ignores case and accents: "jose" finds "José", the same on SQLite and Postgres. `foldForSearch` in `@coreleaf/schema` folds the text; entries keep a folded search label, filled for existing entries at boot in resumable batches.
- a1f7dc0: Settings service with encrypted secrets (ADR 0025): `createSettingsService` lists and changes settings with `settings:manage`, stores secrets entered by value encrypted, and reports secrets it cannot decrypt as errors. `cms.config.ts` takes a `settings` block, checked at boot and typed in `defineConfig` from `SiteSettingsSchema`. The config status reports each secret's `source`, `locked` and `error`; `deleteSetting` joins `@coreleaf/db`.
- 2190802: Entry responses carry their `route` (`{ path, live }` or `null`), and `GET /api/site` gives the site's name, URL and language. Changing the site's language moves its content to the new locale after a confirmation. `CMS_MAX_UPLOAD_BYTES` (64 MB by default) is the hard upload limit: the upload route's body limit and the ceiling of `media.maxBytes`.

### Patch Changes

- 5b4542d: Removing a collection deletes the revisions, routes and term assignments of its entries. SQLite migrates with foreign keys off, so their cascades did not run: the rows were left behind, and every later migration on that database failed its foreign key check.
- Updated dependencies [dad1bd7]
- Updated dependencies [4a8ee07]
- Updated dependencies [36a1d42]
- Updated dependencies [99a5a20]
- Updated dependencies [c8991dd]
- Updated dependencies [5418be6]
- Updated dependencies [0e8bd4a]
- Updated dependencies [e0c6509]
- Updated dependencies [69e5414]
- Updated dependencies [2cbcff0]
- Updated dependencies [f8090cc]
- Updated dependencies [3fd1350]
- Updated dependencies [0f8f21b]
- Updated dependencies [f2b2c58]
- Updated dependencies [4341b34]
- Updated dependencies [a1f7dc0]
  - @coreleaf/schema@0.3.0

## 0.1.0

### Minor Changes

- a48c8a9: Collection and singleton tables: table descriptions, DDL for SQLite and Postgres, migration plans with a dry run, and `applyMigration` with snapshots, history and retention.
- 72a358f: Config import (ADR 0010): `registry.importDefinitions` and `config.import`, with a full database snapshot (`snapshotDatabase`) and a schema lock across processes (`acquireLease`, `releaseLease`).
- e2474ff: Roles and capabilities (ADR 0009): every service operation takes an `actor` and checks its capabilities; `createCapabilityRegistry`; entry visibility filters and a users repository in `@coreleaf/db`.
- 05a4a09: Collection registry (code and runtime collections) and entries service: validation by status, slugs, locales, `publishedAt`, hierarchy, references, trash and revisions. `@coreleaf/db` adds `isSlugConflict`.
- 1f207f8: Better Auth adapter on the CMS executor (`authAdapter`) and `authSchemaOptions` for the CMS auth tables (ADR 0014).
- c87e001: Core tables for SQLite and Postgres with drizzle-kit migrations, `createDatabase`, `uuidv7` and test helpers for both dialects.
- c7b69af: Test support: the task 0 fixtures as `@coreleaf/schema/fixtures` (development condition only), and `createTestDatabaseUrl` in `@coreleaf/db/testing` for tests that boot a whole server on SQLite or Postgres.
- 60316e6: Sessions and transactions (`sessionOf`, `transaction`), the entries repository (`entriesRepository`) and queries for slugs, references, revisions, settings and stored definitions.
- 9fd0473: Entry lifecycle hooks in the entries service, and optimistic concurrency: `cms_entries.version`, `expectedVersion` in the update input (ADR 0008).
- b348839: Entry slugs and locales: `slugSource` on collections, `slugify`, `EntrySlugSchema`, `LocaleSchema`, `RESERVED_ENTRY_SLUGS`; `cms_entries.slug_manual` and the `cms_slug_history` table.
- dfc37ab: HTTP API (ADR 0017): route registry with Zod schemas, one error shape, origin check for cookie sessions, routes for entries, definitions, terms, singletons, media, users and hook events, and media files served under `/media/`. `media` is a reserved path prefix.
- 5235815: Minimal media (ADR 0015): storage driver interface and local driver, media service with streamed size limit, checksum and type check, and media in use protected by the service and `ON DELETE RESTRICT`.
- 315b866: Routes and permalinks (ADR 0016): `cms_routes` kept by the entries service, built-in pages, posts, categories and tags, `cms.config.ts` loaded at boot, and `renamedFrom` for fields defined in code.
- 7a38fc7: `findReferenceIssues` checks references between collections, taxonomies and singletons as a whole. `cms_slug_history` covers entries and terms (`subject_type`, `subject_id`); `recordSlugChange` and `slugHistory` take a subject, and `deleteSlugHistory` is new.
- d1cadd4: Singleton repository, terms and entry terms (with the dry run of a term delete), taxonomy definitions, and a `term` filter on entry lists. Stored entries carry their `terms`.

### Patch Changes

- Updated dependencies [79edc8b]
- Updated dependencies [521dac6]
- Updated dependencies [c7b69af]
- Updated dependencies [b348839]
- Updated dependencies [23b8dde]
- Updated dependencies [dfc37ab]
- Updated dependencies [d2de5fa]
- Updated dependencies [c8bf824]
- Updated dependencies [214fe00]
- Updated dependencies [40ecf41]
- Updated dependencies [7a38fc7]
  - @coreleaf/schema@0.2.0
