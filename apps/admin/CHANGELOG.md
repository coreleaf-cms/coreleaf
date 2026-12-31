# @coreleaf/admin

## 0.6.1

### Patch Changes

- e2e0129: The editors open the current version: an entry restored from the list, a singleton, a taxonomy's terms or a user changed meanwhile no longer open as they were, even when the admin had them cached or preloaded on hover.
- 5294623: Collections can order their entries by hand: `supports.sortable`. The admin's list of a sortable collection opens in that order and drags entries by a handle, with the pointer or the keyboard, or moves them with Move up, Move down and Move to position; the tree of a hierarchical collection drags its siblings too. Theme queries and the API order by `position` in either kind of collection.
- f24e109: The entry editor shows what else its page's template reads (singletons and other collections), and says when the template never shows the entry's text. An internal route, `template-reads`, answers it.

## 0.6.0

### Minor Changes

- 18bce69: `cms restore` puts a backup on an empty, stopped site; without the backup's key, `--without-key` leaves the secrets out and System lists them. A secret a plugin makes can be declared `"generated": true`.
- 2ea6bff: Scheduled backups: `backups` in `cms.config.ts` uploads a backup to a private bucket of its own every few hours and keeps the newest, with Settings › Backups and a notice when one fails.
- c99774c: A core update with migrations pending copies a SQLite database first (`VACUUM INTO`, mode 600, the three most recent kept), and does not migrate without the copy; the log and System say where it is.
- 782be06: The core's mail (ADR 0059): `mail` in `cms.config.ts` sets one SMTP server, TLS required. A plugin with the new `mail:send` permission queues a message with `context.mail.send` (bare recipients, a one-line subject, plain text, an optional reply-to), delivered from the site's address by a job of the core with retries, limited per plugin and hour, and deleted once delivered or at most 7 days later. Job names that start with `cms:` are the core's.
- 97e58d7: A template's data block takes `filters` on an `entries` query: `any`, `range` and `boolean` on filterable fields, and `relates`, which matches a relation field holding the entry the page shows (`"to": "page"`) or one by slug or id. `q.entries` gains `related`. A filter the collection does not offer empties the query with the page notice `filter_unavailable`, instead of failing the page. The reference lists the data block's queries and filters.
- 7433696: Forms emails each submission to the addresses a form lists, with the visitor's address as the reply-to (ADR 0059); a submission never fails because of its email. A bundled plugin's new permissions are granted with the core's update, with a notice in System (ADR 0045). Settings › Email shows the mail server read-only and sends a test message to the admin who asks.
- b4f41e4: The site's icon: a `site.icon` setting in Settings › General, an image of the library. The core makes square PNGs of it at 32, 180 and 512 pixels on demand (`ImageProcessor.icon`), serves them at `/icon-32.png`, `/apple-touch-icon.png`, `/icon-512.png` and `/favicon.ico`, and links them in every page's head with the media id as their version. It counts as a use of the file and travels with the configuration. A settings screen's image choice is named by its field's label.
- ff98f01: A theme declares settings in `theme.json` (`settings`, `settingLabels`, `settingDescriptions`), edited in Appearance › Theme settings (`GET`/`PUT /api/appearance/settings`) and read as `settings.<name>`. The site's logo (`site.logo`) and social links (`site.social`) are core settings, in Settings › General and Settings › Social links, which every theme reads. A setting that holds an image counts as a use of the file: the media conflict's details gain `references.settings`. The base theme shows the logo and the social links, and declares `footer_text`.

### Patch Changes

