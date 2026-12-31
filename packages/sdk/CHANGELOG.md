# @coreleaf/sdk

## 0.6.1

### Patch Changes

- 5294623: Collections can order their entries by hand: `supports.sortable`. The admin's list of a sortable collection opens in that order and drags entries by a handle, with the pointer or the keyboard, or moves them with Move up, Move down and Move to position; the tree of a hierarchical collection drags its siblings too. Theme queries and the API order by `position` in either kind of collection.
- f24e109: The entry editor shows what else its page's template reads (singletons and other collections), and says when the template never shows the entry's text. An internal route, `template-reads`, answers it.
- Updated dependencies [2baf026]
- Updated dependencies [5294623]
  - @coreleaf/schema@0.6.1

## 0.6.0

### Minor Changes

- 8fd816d: `cms backup` writes a `.tar.gz` of a running SQLite site, which any `tar` opens: the database, the uploaded plugins and themes, the local media and, when asked, the bucket's; never the encryption key. A deleted data's copy whose snapshot file is gone shows as not available.
- 18bce69: `cms restore` puts a backup on an empty, stopped site; without the backup's key, `--without-key` leaves the secrets out and System lists them. A secret a plugin makes can be declared `"generated": true`.
- 2ea6bff: Scheduled backups: `backups` in `cms.config.ts` uploads a backup to a private bucket of its own every few hours and keeps the newest, with Settings › Backups and a notice when one fails.
- c99774c: A core update with migrations pending copies a SQLite database first (`VACUUM INTO`, mode 600, the three most recent kept), and does not migrate without the copy; the log and System say where it is.
- 782be06: The core's mail (ADR 0059): `mail` in `cms.config.ts` sets one SMTP server, TLS required. A plugin with the new `mail:send` permission queues a message with `context.mail.send` (bare recipients, a one-line subject, plain text, an optional reply-to), delivered from the site's address by a job of the core with retries, limited per plugin and hour, and deleted once delivered or at most 7 days later. Job names that start with `cms:` are the core's.
- 7433696: Forms emails each submission to the addresses a form lists, with the visitor's address as the reply-to (ADR 0059); a submission never fails because of its email. A bundled plugin's new permissions are granted with the core's update, with a notice in System (ADR 0045). Settings › Email shows the mail server read-only and sends a test message to the admin who asks.
- ed43989: `Secure` cookies and HSTS follow `CMS_BASE_URL` (`https:`), never on localhost; `GET /api/health` asks the database (`pingDatabase`) and answers 503 `unavailable` when it does not answer.
- 1228d53: A user's last sign-in (ADR 0052): a column of the user with its migration, set on each successful sign-in, and `lastSignInAt` in the user's response for whoever manages users.
- 76f7323: `GET /api/me` carries the CMS's version (signed-in only), for the admin's sidebar.
- 33a090f: Reads across collections (ADR 0051): `GET /api/entries/counts` (live entries by collection and status) and `GET /api/entries/recent` (the last edited), as the user may see them, never the trash. Their contracts are `overviewApi` in `@coreleaf/sdk/overview`.
- 14c8f28: The status routes leave `api`: `api.system.status` is now `statusApi.system`, and `api.config.status` is `statusApi.config`, exported from the package and from `@coreleaf/sdk/status`, with the site notices' schemas. `API_ROUTES` still lists both.
- ff98f01: A theme declares settings in `theme.json` (`settings`, `settingLabels`, `settingDescriptions`), edited in Appearance › Theme settings (`GET`/`PUT /api/appearance/settings`) and read as `settings.<name>`. The site's logo (`site.logo`) and social links (`site.social`) are core settings, in Settings › General and Settings › Social links, which every theme reads. A setting that holds an image counts as a use of the file: the media conflict's details gain `references.settings`. The base theme shows the logo and the social links, and declares `footer_text`.

### Patch Changes