- 14c8f28: The admin loads only its language's text before the first render, and the site's status contracts only when a screen shows them: its boot is 12.7 KB smaller.
- 33a090f: The dashboard: quick actions, an overview of drafts, media and users, the content of each collection by status, and the recent activity.
- 75726cc: The entry editor's saving actions sit in its header, next to the entry's status; the Tokens screen's reset buttons start their name with their visible text; a plugin's page no longer marks Plugins as current in the sidebar. The pages tree's "Move to…" buttons, likewise.
- 1a3497f: Entries on the table pattern: status badges, each row's menu (edit, view, trash, restore, delete for good, asked first), and a footer with what shows, the page size and the pages.
- e7da5f2: Menus on the table pattern, a new menu named in a dialog, and each menu on a page of its own.
- e50fee1: Settings' index groups its sections in cards of rows, and each section is a page of its own.
- 76f7323: The admin's shell: a sidebar with Content, Manage and Admin groups that collapses to a rail and is a drawer on small screens; a top bar with breadcrumbs, "View site", the theme's toggle and the user's menu; Menus at `/menus`, and `/content` leading to the first collection the user can edit.
- 93338ee: A taxonomy's terms on the table pattern: a search, a new term in a dialog, a term's changes in a panel, and "Edit taxonomy" in the header's menu.
- 04b27ea: The admin has a light and a dark theme, the system's by default, applied before the first paint; CoreLeaf's logo on sign-in, in the installer and as the favicon; and Zod's JIT off, which the admin's policy refused on every boot.
- c035b8b: Users on the table pattern, with their status and last sign-in, and a user's details in a panel over the list.
- 8fd816d: `cms backup` writes a `.tar.gz` of a running SQLite site, which any `tar` opens: the database, the uploaded plugins and themes, the local media and, when asked, the bucket's; never the encryption key. A deleted data's copy whose snapshot file is gone shows as not available.
- afd868f: A plugin's block loads its data wherever the page renders it: in a singleton the layout shows, or in an entry a template's query brings, and the page is still cached. At most 30 loads a page within 2 s; a block shown with its fallback is a notice in System. A block's render gets `appearance`, so the same form can show twice on a page with ids of its own.
- 19cd420: The final CoreLeaf logo: in the sidebar (the symbol alone in the rail), on sign-in and in the installer, light or dark with the admin's theme, and as the admin's favicon. `dark:` follows the admin's theme, the system's or the one chosen.
- 3cad8da: The theme engine of ADR 0058: LiquidJS 10.31.0 in `@coreleaf/render`, with a fixed configuration (every value escaped but the core's `SafeHtml`, own properties only, unknown filters refused, files from memory, parse, render and memory limits), `include` and the `raw` filter refused, and the core's filters `date`, `t` and `asset_url`. A new site setting, `site.timeZone` (an IANA name, `UTC` by default), in which `date` shows dates; it is in Settings › General.

  The data a Liquid template sees (ADR 0058): `@coreleaf/schema` gains its schemas (`ThemeDataSchema` and the rest, every key in snake_case, `SafeHtmlSchema`, `THEME_FIELD_VALUES`, `THEME_NODE_ATTRS`, `themeNodeSchema`) and `fromSnakeCase`, the inverse of `toSnakeCase`; `@coreleaf/render` gains `themeData()`, which builds it, and the filters `image_url` and `image_tag`.

  Loading a Liquid theme (ADR 0058): `theme.json`'s `entry` is optional, with `defaultLocale` and `islands`; `@coreleaf/core` reads and compiles a theme's templates, parts, locales and data blocks (`readLiquidThemeFiles`, `compileLiquidTheme`), and `cms check` reports their errors and warnings. A Liquid theme is not activated yet.

  Rendering a Liquid theme (ADR 0058): a theme without `entry` is compiled when activated and the public pipeline renders it: its template from the hierarchy, its data blocks' results in the data model, `layout.liquid` around it with `content`, its menus, its `parts/blocks/<type>.liquid` for core nodes, and its optional `templates/500.liquid`. `@coreleaf/render` gains `richTextHtml`, `themeNodeAttrs`, `themeQueryResult` and `themeFieldValues`; `renderPage` takes a `SafeHtml` body.

  **A Liquid theme's islands.** `{% island "name", prop: value %}…{% endisland %}` renders HTML that works without JavaScript; the island's script, declared in `theme.json` `islands`, is an ES module whose default export the loader calls with the element and the props, checked on the server. A page whose islands are all its theme's loads no Preact.

  The base theme in Liquid (ADR 0058): `@coreleaf/theme-base` is a theme of Liquid files, with nothing to build, and the same HTML as before; its header menu's island is a plain browser module that takes no props. The data model gains `page.field_list`, `summary_source`, `listing.pagination`, `listing.filters` and `listing.reset_url`, and the engine a `number` filter; `date` shows a date field's day as it is; `templates/404.liquid` is accepted. `scripts/measure-render.ts` measures the base theme's pages without the page cache.
- e8eb451: A plugin can declare an `icon` in `plugin.json`, a name from the list of lucide's icons the CMS draws; `cms check` warns of one it does not have. The Plugins screen shows it on each plugin, with the version beside the name, the state as a badge, permissions grouped with their full text under "View details", the rarer actions and uninstalling in a "…" menu, filters, and uploads in a modal.
- bad1208: The release archive (ADR 0061): the server checks Node's version against its `engines` at start, ships `bin/cms` and the files it reads at start (`client/form-back.js` was missing), and leaves its test helpers out of its build. The admin's dependencies are development dependencies: only its build is served.
- da9766f: The site's commands (the alpha's task 2): `cms dev` runs the server in development for a site's folder, says when its port is in use (`--port` picks another) and starts the server again when `cms.config.ts` or `.env` changes; `cms start` runs it in production; `cms pack` packs a theme or a plugin into the zip the admin uploads, deterministic and checked as an upload. The admin's bundle budget counts each chunk once on Windows.

## 0.3.0

### Minor Changes

- Blocks hold a place as a `location` attr, checked as a `location` field is (ADR 0036), with the same input in the editor. A block's `load` gets the site's public data in `ctx.site` (name, tagline, URL, language and `mapLinkTemplate`), with no permission (ADR 0034). `defineIsland({ load: "visible" })` waits until the island nears the screen, and its script is not preloaded (ADR 0029).
- d3fd9af: Pages, posts, categories and tags are declared by the bundled plugins `@coreleaf/plugin-pages` and `@coreleaf/plugin-posts`, which take over a site's stored definitions at boot without moving any data (ADR 0045).

  Breaking changes (0.x):
  - The setting `posts.permalink` is now `plugin.@coreleaf/plugin-posts.permalink`. Its stored value moves at boot; the old key is still read from `cms.config.ts` and from a config import, with a notice.
  - `cms.config.ts` refuses the slugs `pages`, `posts`, `categories` and `tags`, and the `pages` key.
  - `posts: false` is deprecated: use `plugins: { disabled: ["@coreleaf/plugin-posts"] }`. A plugin turned off there cannot be activated from the admin.
  - `BUILT_IN_COLLECTIONS`, `POSTS_TAXONOMIES` and `PostPermalinkSchema` are removed from `@coreleaf/schema`.
  - A plugin in the API lists says whether it is `locked`: `"required"` (the site needs it: `pages`) or `"config"` (turned off in `cms.config.ts`).
  - A plugin whose tables or content types need a confirmed change stays active and waits at boot, instead of being made inactive.
- 4bc7ab0: Breaking: the site's index and the front page are roles a collection declares (`index`, `frontPage`), with `templates: "page" | "single"` for its hierarchy (ADR 0046). The template targets `posts-page` and `shows: "posts"` are now `index-page` and `shows: "index"`; `cms check` and loading a theme refuse the old names. Without an index, `/feed.xml` is a 404.
- What a forms plugin needs from the core. Public forms whose fields come from data, within the core's limits (ADR 0040), and the core's page for a refused plain form; a dropped submission is answered as an accepted one and counted in System. `http:fetch` to the host of a setting (ADR 0034). A plugin's own capabilities, admin-only, while it runs (ADR 0009). Routes that answer a file, streamed, with a name the core builds (`download`), a route's own 404 and 409 (`routeError`) and `no-store` on every plugin route (ADR 0038). Orders, keyset pages, counts and ranges on plugin tables (ADR 0035); `links.entryPath`; `settings.setSecret` and `secretStatus` (ADR 0039). The honeypot is hidden by the core's stylesheet, not by an inline style the public policy refused.
- 217897e: A site without a front page and without an index (a landing site with posts deactivated) answers `/` with the theme's 404, never cached, and System and Reading show `front_page_missing`. The posts page without an index shows its own content. Deactivating a plugin shows the addresses its content types stop serving and, when `/` would be left empty, offers a page as the front page in the same step (ADR 0046). Breaking (0.x): the deactivation's dry run gains `routes` and `frontPage`, and `blockUses` may be 0.
- a60aed6: Internal fields (`public: false`, ADR 0043): left out of the public API, template queries, expanded relations, listings, the feed and `fields()`; editors still see them, and the admin marks them "Internal". A subfield, a filterable field or the slug source cannot be internal.
- 4286913: A `member` role without capabilities, for people who sign in to the public site: never an author, told the admin is not for them. The public site reads who visits from the session's signed cookie (60 s), without the database, and serves members cached pages privately; the admin's API still reads the session from the database. SQLite migrations run with foreign keys off and are checked afterwards, so rebuilding a table never cascades.
- 5e14f12: Themes and plugins can be read from an uploaded zip, before any of their code runs (ADR 0044): only regular files and folders with safe names, within size limits and without zip bombs, then checked as `cms check --upload` checks them. An uploaded package's server code imports by name only what the server shares (`SERVER_SHARED_IMPORTS`) and Node's modules.

  Admins upload themes and plugins from Appearance and Plugins (`plugins:install`, `plugins.allowUploads`): each version is kept in the data directory with its hash, nothing of it runs until it is activated, and its imports by name load the server's own copies. A package `cms.config.ts` declares wins over an uploaded one, with a notice in System.

  An uploaded plugin updates to a newer uploaded version without a restart: confirming approves its new permissions, its tables are copied before they change, and when the new version fails the copy is restored and the previous version runs again. A deployment that adds permissions waits, still active, for an admin's approval.

  An uploaded plugin's update can be rolled back from Plugins: when the update changed its tables, their copy is restored after a dry run that counts the records created since; otherwise only the previous version's files are used. The site's content is never touched. The version in use and the two previous ones are kept, and "Delete previous versions" frees the rest.