- e8eb451: A plugin can declare an `icon` in `plugin.json`, a name from the list of lucide's icons the CMS draws; `cms check` warns of one it does not have. The Plugins screen shows it on each plugin, with the version beside the name, the state as a badge, permissions grouped with their full text under "View details", the rarer actions and uninstalling in a "…" menu, filters, and uploads in a modal.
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

## 0.3.0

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
- 5e14f12: Themes and plugins can be read from an uploaded zip, before any of their code runs (ADR 0044): only regular files and folders with safe names, within size limits and without zip bombs, then checked as `cms check --upload` checks them. An uploaded package's server code imports by name only what the server shares (`SERVER_SHARED_IMPORTS`) and Node's modules.

  Admins upload themes and plugins from Appearance and Plugins (`plugins:install`, `plugins.allowUploads`): each version is kept in the data directory with its hash, nothing of it runs until it is activated, and its imports by name load the server's own copies. A package `cms.config.ts` declares wins over an uploaded one, with a notice in System.

  An uploaded plugin updates to a newer uploaded version without a restart: confirming approves its new permissions, its tables are copied before they change, and when the new version fails the copy is restored and the previous version runs again. A deployment that adds permissions waits, still active, for an admin's approval.

  An uploaded plugin's update can be rolled back from Plugins: when the update changed its tables, their copy is restored after a dry run that counts the records created since; otherwise only the previous version's files are used. The site's content is never touched. The version in use and the two previous ones are kept, and "Delete previous versions" frees the rest.
- 4e83a5f: Plugins add admin pages (ADR 0037): precompiled ES modules declared in `plugin.json` (`admin`, with the `admin:ui` permission, renamed from `admin:pages`), checked at install and by `cms check` (only the shared names and their own modules; no bundled React or ReactDOM), served with the plugin's files, and loaded lazily at `/admin/plugins/<plugin>/<page>` through the admin's import map, which shares React, `react/jsx-runtime`, ReactDOM and `@coreleaf/admin-ui`. Plugins also add panels to slots (`entry.sidebar`, `dashboard`, `plugin.settings`) and their own editors for their blocks, which fall back to the generated form when they fail.
- 099a322: Plugins in the API and the admin: `/api/plugins` (`pluginsApi`, kept out of `api`) to list, install, approve, activate, deactivate and uninstall plugins and to delete the copies of their tables; `plugin_failed` and `plugin_permission` error codes; safe mode and plugin data copies in System; the admin's Plugins screen. `PERMISSIONS` is on the main entry of `@coreleaf/schema`.
- 347e1f6: Plugins' blocks in the editor (ADR 0036): `GET /api/blocks` lists the blocks of installed plugins; the rich text editor inserts a running plugin's blocks from `/` and the Insert menu and edits them with a form generated from their attrs; a deactivated plugin's blocks are kept and locked. `@coreleaf/editor` adds `pluginBlockNode`.
- 5011c4d: The uses of a deactivated plugin's blocks are counted (ADR 0036): deactivating asks for confirmation when entries use them, System shows how many entries do, and a save recounts. Site notices may carry a `count`.
- e0eda13: Plugins declare their own collections, taxonomies and singletons in `plugin.json`, with the `content:define` permission. Their slugs are claimed at install; the definitions are applied at activation, adding before the plugin's code runs and removing after it runs, and an update whose code fails takes back only what it added. While the plugin does not run, its content stays editable in the admin but is not served: no page, no API for anonymous readers, no sitemap entry, no filter terms, no redirect to it, and menus hide it with the reason `pluginInactive`. Uninstalling keeps its content detached, and installing the same package again brings it back.
- A plugin block may add origins from its settings to `img-src` and `connect-src`, only on the pages that render it (`render:csp`, ADR 0049). A setting that feeds a policy (`cspSource`) must be an `https:` address on a plain host name, and only its origin reaches the policy, written by the core. The admin shows the permission with its pairs, and an update that widens them asks again.
- a97e365: A plugin with `render:head` declares in `plugin.json` what it writes in the head (`head: { meta, jsonLd, links }`); the render leaves out the rest. Activating a plugin that writes the same keys as a running one asks the admin to replace it or keep both; when both run, the one activated last wins those keys, and System says so (ADR 0048). Breaking (0.x): a manifest with `render:head` and no `head` is refused.
- 940a76e: Plugins' scheduled jobs (ADR 0041): `definePlugin({ jobs })` with one-off jobs queued by `context.jobs.enqueue` and recurring ones by interval, in the `cms_jobs` table, taken with a lease, at most four at once per process, with a timeout per attempt, retries with backoff and a dead state. System lists them, with "Retry" for a dead job. Needs `jobs`.
- 93d0c66: Add the plugin lifecycle (ADR 0033): install, approve, activate, deactivate and uninstall, with safe boot and `CMS_SAFE_MODE`. A plugin's context grants only what its approved permissions allow (ADR 0034); a plugin that fails to load is left deactivated with the `plugin_failed` notice of System.
- The bundled map plugin: a `map/map` block shows a place, statically with a link to the site's map service, and drawn with Leaflet once a tile provider and its attribution are set, the provider's origin allowed only where the map shows. Settings' descriptions translate (`settingDescriptions`, ADR 0039), and `/api/blocks` lists a block's `csp`.
- 45c9cff: Plugins keep redirect rules (`redirects`, ADR 0038): `context.redirects` adds, changes, lists and removes exact or prefix rules, checked when saved (reserved paths, published pages, owners, cycles, 10 000 per plugin), stored in `cms_redirects` and applied from memory after the routes and the slug history while the plugin runs.
- 713dc5c: Plugin settings and secrets (ADR 0039): declared in `plugin.json` with the field vocabulary, stored as `plugin.<name>.<setting>` with the site's settings (locked by `cms.config.ts`, exported, secrets never shown), read by the plugin through `context.settings`, edited from Plugins → Settings, and deleted with the plugin's data.
- 17e911e: Installing again a plugin whose data was deleted offers to restore its tables from the copy taken then, after a dry run that counts the rows it brings back.
- 9eb5ca4: Uploaded themes keep the version they were activated with, and can be updated, rolled back and pruned from Appearance after a dry run; running uploaded code that never ran needs plugins:install.