- 5c15799: A plugin's collection can bind its URL pattern to one of its settings (`"routing": { "pattern": { "setting": "permalink" } }`): the core checks the pattern, confirms the published entries that move and redirects their old addresses (ADR 0047).
- 4e83a5f: Plugins add admin pages (ADR 0037): precompiled ES modules declared in `plugin.json` (`admin`, with the `admin:ui` permission, renamed from `admin:pages`), checked at install and by `cms check` (only the shared names and their own modules; no bundled React or ReactDOM), served with the plugin's files, and loaded lazily at `/admin/plugins/<plugin>/<page>` through the admin's import map, which shares React, `react/jsx-runtime`, ReactDOM and `@coreleaf/admin-ui`. Plugins also add panels to slots (`entry.sidebar`, `dashboard`, `plugin.settings`) and their own editors for their blocks, which fall back to the generated form when they fail.
- 099a322: Plugins in the API and the admin: `/api/plugins` (`pluginsApi`, kept out of `api`) to list, install, approve, activate, deactivate and uninstall plugins and to delete the copies of their tables; `plugin_failed` and `plugin_permission` error codes; safe mode and plugin data copies in System; the admin's Plugins screen. `PERMISSIONS` is on the main entry of `@coreleaf/schema`.
- 347e1f6: Plugins' blocks in the editor (ADR 0036): `GET /api/blocks` lists the blocks of installed plugins; the rich text editor inserts a running plugin's blocks from `/` and the Insert menu and edits them with a form generated from their attrs; a deactivated plugin's blocks are kept and locked. `@coreleaf/editor` adds `pluginBlockNode`.
- 5011c4d: The uses of a deactivated plugin's blocks are counted (ADR 0036): deactivating asks for confirmation when entries use them, System shows how many entries do, and a save recounts. Site notices may carry a `count`.
- e0eda13: Plugins declare their own collections, taxonomies and singletons in `plugin.json`, with the `content:define` permission. Their slugs are claimed at install; the definitions are applied at activation, adding before the plugin's code runs and removing after it runs, and an update whose code fails takes back only what it added. While the plugin does not run, its content stays editable in the admin but is not served: no page, no API for anonymous readers, no sitemap entry, no filter terms, no redirect to it, and menus hide it with the reason `pluginInactive`. Uninstalling keeps its content detached, and installing the same package again brings it back.
- A plugin block may add origins from its settings to `img-src` and `connect-src`, only on the pages that render it (`render:csp`, ADR 0049). A setting that feeds a policy (`cspSource`) must be an `https:` address on a plain host name, and only its origin reaches the policy, written by the core. The admin shows the permission with its pairs, and an update that widens them asks again.
- a97e365: A plugin with `render:head` declares in `plugin.json` what it writes in the head (`head: { meta, jsonLd, links }`); the render leaves out the rest. Activating a plugin that writes the same keys as a running one asks the admin to replace it or keep both; when both run, the one activated last wins those keys, and System says so (ADR 0048). Breaking (0.x): a manifest with `render:head` and no `head` is refused.
- 940a76e: Plugins' scheduled jobs (ADR 0041): `definePlugin({ jobs })` with one-off jobs queued by `context.jobs.enqueue` and recurring ones by interval, in the `cms_jobs` table, taken with a lease, at most four at once per process, with a timeout per attempt, retries with backoff and a dead state. System lists them, with "Retry" for a dead job. Needs `jobs`.
- The bundled map plugin: a `map/map` block shows a place, statically with a link to the site's map service, and drawn with Leaflet once a tile provider and its attribution are set, the provider's origin allowed only where the map shows. Settings' descriptions translate (`settingDescriptions`, ADR 0039), and `/api/blocks` lists a block's `csp`.
- 45c9cff: Plugins keep redirect rules (`redirects`, ADR 0038): `context.redirects` adds, changes, lists and removes exact or prefix rules, checked when saved (reserved paths, published pages, owners, cycles, 10 000 per plugin), stored in `cms_redirects` and applied from memory after the routes and the slug history while the plugin runs.
- 713dc5c: Plugin settings and secrets (ADR 0039): declared in `plugin.json` with the field vocabulary, stored as `plugin.<name>.<setting>` with the site's settings (locked by `cms.config.ts`, exported, secrets never shown), read by the plugin through `context.settings`, edited from Plugins → Settings, and deleted with the plugin's data.
- 17e911e: Installing again a plugin whose data was deleted offers to restore its tables from the copy taken then, after a dry run that counts the rows it brings back.
- 9eb5ca4: Uploaded themes keep the version they were activated with, and can be updated, rolled back and pruned from Appearance after a dry run; running uploaded code that never ran needs plugins:install.