### Patch Changes

- c4b074c: The entry's and media's response contracts live in `@coreleaf/schema` (the SDK re-exports them). A plugin's `content` and `media` return `EntryResponse` and `MediaResponse`, and take `EntryListInput` and `MediaListInput`; `createPlugins` takes the responders that build them.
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

## 0.2.0

### Minor Changes

- fe108bf: Appearance in the admin, with `theme:manage`.
  - **Theme:** lists the site's themes with what stops each one. Activating one first says which entries chose a named template it does not offer, then asks to confirm.
  - **Tokens:** a color picker that writes hex, oklch as text, "Reset to default" per token, read-only tokens when `cms.config.ts` sets them, and a note on each override the theme ignores.
  - **API:** `GET /api/appearance/themes`, `POST /api/appearance/themes/activate` and `GET`/`PUT /api/appearance/tokens` go through the settings service.
  - **Settings:** a setting may name a capability that changes it besides `settings:manage`; `theme.active` and `theme.tokens.*` name `theme:manage`.
  - **Docs:** the guide for theme authors is in the base theme's README.
- bdb2405: What follows a stored setting never reverts it (ADR 0025). An effect's `committed` step returns notices instead of throwing; `settings.update` returns `{ settings, notices }`, and `PUT /api/settings` and the config import answer with success and those notices. An imported theme that is not available is stored, and the site uses the base theme with a notice. `pnpm dev` builds the base theme first; in development, the boot log and the 503 say how to build it when it is missing, and in production the 503 gives no details.
- 9dfb4fa: Entries choose a named template (ADR 0027). The new `template` column is kept in revisions and rendered through the template hierarchy. A write accepts `null`, a template the active theme offers for the collection, or the stored value unchanged; anything else is refused with `template_not_offered` on `body.template`.

  `GET /api/collections/:collection/templates` lists what the active theme offers. `countEntryTemplates` counts the chosen templates in one grouped query.

  The entry form has a Template selector in its side column, with a notice when the active theme does not offer the stored template, and the template takes part in the conflict merge. "Merge and save" no longer reverts a slug the other person changed.