### Patch Changes

- 632c568: The block contract (ADR 0036): `namespace`, `blocks` and `assets` in `plugin.json`, block attrs in the field vocabulary, `blockNodeDefinition`, and `blocks` in `definePlugin`. The content registry gains `unregisterNode`, `publishProblems` and `publishDocumentSchema`, keeps attrs' issue codes and finds nested media ids; entry and singleton schemas take `publishDocument`.
- 93d0c66: Add the plugin lifecycle (ADR 0033): install, approve, activate, deactivate and uninstall, with safe boot and `CMS_SAFE_MODE`. A plugin's context grants only what its approved permissions allow (ADR 0034); a plugin that fails to load is left deactivated with the `plugin_failed` notice of System.
- Updated dependencies
- Updated dependencies [d3fd9af]
- Updated dependencies [4bc7ab0]
- Updated dependencies [c4b074c]
- Updated dependencies [941878c]
- Updated dependencies
- Updated dependencies [217897e]
- Updated dependencies [a60aed6]
- Updated dependencies [4286913]
- Updated dependencies [5e14f12]
- Updated dependencies [5c15799]
- Updated dependencies [4e83a5f]
- Updated dependencies [099a322]
- Updated dependencies [6382a65]
- Updated dependencies [67fed65]
- Updated dependencies [632c568]
- Updated dependencies [347e1f6]
- Updated dependencies [5011c4d]
- Updated dependencies [e0eda13]
- Updated dependencies
- Updated dependencies [a97e365]
- Updated dependencies [79ae2a1]
- Updated dependencies [940a76e]
- Updated dependencies [93d0c66]
- Updated dependencies [2213e28]
- Updated dependencies
- Updated dependencies [45c9cff]
- Updated dependencies [667f7c0]
- Updated dependencies [713dc5c]
- Updated dependencies [17e911e]
- Updated dependencies [6c96182]
- Updated dependencies [9eb5ca4]
- Updated dependencies [808ef4d]
  - @coreleaf/schema@0.5.0
  - @coreleaf/sdk@0.3.0
  - @coreleaf/admin-ui@0.3.0
  - @coreleaf/editor@0.2.0

## 0.2.0

### Minor Changes

- fe108bf: Appearance in the admin, with `theme:manage`.
  - **Theme:** lists the site's themes with what stops each one. Activating one first says which entries chose a named template it does not offer, then asks to confirm.
  - **Tokens:** a color picker that writes hex, oklch as text, "Reset to default" per token, read-only tokens when `cms.config.ts` sets them, and a note on each override the theme ignores.
  - **API:** `GET /api/appearance/themes`, `POST /api/appearance/themes/activate` and `GET`/`PUT /api/appearance/tokens` go through the settings service.
  - **Settings:** a setting may name a capability that changes it besides `settings:manage`; `theme.active` and `theme.tokens.*` name `theme:manage`.
  - **Docs:** the guide for theme authors is in the base theme's README.
- 9dfb4fa: Entries choose a named template (ADR 0027). The new `template` column is kept in revisions and rendered through the template hierarchy. A write accepts `null`, a template the active theme offers for the collection, or the stored value unchanged; anything else is refused with `template_not_offered` on `body.template`.

  `GET /api/collections/:collection/templates` lists what the active theme offers. `countEntryTemplates` counts the chosen templates in one grouped query.

  The entry form has a Template selector in its side column, with a notice when the active theme does not offer the stored template, and the template takes part in the conflict merge. "Merge and save" no longer reverts a slug the other person changed.
- cb374dd: Islands on the public site: `defineIsland` declares a component with a Zod schema of its props, checked by the server while rendering and sent in the container's `data-cms-props` attribute; the core serves Preact and the islands loader, writes the import map hashed in the CSP and preloads the modules, only on pages with islands. Theme assets with `uses` are linked only where their blocks or islands appear. The base theme's header menu on small screens is a native `<details>` enhanced by its island. Props that fail or weigh more than 32 KB are shown in Settings → System.
- 1a096aa: Appearance → Menus.
  - **Menus:** an editor builds menus with entries, terms, archives and custom links, nests them one level and moves them with buttons. Hidden items say why, and the menu is assigned to the theme's locations.
  - **Navigation:** Appearance opens with `menus:manage` too.
  - **Dialogs:** deleting an entry names the menus it is in, and activating a theme names the locations it leaves empty.
  - **Base theme:** it declares `header` and `footer`.
- 35ddee3: Add URL, email and location fields to collection contracts, storage, generated forms and the collection builder. Render public links and locations using a configurable external map URL, without loading map scripts or tiles. Include field definitions in configuration round trips and keep the admin initial bundle within its existing budget.

  The media list's `mime` filter takes several exact types or families separated by commas, and the media picker filters by its field's `accept` on the server.
- b747812: A page cache for the public site: pages for visitors without a session are kept in memory, bounded by `cache.maxBytes` in `cms.config.ts` (64 MiB by default, `0` turns it off), and dropped by tag when the content they show changes, after the change is committed. Anonymous pages carry a strong ETag and answer 304. The core emits change events after each commit. Settings → System shows the cache and can empty it (`POST /api/system/cache/clear`).
- 35ddee3: Add opt-in, indexed public listing filters for first-level number, date, boolean, select, term and location fields. Share normalization across API lists, template queries, native HTML forms and page-cache keys. Include dry-run index changes, collection-builder controls, translated base-theme forms and isolated SQLite/Postgres integration coverage.
- 3c1cffb: Reading and route adjustments. A posts page set while the front page shows the posts is kept and ignored. Site notices (a term without a page because its path is taken, a taxonomy whose slug is a reserved prefix, a Reading combination of `cms.config.ts` that is not applied) are listed by the config status and logged once. Taxonomies whose slug is a reserved prefix no longer fail to load: their terms have no pages. Deleting the front page or the posts page for good needs `?confirm=true` and clears the setting. A term whose path is taken is refused on `slug`, naming what holds the path.
- f3d0330: Public pages carry a description, a canonical URL from the base URL, Open Graph with the featured image and the feed's link. The site serves `robots.txt`, `sitemap.xml` (an index above 50,000 URLs) and the posts' RSS feed at `feed.xml`. New setting `site.tagline`. Every API request body but an upload's is limited by `CMS_MAX_JSON_BYTES` (2 MiB by default): over it, 413 `payload_too_large`.

  The entry form's "Preview" button shows a saved entry's page with its unsaved values in a named tab: `POST /api/preview/collections/:collection/entries/:id`, a form body holding JSON (`form()` in the SDK), never cached.

  Settings → Reading: the front page (latest posts or a static page), the posts page, entries per page and "Discourage search engines".
- 129e2b0: Settings → System shows the state of the site: `GET /api/system/status` (`settings:manage`) returns the site notices, the themes (requested, active, restart required, the available ones and what stops them), the node and mark types rendered without a component and the last 50 template errors, kept in memory since `since`. The dashboard says how many notices there are and names a theme that fell back or a site without any. `SiteNoticeSchema` and `SystemStatusResponseSchema` in `@coreleaf/sdk`.
- fa6b189: The public site renders templates and a layout with queries.
  - **Pages:** each page gets its media in one query, and `richText(source, path)` and `media(id)` bound to it. `?page` has one owner per route.
  - **Themes:** a theme past a query limit is not activated. Query functions that throw, or that name what the site lacks, give notices.
  - **Settings → System:** it shows what pages worked around, such as missing media or fields that are not rich text.

### Patch Changes

- 129e619: `pnpm dev` compiles the base theme in watch mode and restarts the server when it changes. The base theme passes an accessibility check with the WCAG 2.2 AA rules on every level of the hierarchy.
- 44438c5: The labels of `theme.json` can be translated for the admin. The base theme offers "Full width" for pages.
  - **Labels:** named templates, menu locations, fonts and tokens (`tokenLabels`, new) share one label schema with optional `translations` by locale. The admin shows each label in its own language, with `themeLabel` of `@coreleaf/admin-ui`.
  - **Base theme:** "Full width" (es "Ancho completo") renders a page at the site's wide width. Every label of the theme is in English and Spanish.