- a0b777c: Image variants of fixed widths (320–1920 px) made with sharp on upload and by `cms media process`, with the EXIF orientation applied; recorded in the new `cms_media.variants` column, returned by the media API, served only under their recorded keys, deleted with their media, and used by the render for `srcset` (the original only up to 2,560 px) and `src` (the largest variant up to 1,280 px).
- f7eee77: The menus service and its API.
  - **`/api/menus`:** saves a menu whole, with its version. New items get ids, and each item says what it points to now and why it is hidden.
  - **`/api/menu-locations`:** assigns menus to the active theme's locations.
  - **Rendering:** `MenusService.forLocation` returns only what shows, with the tags of the page cache.
  - **Dry runs:** deleting an entry for good asks to confirm when it is in a menu, a term's usage lists its menus, and deleting a menu that fills locations asks to confirm.
  - **Appearance:** the activation summary lists the new theme's locations without a menu.
  - **Entry lists:** they accept `ids`.
- b747812: A page cache for the public site: pages for visitors without a session are kept in memory, bounded by `cache.maxBytes` in `cms.config.ts` (64 MiB by default, `0` turns it off), and dropped by tag when the content they show changes, after the change is committed. Anonymous pages carry a strong ETag and answer 304. The core emits change events after each commit. Settings → System shows the cache and can empty it (`POST /api/system/cache/clear`).
- 35ddee3: Add opt-in, indexed public listing filters for first-level number, date, boolean, select, term and location fields. Share normalization across API lists, template queries, native HTML forms and page-cache keys. Include dry-run index changes, collection-builder controls, translated base-theme forms and isolated SQLite/Postgres integration coverage.
- 3c1cffb: Reading and route adjustments. A posts page set while the front page shows the posts is kept and ignored. Site notices (a term without a page because its path is taken, a taxonomy whose slug is a reserved prefix, a Reading combination of `cms.config.ts` that is not applied) are listed by the config status and logged once. Taxonomies whose slug is a reserved prefix no longer fail to load: their terms have no pages. Deleting the front page or the posts page for good needs `?confirm=true` and clears the setting. A term whose path is taken is refused on `slug`, naming what holds the path.
- 358ea3a: Public paths for collection archives and terms. `cms_routes` gains a `kind` (`entry`, `archive`, `term`) with a check per kind; existing rows become entry routes. Collections take `archive: true` for a listing at `/<collection>`, and taxonomies take `routing: false` for terms without public pages. Term pages live at `/<taxonomy>/<term slug>` and follow renames with a redirect. `findRoute` now returns any kind of route (`PublicRoute`), and the routing dry run reports `archive`.
- f3d0330: Public pages carry a description, a canonical URL from the base URL, Open Graph with the featured image and the feed's link. The site serves `robots.txt`, `sitemap.xml` (an index above 50,000 URLs) and the posts' RSS feed at `feed.xml`. New setting `site.tagline`. Every API request body but an upload's is limited by `CMS_MAX_JSON_BYTES` (2 MiB by default): over it, 413 `payload_too_large`.

  The entry form's "Preview" button shows a saved entry's page with its unsaved values in a named tab: `POST /api/preview/collections/:collection/entries/:id`, a form body holding JSON (`form()` in the SDK), never cached.

  Settings → Reading: the front page (latest posts or a static page), the posts page, entries per page and "Discourage search engines".
- 129e2b0: Settings → System shows the state of the site: `GET /api/system/status` (`settings:manage`) returns the site notices, the themes (requested, active, restart required, the available ones and what stops them), the node and mark types rendered without a component and the last 50 template errors, kept in memory since `since`. The dashboard says how many notices there are and names a theme that fell back or a site without any. `SiteNoticeSchema` and `SystemStatusResponseSchema` in `@coreleaf/sdk`.
- 0cf5827: The contract of template data.
  - **Queries:** `q` builds `entries`, `entry`, `singleton`, `menu` and `terms`.
  - **Templates and layout:** `defineTemplate` and `defineLayout` type their props from their queries.
  - **Limits:** `queryLimitIssues` checks them.
  - **Menus:** `PublicMenuSchema` is a menu as templates receive it.
- fa6b189: The public site renders templates and a layout with queries.
  - **Pages:** each page gets its media in one query, and `richText(source, path)` and `media(id)` bound to it. `?page` has one owner per route.
  - **Themes:** a theme past a query limit is not activated. Query functions that throw, or that name what the site lacks, give notices.
  - **Settings → System:** it shows what pages worked around, such as missing media or fields that are not rich text.
- 172e521: Themes are discovered and activated (ADR 0026). `cms.config.ts` takes `themes` (package names or paths) and the setting `theme.active` chooses one, the base theme by default. Themes are listed from their `package.json` and `theme.json` without running them, and refused with a message naming the field; only the active one is imported, within 10 seconds, and its named templates and menu locations must equal its manifest's. A theme that cannot be used makes the site use the base theme, and when not even the base theme loads the public site answers a 503 of the core; both leave a notice in the config status. Changing `theme.active` is logged with who changed it, from which theme and to which. Setting effects gain a `committed` step. `discoverThemes`, `loadTheme`, `createThemes` and `CMS_VERSION` in `@coreleaf/core`; `BASE_THEME`, `PackageNameSchema` in the main entry and `versionSatisfies` in the manifests entry of `@coreleaf/schema`.
- 44438c5: The labels of `theme.json` can be translated for the admin. The base theme offers "Full width" for pages.
  - **Labels:** named templates, menu locations, fonts and tokens (`tokenLabels`, new) share one label schema with optional `translations` by locale. The admin shows each label in its own language, with `themeLabel` of `@coreleaf/admin-ui`.
  - **Base theme:** "Full width" (es "Ancho completo") renders a page at the site's wide width. Every label of the theme is in English and Spanish.

### Patch Changes

- 35ddee3: Add URL, email and location fields to collection contracts, storage, generated forms and the collection builder. Render public links and locations using a configurable external map URL, without loading map scripts or tiles. Include field definitions in configuration round trips and keep the admin initial bundle within its existing budget.

  The media list's `mime` filter takes several exact types or families separated by commas, and the media picker filters by its field's `accept` on the server.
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

## 0.1.0

### Minor Changes