- Updated dependencies [fe108bf]
- Updated dependencies [bdb2405]
- Updated dependencies [9dfb4fa]
- Updated dependencies [a0b777c]
- Updated dependencies [cb374dd]
- Updated dependencies [0de28d3]
- Updated dependencies [f7eee77]
- Updated dependencies [35ddee3]
- Updated dependencies [b747812]
- Updated dependencies [35ddee3]
- Updated dependencies [3c1cffb]
- Updated dependencies [13c70fe]
- Updated dependencies [d47a5a2]
- Updated dependencies [ec7b131]
- Updated dependencies [358ea3a]
- Updated dependencies [f3d0330]
- Updated dependencies [129e2b0]
- Updated dependencies [0cf5827]
- Updated dependencies [fa6b189]
- Updated dependencies [51ebd71]
- Updated dependencies [25e0760]
- Updated dependencies [172e521]
- Updated dependencies [f2ee650]
- Updated dependencies [44438c5]
  - @coreleaf/sdk@0.2.0
  - @coreleaf/schema@0.4.0
  - @coreleaf/admin-ui@0.2.0
  - @coreleaf/editor@0.1.1

## 0.1.0

### Minor Changes

- fa968e6: The admin's web installer and settings screen (ADR 0024, ADR 0025): a site without users opens the installer, which signs the new admin in; the settings screen edits the site's name, languages, permalink and media limits, enters secrets, and shows locked settings and secrets that cannot be read. `@coreleaf/sdk` exports `MIN_PASSWORD_LENGTH`.
- 4b094da: The admin's side column shows the site's name with "View site", icons, and the collections under Content; the user menu shows the role. The Content page has a card per collection with its entry count and "New". The user menu and sign-in load as their own chunks, so the initial script is about 26 KB gzip smaller.
- 95dbc82: Settings has a "Config files" section, for `config:manage`: whether the database drifted from the config files, an export, and an import whose plan is reviewed, confirmed when it removes or rewrites data, and applied by its hash. Structure links to it while the files differ, and the dashboard lists required secrets the server cannot read. Settings shows only the sections the user's capabilities open. The SDK exports the config response types, and an import's errors carry the plan with the same fields as its answer.
- 36a1d42: Rich text fields are edited with the Tiptap editor: toolbar, `/` menu, images from the media library, YouTube and Vimeo videos. A document with content the editor does not know is shown read-only and not sent.
- c3013c6: The editor's toolbar is one row of icons with tooltips and shortcuts, a block type menu and an "Insert" menu; what does not fit moves to "More". `@coreleaf/admin-ui` adds `Toolbar`, `Tooltip` and checkbox and radio menu items.
- 5345f88: The editor reads as text: styled headings, lists, quotes, code and dividers at a reading width, and a hint in an empty document. Images and videos are blocks with edit and remove actions; an image without alternative text opens its dialog when publishing fails. A stored node with `content: []` no longer breaks the editor.
- 9cb2662: The entries list of each collection: search, filters by status, author and term, order, pages and a trash view, all kept in the URL. Publishers see the entries waiting for review on the dashboard. Entry selectors in forms can search.
- e41cd14: Editing entries: submit for review, publish, unpublish and return to draft by capability; trash, restore and delete for good; and a conflict dialog that says who changed the entry and what, merging by field when the changes do not overlap.
- 6655ef3: The entry form has two columns: the title and the fields first, and a side column with the status and actions, the URL with "Edit" for the slug, the author, the parent, the terms and the fields marked for the side. Single groups collapse while empty, multiline text uses a text area, and single image fields show a thumbnail with "Choose image".
- c755106: Revisions of an entry under its form: date, author and status, and a confirmed restore that saves the old values as a new change.
- 0e8bd4a: Forms generated from the schema: the admin edits the entries of any collection and any singleton, runtime ones included, with an input for every field type and the server's own checks. `MoveButtons` keeps the focus on the item that moved. `issuesFromZod` reads a missing select option (`invalid_value`) as `required`.
- e0c6509: Stable issue codes (ADR 0017): every validation issue carries a `code` and the `params` a translated message needs; `issuesFromZod` in `@coreleaf/schema` gives them. A slug in use is a `409 conflict` with the issue on `body.slug`. `withoutNulls`, `withDefaults` and `emptyValues` move from `@coreleaf/core` to `@coreleaf/schema`. Breaking in `@coreleaf/sdk`: `fieldErrors()` returns issues (`{ code, message, params }`) instead of messages, and also takes a form's own issues.
- dfa0901: The media library at `/media`: a grid filtered by name, type and uploader; uploads with the button or by dropping files, each with its progress, at most three at once; a panel with the details, the alternative text, the URL and deletion, which names and links the entries that still use the file. The image picker uploads too, and the media settings show the storage, read-only. `readResponse` checks a response received outside `fetch` (such as an `XMLHttpRequest` upload) against a route's contract.
- 4997453: Pages as a tree: move an entry up or down among its siblings, or to another parent, with a confirmation when published addresses change.
- 42417c3: A user created by another user must change the password at the first sign-in. The admin shows only the password change and sign-out until then, and every user has "My account" in the account menu: their name and their own password, changed with the current one.
- 88b9718: Pasting from Google Docs, Word and web pages keeps headings, lists, links, bold and italic, and nothing else. Pasted images are left out, with a notice to upload them to the media library.
- 293dcdc: The settings screen has sections with their own address, an unsaved-changes bar, permalinks in plain language with a custom pattern builder, one searchable "Site language" field and file types as checkboxes. `@coreleaf/admin-ui` adds `Combobox`. Saving settings asks once for every change of published content.
- 87ef3d0: The Structure section at `/structure` (with `collections:manage`): collections, singletons and taxonomies, those from code read-only. A definition is created or changed with its fields (each type's properties, the `admin.placement` and `admin.multiline` hints, subfields of groups, options), and every change is reviewed as readable steps before it is applied as that exact plan: losses need confirmation, the values of a removed option in use are moved or emptied, and a plan that changed is shown again. A field's identifier and an option's value are under "Advanced"; changing them is a declared rename. Deleting asks for the slug, is refused while other definitions refer to it (linked), and says how to restore the snapshot. `MigrationDryRunSchema` describes the plan's `refusals`.
- 910d089: Settings has a "System" section, for `settings:manage`: the plugins whose hooks the circuit breaker switched off and its events, read-only. A hook's error is shown as plain text, cut to 300 characters, without a stack trace; the full error stays in the server's log. The dashboard warns when a plugin's hooks are switched off.
- b028c47: A screen for the terms of each taxonomy: a tree when it is hierarchical, with terms added, renamed and moved in place, and a confirmation before deleting one that entries use.
- 162333c: Users in the admin: the list filtered by role, a user created with a typed or generated password (shown once, with Copy), their details and role, a new password set for them, and their deletion, which says what they own and gives it to an author, an editor or an admin once their email is typed. One's own account cannot be deleted nor lose the admin role.

### Patch Changes

- 5418be6: A stored rich text document the registry does not know is tolerated only while it does not change, and cannot be published; the error names the unknown node, mark or attribute.
- 69e5414: Breaking in `@coreleaf/schema`: the plugin and theme manifests (`PluginManifestSchema`, `ThemeManifestSchema`, `PERMISSIONS` and their parts) are exported from `@coreleaf/schema/manifests`, not from the main entry, so code that does not read manifests does not load `semver`. `@coreleaf/schema`, `@coreleaf/sdk` and `@coreleaf/admin-ui` declare `sideEffects`. The admin loads every screen but the shell, sign-in and the dashboard lazily, and its build fails when the initial chunk is over budget.
- 3fd1350: The server validates rich text with the base nodes and marks (`createBaseContentRegistry`): links limited to safe addresses, embeds limited to YouTube and Vimeo and stored normalized, images required to have an alternative text to be published. Media used inside rich text cannot be deleted. New table `cms_content_media`.
- Updated dependencies [fa968e6]
- Updated dependencies [dad1bd7]
- Updated dependencies [02e2d06]
- Updated dependencies [90850da]
- Updated dependencies [95dbc82]
- Updated dependencies [eedc1b8]
- Updated dependencies [3c760c0]
- Updated dependencies [1b03167]
- Updated dependencies [4a8ee07]
- Updated dependencies [500563e]
- Updated dependencies [36a1d42]
- Updated dependencies [c3013c6]
- Updated dependencies [5345f88]
- Updated dependencies [2f33227]
- Updated dependencies [99a5a20]
- Updated dependencies [c8991dd]
- Updated dependencies [5418be6]
- Updated dependencies [0e8bd4a]
- Updated dependencies [e0c6509]
- Updated dependencies [69e5414]
- Updated dependencies [3399203]
- Updated dependencies [dfa0901]
- Updated dependencies [89c91e0]
- Updated dependencies [2cbcff0]
- Updated dependencies [e425a0d]
- Updated dependencies [f8090cc]
- Updated dependencies [8ae5de5]
- Updated dependencies [88b9718]
- Updated dependencies [3fd1350]
- Updated dependencies [0f8f21b]
- Updated dependencies [f2b2c58]
- Updated dependencies [4341b34]
- Updated dependencies [293dcdc]
- Updated dependencies [a1f7dc0]
- Updated dependencies [2190802]
- Updated dependencies [87ef3d0]
- Updated dependencies [684471c]
- Updated dependencies [78ff663]
- Updated dependencies [89c3df3]
  - @coreleaf/sdk@0.1.0
  - @coreleaf/schema@0.3.0
  - @coreleaf/admin-ui@0.1.0
  - @coreleaf/editor@0.1.0