- 90850da: `@coreleaf/sdk` holds the HTTP API's contract (ADR 0021): every route as data with `defineRoute()` (grouped in `api`, listed in `API_ROUTES`), its request and response schemas, `ErrorBodySchema`, the error codes with their status (`ERROR_STATUS`), and the pagination and confirmation schemas. The server implements each contract with `routes.implement()`; `HealthResponseSchema` is no longer exported by `@coreleaf/server`: import it from `@coreleaf/sdk`.
- eedc1b8: A config import is planned, then applied (breaking): `?dryRun=true` answers the plan with its `planHash`, and applying requires `?expectedPlanHash=`; when the plan changed meanwhile, nothing changes and the answer is 409 `plan_changed` with the new plan. `cms config import` applies exactly the plan it showed. The registry's import takes a `decide` step between planning and applying.
- 3c760c0: Removing a collection or taxonomy that other definitions refer to answers `conflict` with `details` described by `DefinitionInUseDetailsSchema`: each definition that refers to it and the field that does (`null` for `supports.taxonomies`), instead of a validation error about the definitions that would break.
- 1b03167: Definition changes are planned, then applied. `?dryRun=true` on creating, changing or removing a collection, singleton or taxonomy answers the plan and its `planHash` without changing anything; applying requires `?expectedPlanHash=` and answers 409 `plan_changed`, with the new plan, when the plan computed under the schema lock is no longer that one. **Breaking:** applying without a planned hash is refused. A collection's dry run reports fields made required with the published entries that have no value, and taxonomies no longer supported with their hidden assignments (`countPublishedWithout`, `countTermAssignments` in `@coreleaf/db`). The SDK describes the dry run with `MigrationDryRunSchema` and `TaxonomyDryRunSchema`, and the error code `plan_changed`.
- 2f33227: Entries can be searched with `q`: text in the slug or the collection's `slugSource` field, A–Z in either case, wildcards as text, the same on SQLite and Postgres. `GET /api/authors` lists the public profiles of the users (id and name) for whoever may see others' entries (`content:read_private`).
- 99a5a20: Entries of hierarchical collections move with `POST /api/collections/:collection/entries/:id/move` (`MoveEntryInputSchema`: `parentId`, `before` or `after` a sibling, `expectedVersion`), which renumbers the siblings in one transaction and asks to confirm changed published addresses. Breaking: `PATCH` and `UpdateEntryInputSchema` no longer take `parent` or `position`. A conflict with a stale `expectedVersion` carries `details: { reason: "stale_version", currentVersion }`; `ConflictError` takes `details`.
- e0c6509: Stable issue codes (ADR 0017): every validation issue carries a `code` and the `params` a translated message needs; `issuesFromZod` in `@coreleaf/schema` gives them. A slug in use is a `409 conflict` with the issue on `body.slug`. `withoutNulls`, `withDefaults` and `emptyValues` move from `@coreleaf/core` to `@coreleaf/schema`. Breaking in `@coreleaf/sdk`: `fieldErrors()` returns issues (`{ code, message, params }`) instead of messages, and also takes a form's own issues.
- 3399203: Deleting media in use answers `conflict` with `details` described by `MediaInUseDetailsSchema`: each referencing entry with its title and status as the user can see it (`null` when the user cannot), and the singletons.
- dfa0901: The media library at `/media`: a grid filtered by name, type and uploader; uploads with the button or by dropping files, each with its progress, at most three at once; a panel with the details, the alternative text, the URL and deletion, which names and links the entries that still use the file. The image picker uploads too, and the media settings show the storage, read-only. `readResponse` checks a response received outside `fetch` (such as an `XMLHttpRequest` upload) against a route's contract.
- 89c91e0: Images are processed with `sharp` when it is installed (an optional dependency): dimensions are filled, damaged images and images above 100 megapixels (all frames together) are refused, and EXIF, XMP and IPTC metadata (GPS included) are removed by re-encoding once, oriented and keeping the ICC profile; clean images are stored byte for byte. Without `sharp`, uploads still work, with a warning at boot. The config status (API and `cms config status`) reports the media storage, whether processing is available, and media held by another storage.
- e425a0d: Each media item records the storage that holds its file (`storage`: `local` or `s3:<id>`); media of another storage answer 404. The media library filters by name with `q`, ignoring case and accents.
- f8090cc: A password an admin sets for another user must be changed at the next sign-in (`must_change_password`, migration `must_change_password`): until then the API answers 403 `password_change_required` to everything but `GET /api/me` and `POST /api/me/password`. Users and `/api/me` carry `mustChangePassword`. Every user changes their own name with `PATCH /api/me` (`UpdateOwnAccountInputSchema`) and their own password with `POST /api/me/password` and the current one (`ChangeOwnPasswordInputSchema`); the other sessions end.
- 4341b34: `GET`/`PUT /api/settings` (ADR 0025). The posts permalink and the media limits are settings (`posts.permalink`, `media.maxBytes`, `media.allowedMimeTypes`, `media.pdfDisposition`), set in the admin or locked with `settings` in `cms.config.ts`; `posts: { routing }` and `media: { limits }` are removed and fail with a message naming the setting. Changing the permalink moves the URLs of posts at once, with confirmation when published posts move. New error code `secret_unavailable` (503).
- a1f7dc0: Settings service with encrypted secrets (ADR 0025): `createSettingsService` lists and changes settings with `settings:manage`, stores secrets entered by value encrypted, and reports secrets it cannot decrypt as errors. `cms.config.ts` takes a `settings` block, checked at boot and typed in `defineConfig` from `SiteSettingsSchema`. The config status reports each secret's `source`, `locked` and `error`; `deleteSetting` joins `@coreleaf/db`.
- 2190802: Entry responses carry their `route` (`{ path, live }` or `null`), and `GET /api/site` gives the site's name, URL and language. Changing the site's language moves its content to the new locale after a confirmation. `CMS_MAX_UPLOAD_BYTES` (64 MB by default) is the hard upload limit: the upload route's body limit and the ceiling of `media.maxBytes`.
- 87ef3d0: The Structure section at `/structure` (with `collections:manage`): collections, singletons and taxonomies, those from code read-only. A definition is created or changed with its fields (each type's properties, the `admin.placement` and `admin.multiline` hints, subfields of groups, options), and every change is reviewed as readable steps before it is applied as that exact plan: losses need confirmation, the values of a removed option in use are moved or emptied, and a plan that changed is shown again. A field's identifier and an option's value are under "Advanced"; changing them is a declared rename. Deleting asks for the slug, is refused while other definitions refer to it (linked), and says how to restore the snapshot. `MigrationDryRunSchema` describes the plan's `refusals`.
- 684471c: `createClient()` in `@coreleaf/sdk`: a typed client on `fetch` that calls the contracts of `api` and checks each response against its contract, with `ApiError` and `fieldErrors()` to map issues to form fields. Every issue of the API now starts with its location (`body`, `query`, `params` or `header`): routes declare where the input of their service comes from and the server locates the services' issues (ADR 0017 amended). Invalid config files answer `config_invalid` (422) with `details.files` (`ConfigInvalidError` in `@coreleaf/core`); `cms config import` prints them grouped by file. `AppContext.validateResponses` is renamed `strict`.
- 78ff663: Deleting a user answers `status`, `owned` and `reassigned` (breaking: the answer was `reassigned` only), and `?dryRun=true` answers what the user owns without deleting anything. The content goes only to an author, an editor or an admin (`CONTENT_OWNER_ROLES`). Nobody deletes their own account (`conflict`) or removes their own admin role (a validation error on `role`).
- 89c3df3: Web installer (ADR 0024): while the site has no users, the server log prints a one-hour, single-use setup link, and `POST /api/install` creates the first admin, stores the site's name and language, creates the encryption key file and signs the admin in. `CMS_ADMIN_EMAIL` and `CMS_ADMIN_PASSWORD` still create the first admin without it. The settings service takes the encryption key as a function, so it can appear while the server runs.

### Patch Changes

- fa968e6: The admin's web installer and settings screen (ADR 0024, ADR 0025): a site without users opens the installer, which signs the new admin in; the settings screen edits the site's name, languages, permalink and media limits, enters secrets, and shows locked settings and secrets that cannot be read. `@coreleaf/sdk` exports `MIN_PASSWORD_LENGTH`.
- 95dbc82: Settings has a "Config files" section, for `config:manage`: whether the database drifted from the config files, an export, and an import whose plan is reviewed, confirmed when it removes or rewrites data, and applied by its hash. Structure links to it while the files differ, and the dashboard lists required secrets the server cannot read. Settings shows only the sections the user's capabilities open. The SDK exports the config response types, and an import's errors carry the plan with the same fields as its answer.
- 69e5414: Breaking in `@coreleaf/schema`: the plugin and theme manifests (`PluginManifestSchema`, `ThemeManifestSchema`, `PERMISSIONS` and their parts) are exported from `@coreleaf/schema/manifests`, not from the main entry, so code that does not read manifests does not load `semver`. `@coreleaf/schema`, `@coreleaf/sdk` and `@coreleaf/admin-ui` declare `sideEffects`. The admin loads every screen but the shell, sign-in and the dashboard lazily, and its build fails when the initial chunk is over budget.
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
