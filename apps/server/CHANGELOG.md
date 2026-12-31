# @coreleaf/server

## 0.6.1

### Patch Changes

- 2baf026: `page.listing_url`: the page that lists an entry's collection (the front page or the posts page for the site's index, the archive for another collection, `nil` without one). The `blank` and `blog` starters link every post from an article with it.
- f24e109: The entry editor shows what else its page's template reads (singletons and other collections), and says when the template never shows the entry's text. An internal route, `template-reads`, answers it.
- Updated dependencies [e2e0129]
- Updated dependencies [0231c68]
- Updated dependencies [2baf026]
- Updated dependencies [5294623]
- Updated dependencies [00ead81]
- Updated dependencies [f24e109]
  - @coreleaf/admin@0.6.1
  - @coreleaf/render@0.6.1
  - @coreleaf/core@0.6.1
  - @coreleaf/schema@0.6.1
  - @coreleaf/db@0.6.1
  - @coreleaf/sdk@0.6.1
  - @coreleaf/plugin-kit@0.6.1
  - @coreleaf/plugin-forms@0.6.1
  - @coreleaf/plugin-map@0.6.1
  - @coreleaf/plugin-sections@0.6.1
  - @coreleaf/theme-base@0.6.1
  - @coreleaf/plugin-pages@0.6.1
  - @coreleaf/plugin-posts@0.6.1
  - @coreleaf/plugin-seo@0.6.1

## 0.6.0

### Minor Changes

- 8fd816d: `cms backup` writes a `.tar.gz` of a running SQLite site, which any `tar` opens: the database, the uploaded plugins and themes, the local media and, when asked, the bucket's; never the encryption key. A deleted data's copy whose snapshot file is gone shows as not available.
- 18bce69: `cms restore` puts a backup on an empty, stopped site; without the backup's key, `--without-key` leaves the secrets out and System lists them. A secret a plugin makes can be declared `"generated": true`.
- 2ea6bff: Scheduled backups: `backups` in `cms.config.ts` uploads a backup to a private bucket of its own every few hours and keeps the newest, with Settings › Backups and a notice when one fails.
- afd868f: A plugin's block loads its data wherever the page renders it: in a singleton the layout shows, or in an entry a template's query brings, and the page is still cached. At most 30 loads a page within 2 s; a block shown with its fallback is a notice in System. A block's render gets `appearance`, so the same form can show twice on a page with ids of its own.
- a859970: Themes are Liquid only (ADR 0058). **Breaking:** `@coreleaf/plugin-kit` no longer exports `defineTheme`, `defineTemplate`, `defineLayout` nor their types and probes (`defineIsland` stays, for plugins); `theme.json` refuses an `entry`; `@coreleaf/core` drops `THEME_IMPORT_TIMEOUT_MS` and `checkThemeTargets`, and `cms check` refuses any script of a theme that is not an island's asset.

  A theme in a folder, or uploaded, needs no `package.json`: `theme.json` then gives its `name` and `version`. In development the server watches the folders of the themes `cms.config.ts` lists and uses a change at the next request, emptying the page cache; a change that does not compile keeps the last version and says why in the log. A theme's update or rollback no longer recommends a restart. A page queries only the menus its template and layout read, and renders an entry's rich text once.
- 4528809: `cli config check` reads the environment and `cms.config.ts` without starting the server nor opening the database, says what the server would start with, and exits with 1 on a problem a start would hit.
- c99774c: A core update with migrations pending copies a SQLite database first (`VACUUM INTO`, mode 600, the three most recent kept), and does not migrate without the copy; the log and System say where it is.
- 782be06: The core's mail (ADR 0059): `mail` in `cms.config.ts` sets one SMTP server, TLS required. A plugin with the new `mail:send` permission queues a message with `context.mail.send` (bare recipients, a one-line subject, plain text, an optional reply-to), delivered from the site's address by a job of the core with retries, limited per plugin and hour, and deleted once delivered or at most 7 days later. Job names that start with `cms:` are the core's.
- 97e58d7: A template's data block takes `filters` on an `entries` query: `any`, `range` and `boolean` on filterable fields, and `relates`, which matches a relation field holding the entry the page shows (`"to": "page"`) or one by slug or id. `q.entries` gains `related`. A filter the collection does not offer empties the query with the page notice `filter_unavailable`, instead of failing the page. The reference lists the data block's queries and filters.
- 7433696: Forms emails each submission to the addresses a form lists, with the visitor's address as the reply-to (ADR 0059); a submission never fails because of its email. A bundled plugin's new permissions are granted with the core's update, with a notice in System (ADR 0045). Settings › Email shows the mail server read-only and sends a test message to the admin who asks.
- ed43989: `Secure` cookies and HSTS follow `CMS_BASE_URL` (`https:`), never on localhost; `GET /api/health` asks the database (`pingDatabase`) and answers 503 `unavailable` when it does not answer.
- 1228d53: A user's last sign-in (ADR 0052): a column of the user with its migration, set on each successful sign-in, and `lastSignInAt` in the user's response for whoever manages users.
- 3cad8da: The theme engine of ADR 0058: LiquidJS 10.31.0 in `@coreleaf/render`, with a fixed configuration (every value escaped but the core's `SafeHtml`, own properties only, unknown filters refused, files from memory, parse, render and memory limits), `include` and the `raw` filter refused, and the core's filters `date`, `t` and `asset_url`. A new site setting, `site.timeZone` (an IANA name, `UTC` by default), in which `date` shows dates; it is in Settings › General.

  The data a Liquid template sees (ADR 0058): `@coreleaf/schema` gains its schemas (`ThemeDataSchema` and the rest, every key in snake_case, `SafeHtmlSchema`, `THEME_FIELD_VALUES`, `THEME_NODE_ATTRS`, `themeNodeSchema`) and `fromSnakeCase`, the inverse of `toSnakeCase`; `@coreleaf/render` gains `themeData()`, which builds it, and the filters `image_url` and `image_tag`.

  Loading a Liquid theme (ADR 0058): `theme.json`'s `entry` is optional, with `defaultLocale` and `islands`; `@coreleaf/core` reads and compiles a theme's templates, parts, locales and data blocks (`readLiquidThemeFiles`, `compileLiquidTheme`), and `cms check` reports their errors and warnings. A Liquid theme is not activated yet.

  Rendering a Liquid theme (ADR 0058): a theme without `entry` is compiled when activated and the public pipeline renders it: its template from the hierarchy, its data blocks' results in the data model, `layout.liquid` around it with `content`, its menus, its `parts/blocks/<type>.liquid` for core nodes, and its optional `templates/500.liquid`. `@coreleaf/render` gains `richTextHtml`, `themeNodeAttrs`, `themeQueryResult` and `themeFieldValues`; `renderPage` takes a `SafeHtml` body.

  **A Liquid theme's islands.** `{% island "name", prop: value %}…{% endisland %}` renders HTML that works without JavaScript; the island's script, declared in `theme.json` `islands`, is an ES module whose default export the loader calls with the element and the props, checked on the server. A page whose islands are all its theme's loads no Preact.

  The base theme in Liquid (ADR 0058): `@coreleaf/theme-base` is a theme of Liquid files, with nothing to build, and the same HTML as before; its header menu's island is a plain browser module that takes no props. The data model gains `page.field_list`, `summary_source`, `listing.pagination`, `listing.filters` and `listing.reset_url`, and the engine a `number` filter; `date` shows a date field's day as it is; `templates/404.liquid` is accepted. `scripts/measure-render.ts` measures the base theme's pages without the page cache.
- 76f7323: `GET /api/me` carries the CMS's version (signed-in only), for the admin's sidebar.
- 058f8ed: Image variants are WebP, with one at the image's own width up to 1,920 px; `src` and `srcset` list variants only, link previews never get a WebP, and `cms media process` regenerates the variants of the older recipe.
- 5df85b8: `server.trustedProxies` no longer takes `"cloudflare"`: it fitted only plain HTTP from Cloudflare to the origin. Behind Cloudflare, use the `"tunnel"` preset, or Caddy in front with `["127.0.0.1/32"]`.
- 3fb47c1: Node 24 from 24.3.0 (ADR 0062, amended): the whole suite passes from that release; 24.0.0 to 24.2.0 failed it. Node 26 from 26.0.0, as before.
- 1bbc259: One version for every published package (ADR 0062): `@coreleaf/server` is now `coreleaf`, with the `cms` command and `defineConfig` (`import { defineConfig } from "coreleaf"` in a site's `cms.config.ts`). The internal packages say so in their description. The first common version is 0.6.0.
- 33a090f: Reads across collections (ADR 0051): `GET /api/entries/counts` (live entries by collection and status) and `GET /api/entries/recent` (the last edited), as the user may see them, never the trash. Their contracts are `overviewApi` in `@coreleaf/sdk/overview`.
- bad1208: The release archive (ADR 0061): the server checks Node's version against its `engines` at start, ships `bin/cms` and the files it reads at start (`client/form-back.js` was missing), and leaves its test helpers out of its build. The admin's dependencies are development dependencies: only its build is served.
- da9766f: The site's commands (the alpha's task 2): `cms dev` runs the server in development for a site's folder, says when its port is in use (`--port` picks another) and starts the server again when `cms.config.ts` or `.env` changes; `cms start` runs it in production; `cms pack` packs a theme or a plugin into the zip the admin uploads, deterministic and checked as an upload. The admin's bundle budget counts each chunk once on Windows.
- 711de4c: The site's folder (ADR 0061): `CMS_SITE_DIR`, the current directory by default, for the server and the CLI. Every relative path starts from it, its `.env` is read under the environment's own variables, and `cms.config.ts` loads without `node_modules`, importing the server's own copies of the shared names.
- b4f41e4: The site's icon: a `site.icon` setting in Settings › General, an image of the library. The core makes square PNGs of it at 32, 180 and 512 pixels on demand (`ImageProcessor.icon`), serves them at `/icon-32.png`, `/apple-touch-icon.png`, `/icon-512.png` and `/favicon.ico`, and links them in every page's head with the media id as their version. It counts as a use of the file and travels with the configuration. A settings screen's image choice is named by its field's label.
- 78b5f4b: Structured logs: JSON lines in production, `CMS_LOG_LEVEL`, mandatory redaction of secrets, cookies and bodies, and one line per request with the client's address truncated unless `CMS_LOG_FULL_IP=1`.
- 321ddc9: An `entries` query takes `fields` (at most 10): each entry summary in a Liquid theme carries `fields.<name>`, valued as a page's, with named relations and term fields resolved in one query per target collection and one for every term. Rich text and internal fields are never given. Every summary gains `fields`, empty unless named.
- ff98f01: A theme declares settings in `theme.json` (`settings`, `settingLabels`, `settingDescriptions`), edited in Appearance › Theme settings (`GET`/`PUT /api/appearance/settings`) and read as `settings.<name>`. The site's logo (`site.logo`) and social links (`site.social`) are core settings, in Settings › General and Settings › Social links, which every theme reads. A setting that holds an image counts as a use of the file: the media conflict's details gain `references.settings`. The base theme shows the logo and the social links, and declares `footer_text`.
- 7f8b80e: `server.trustedProxies` in `cms.config.ts`: the client's address from Cloudflare, a local Cloudflare Tunnel or the site's own proxies, never from anyone else; rate limits count IPv6 by its /64, and with the tunnel the server listens on loopback only.

### Patch Changes

- 5ed7e08: `cms check` reads `templates/500.liquid` against what it receives, the site's name, tagline, address, locale and time zone and `error.status`: no false warning for `error.status`, a warning for anything else, and for a data block or an island there, which never run.
- ca52ba2: The link the server logs for the web installer keeps its setup token again: the log's redaction had replaced it.
- 25db609: `cms config check` checks the mail server's credentials and says which server the site sends from.
- 0731163: Node 24 from 24.0.0 and Node 26 from 26.0.0 (ADR 0062). `cms dev` restarts the server only when `cms.config.ts` or `.env` changed in content.
- e8eb451: A plugin can declare an `icon` in `plugin.json`, a name from the list of lucide's icons the CMS draws; `cms check` warns of one it does not have. The Plugins screen shows it on each plugin, with the version beside the name, the state as a badge, permissions grouped with their full text under "View details", the rarer actions and uninstalling in a "…" menu, filters, and uploads in a modal.
- Updated dependencies [14c8f28]
- Updated dependencies [33a090f]
- Updated dependencies [75726cc]
- Updated dependencies [1a3497f]
- Updated dependencies [e7da5f2]
- Updated dependencies [e50fee1]
- Updated dependencies [76f7323]
- Updated dependencies [93338ee]
- Updated dependencies [04b27ea]
- Updated dependencies [c035b8b]
- Updated dependencies [a09f847]
- Updated dependencies [8fd816d]
- Updated dependencies [18bce69]
- Updated dependencies [2ea6bff]
- Updated dependencies [afd868f]
- Updated dependencies [19cd420]
- Updated dependencies [a859970]
- Updated dependencies [c99774c]
- Updated dependencies [782be06]
- Updated dependencies [97e58d7]
- Updated dependencies [5ed7e08]
- Updated dependencies [9462ca5]
- Updated dependencies [7433696]
- Updated dependencies [ed43989]
- Updated dependencies [1228d53]
- Updated dependencies [3cad8da]
- Updated dependencies [38bc7f4]
- Updated dependencies [76f7323]
- Updated dependencies [058f8ed]
- Updated dependencies [014e46b]
- Updated dependencies [5df85b8]
- Updated dependencies [044d910]
- Updated dependencies [e8eb451]
- Updated dependencies [33a090f]
- Updated dependencies [bad1208]
- Updated dependencies [da9766f]
- Updated dependencies [b4f41e4]
- Updated dependencies [14c8f28]
- Updated dependencies [321ddc9]
- Updated dependencies [ff98f01]
- Updated dependencies [7f8b80e]
  - @coreleaf/admin@0.6.0
  - @coreleaf/plugin-forms@0.6.0
  - @coreleaf/core@0.6.0
  - @coreleaf/render@0.6.0
  - @coreleaf/db@0.6.0
  - @coreleaf/sdk@0.6.0
  - @coreleaf/schema@0.6.0
  - @coreleaf/plugin-kit@0.6.0
  - @coreleaf/theme-base@0.6.0
  - @coreleaf/plugin-seo@0.6.0
  - @coreleaf/plugin-map@0.6.0
  - @coreleaf/plugin-pages@0.6.0
  - @coreleaf/plugin-posts@0.6.0
  - @coreleaf/plugin-sections@0.6.0

## 0.4.0

### Minor Changes

- 0ad7a9d: A plugin's block may load what it shows before the page renders (ADR 0036): `load(attrs, ctx)` runs beside the template's queries, a second at most, its result reaching `render` as `data`; it tags the page (`context.pages.invalidate` drops it) or makes it private, and a failure shows the block's neutral `fallback` and keeps the page out of the cache.
- Blocks hold a place as a `location` attr, checked as a `location` field is (ADR 0036), with the same input in the editor. A block's `load` gets the site's public data in `ctx.site` (name, tagline, URL, language and `mapLinkTemplate`), with no permission (ADR 0034). `defineIsland({ load: "visible" })` waits until the island nears the screen, and its script is not preloaded (ADR 0029).
- d3fd9af: Pages, posts, categories and tags are declared by the bundled plugins `@coreleaf/plugin-pages` and `@coreleaf/plugin-posts`, which take over a site's stored definitions at boot without moving any data (ADR 0045).

  Breaking changes (0.x):
  - The setting `posts.permalink` is now `plugin.@coreleaf/plugin-posts.permalink`. Its stored value moves at boot; the old key is still read from `cms.config.ts` and from a config import, with a notice.
  - `cms.config.ts` refuses the slugs `pages`, `posts`, `categories` and `tags`, and the `pages` key.
  - `posts: false` is deprecated: use `plugins: { disabled: ["@coreleaf/plugin-posts"] }`. A plugin turned off there cannot be activated from the admin.
  - `BUILT_IN_COLLECTIONS`, `POSTS_TAXONOMIES` and `PostPermalinkSchema` are removed from `@coreleaf/schema`.
  - A plugin in the API lists says whether it is `locked`: `"required"` (the site needs it: `pages`) or `"config"` (turned off in `cms.config.ts`).
  - A plugin whose tables or content types need a confirmed change stays active and waits at boot, instead of being made inactive.
- `cli check` takes a `.zip`: it reads it as the admin reads an upload, checks it as an upload and prints its files' hash, the version's (ADR 0044).
- 3758571: `cms check <folder>` (also `cms theme check` and `cms plugin check`): checks a theme or plugin package without a site, its manifests and the imports of every script it lists, with a readable report or `--json`. The core exports `checkPackage`, `discoverTheme`, `discoverPlugin` and `ISLAND_IMPORTS`.
- 4bc7ab0: Breaking: the site's index and the front page are roles a collection declares (`index`, `frontPage`), with `templates: "page" | "single"` for its hierarchy (ADR 0046). The template targets `posts-page` and `shows: "posts"` are now `index-page` and `shows: "index"`; `cms check` and loading a theme refuse the old names. Without an index, `/feed.xml` is a 404.
- 941878c: An entry's summary and image are decided in one place (ADR 0046): a collection may name them with `fieldRoles`, else the fields `excerpt` and `featuredImage` play them. Templates get them as `entry.preview` and on each listed entry, the feed gives the whole summary, and a plugin's `render:head` receives the page's site, roles, preview and SEO group, resolved by the core (ADR 0048). `plainText` and `shorten` move to `@coreleaf/schema`.
- What a forms plugin needs from the core. Public forms whose fields come from data, within the core's limits (ADR 0040), and the core's page for a refused plain form; a dropped submission is answered as an accepted one and counted in System. `http:fetch` to the host of a setting (ADR 0034). A plugin's own capabilities, admin-only, while it runs (ADR 0009). Routes that answer a file, streamed, with a name the core builds (`download`), a route's own 404 and 409 (`routeError`) and `no-store` on every plugin route (ADR 0038). Orders, keyset pages, counts and ranges on plugin tables (ADR 0035); `links.entryPath`; `settings.setSecret` and `secretStatus` (ADR 0039). The honeypot is hidden by the core's stylesheet, not by an inline style the public policy refused.
- 217897e: A site without a front page and without an index (a landing site with posts deactivated) answers `/` with the theme's 404, never cached, and System and Reading show `front_page_missing`. The posts page without an index shows its own content. Deactivating a plugin shows the addresses its content types stop serving and, when `/` would be left empty, offers a page as the front page in the same step (ADR 0046). Breaking (0.x): the deactivation's dry run gains `routes` and `frontPage`, and `blockUses` may be 0.
- 4286913: A `member` role without capabilities, for people who sign in to the public site: never an author, told the admin is not for them. The public site reads who visits from the session's signed cookie (60 s), without the database, and serves members cached pages privately; the admin's API still reads the session from the database. SQLite migrations run with foreign keys off and are checked afterwards, so rebuilding a table never cascades.
- 5e14f12: Themes and plugins can be read from an uploaded zip, before any of their code runs (ADR 0044): only regular files and folders with safe names, within size limits and without zip bombs, then checked as `cms check --upload` checks them. An uploaded package's server code imports by name only what the server shares (`SERVER_SHARED_IMPORTS`) and Node's modules.

  Admins upload themes and plugins from Appearance and Plugins (`plugins:install`, `plugins.allowUploads`): each version is kept in the data directory with its hash, nothing of it runs until it is activated, and its imports by name load the server's own copies. A package `cms.config.ts` declares wins over an uploaded one, with a notice in System.

  An uploaded plugin updates to a newer uploaded version without a restart: confirming approves its new permissions, its tables are copied before they change, and when the new version fails the copy is restored and the previous version runs again. A deployment that adds permissions waits, still active, for an admin's approval.

  An uploaded plugin's update can be rolled back from Plugins: when the update changed its tables, their copy is restored after a dry run that counts the records created since; otherwise only the previous version's files are used. The site's content is never touched. The version in use and the two previous ones are kept, and "Delete previous versions" frees the rest.
- 5c15799: A plugin's collection can bind its URL pattern to one of its settings (`"routing": { "pattern": { "setting": "permalink" } }`): the core checks the pattern, confirms the published entries that move and redirects their old addresses (ADR 0047).
- 4e83a5f: Plugins add admin pages (ADR 0037): precompiled ES modules declared in `plugin.json` (`admin`, with the `admin:ui` permission, renamed from `admin:pages`), checked at install and by `cms check` (only the shared names and their own modules; no bundled React or ReactDOM), served with the plugin's files, and loaded lazily at `/admin/plugins/<plugin>/<page>` through the admin's import map, which shares React, `react/jsx-runtime`, ReactDOM and `@coreleaf/admin-ui`. Plugins also add panels to slots (`entry.sidebar`, `dashboard`, `plugin.settings`) and their own editors for their blocks, which fall back to the generated form when they fail.
- 099a322: Plugins in the API and the admin: `/api/plugins` (`pluginsApi`, kept out of `api`) to list, install, approve, activate, deactivate and uninstall plugins and to delete the copies of their tables; `plugin_failed` and `plugin_permission` error codes; safe mode and plugin data copies in System; the admin's Plugins screen. `PERMISSIONS` is on the main entry of `@coreleaf/schema`.
- 6382a65: Plugins' API routes (ADR 0038): `definePlugin({ routes })` with `pluginRoute`, served under `/api/plugins/<plugin>/…` while the plugin runs, with the core's session, origin, body limit and access checks, the input checked by Zod and the answer by its schema. Needs `api:routes`.
- 67fed65: Plugins' block styles and islands (ADR 0036): read at activation and served under `/assets/plugin/<segment>/<hash>/`, a block's style only on pages that use it, a plugin's islands in the page's import map, named after its namespace; `plugin.json` files must say which block or island uses them.
- 2db35da: Plugins' blocks in the core and the public render (ADR 0036): the namespace stored in `cms_plugins` and claimed once per package; installed plugins' blocks registered from their manifests, active or not; renders of running plugins, nothing for the others; a module whose blocks do not match `plugin.json` is refused; plugin changes empty the page cache.
- 347e1f6: Plugins' blocks in the editor (ADR 0036): `GET /api/blocks` lists the blocks of installed plugins; the rich text editor inserts a running plugin's blocks from `/` and the Insert menu and edits them with a form generated from their attrs; a deactivated plugin's blocks are kept and locked. `@coreleaf/editor` adds `pluginBlockNode`.
- 5011c4d: The uses of a deactivated plugin's blocks are counted (ADR 0036): deactivating asks for confirmation when entries use them, System shows how many entries do, and a save recounts. Site notices may carry a `count`.
- e0eda13: Plugins declare their own collections, taxonomies and singletons in `plugin.json`, with the `content:define` permission. Their slugs are claimed at install; the definitions are applied at activation, adding before the plugin's code runs and removing after it runs, and an update whose code fails takes back only what it added. While the plugin does not run, its content stays editable in the admin but is not served: no page, no API for anonymous readers, no sitemap entry, no filter terms, no redirect to it, and menus hide it with the reason `pluginInactive`. Uninstalling keeps its content detached, and installing the same package again brings it back.
- A plugin block may add origins from its settings to `img-src` and `connect-src`, only on the pages that render it (`render:csp`, ADR 0049). A setting that feeds a policy (`cspSource`) must be an `https:` address on a plain host name, and only its origin reaches the policy, written by the core. The admin shows the permission with its pairs, and an update that widens them asks again.
- 740e49a: Public forms for plugins (ADR 0040): `definePlugin({ forms })` with `pluginForm`, served at `/api/forms/<plugin>/<name>` from the site's origin (`Origin` or `Sec-Fetch-Site: same-origin`, no CSRF token), with a rate limit per address, a body limit, fields checked by Zod, the honeypot (`HoneypotField`) and the antispam hook of running plugins. Needs `forms:public`.
- a97e365: A plugin with `render:head` declares in `plugin.json` what it writes in the head (`head: { meta, jsonLd, links }`); the render leaves out the rest. Activating a plugin that writes the same keys as a running one asks the admin to replace it or keep both; when both run, the one activated last wins those keys, and System says so (ADR 0048). Breaking (0.x): a manifest with `render:head` and no `head` is refused.
- 79ae2a1: Plugins add to the head of public pages (`render:head`, ADR 0038): `definePlugin({ head })` gives meta tags, links and JSON-LD as data, checked by `HeadElementSchema`, serialized and escaped by the core (`jsonLdText`), with a timeout, and tagged `plugin:<name>` in the page cache.
- 940a76e: Plugins' scheduled jobs (ADR 0041): `definePlugin({ jobs })` with one-off jobs queued by `context.jobs.enqueue` and recurring ones by interval, in the `cms_jobs` table, taken with a lease, at most four at once per process, with a timeout per attempt, retries with backoff and a dead state. System lists them, with "Retry" for a dead job. Needs `jobs`.
- 93d0c66: Add the plugin lifecycle (ADR 0033): install, approve, activate, deactivate and uninstall, with safe boot and `CMS_SAFE_MODE`. A plugin's context grants only what its approved permissions allow (ADR 0034); a plugin that fails to load is left deactivated with the `plugin_failed` notice of System.
- The bundled map plugin: a `map/map` block shows a place, statically with a link to the site's map service, and drawn with Leaflet once a tile provider and its attribution are set, the provider's origin allowed only where the map shows. Settings' descriptions translate (`settingDescriptions`, ADR 0039), and `/api/blocks` lists a block's `csp`.
- a1196fd: Network safety for plugins (ADR 0040): `context.http.fetch` reaches only the hosts `http:fetch` lists, over `http:` and `https:`, and only public addresses (IPv4 and IPv6 checked after resolution, the connection pinned to the checked address, every redirect checked again), with a deadline and a limit on the answer's size. Incoming webhooks (`definePlugin({ webhooks })`, `webhooks:incoming`) are served without a session, with a rate limit per source, a body limit, the raw body, an HMAC check in constant time and replay protection.
- 45c9cff: Plugins keep redirect rules (`redirects`, ADR 0038): `context.redirects` adds, changes, lists and removes exact or prefix rules, checked when saved (reserved paths, published pages, owners, cycles, 10 000 per plugin), stored in `cms_redirects` and applied from memory after the routes and the slug history while the plugin runs.
- f3b5963: The bundled `sections` plugin (hero, features, call to action) ships with the server and is active on new and upgraded sites; a bundled plugin the site has never recorded is installed and activated at boot, and an administrator's later choice stays.
- 713dc5c: Plugin settings and secrets (ADR 0039): declared in `plugin.json` with the field vocabulary, stored as `plugin.<name>.<setting>` with the site's settings (locked by `cms.config.ts`, exported, secrets never shown), read by the plugin through `context.settings`, edited from Plugins → Settings, and deleted with the plugin's data.
- 17e911e: Installing again a plugin whose data was deleted offers to restore its tables from the copy taken then, after a dry run that counts the rows it brings back.
- 6c96182: The description and Open Graph of public pages move, unchanged, to the bundled `seo` plugin, on by default and replaceable by another SEO plugin (ADR 0048). The core keeps the title, the canonical URL and the feed's link. The head data of `render:head` gains `label`. Breaking (0.x): `@coreleaf/render` no longer exports `shorten`, `plainText`, `DESCRIPTION_MAX_LENGTH`, `SeoImage` or `openGraphLocale`, and `SeoHead` holds only `canonical` and `feed`; a plugin may now write `description`.
- 9eb5ca4: Uploaded themes keep the version they were activated with, and can be updated, rolled back and pruned from Appearance after a dry run; running uploaded code that never ran needs plugins:install.
- 808ef4d: Public pages may vary by visitor (ADR 0042): a plugin declares dimensions in `plugin.json` (`visitor`, with `cache:visitor`; at most 16 values each) and computes a user's value in `definePlugin({ visitor })`, kept a minute; templates read them with `visitor()`, block loads with `ctx.visitor()`, and the page cache keeps one variant per value it read, with `Vary: Cookie`.

### Patch Changes

- c4b074c: The entry's and media's response contracts live in `@coreleaf/schema` (the SDK re-exports them). A plugin's `content` and `media` return `EntryResponse` and `MediaResponse`, and take `EntryListInput` and `MediaListInput`; `createPlugins` takes the responders that build them.
- Updated dependencies [0ad7a9d]
- Updated dependencies
- Updated dependencies [d3fd9af]
- Updated dependencies [3758571]
- Updated dependencies [4bc7ab0]
- Updated dependencies [c4b074c]
- Updated dependencies [941878c]
- Updated dependencies
- Updated dependencies
- Updated dependencies [217897e]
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
- Updated dependencies [2db35da]
- Updated dependencies [347e1f6]
- Updated dependencies [5011c4d]
- Updated dependencies [e0eda13]
- Updated dependencies
- Updated dependencies [ad9575d]
- Updated dependencies [740e49a]
- Updated dependencies [a97e365]
- Updated dependencies [79ae2a1]
- Updated dependencies [940a76e]
- Updated dependencies [93d0c66]
- Updated dependencies [2213e28]
- Updated dependencies
- Updated dependencies [a1196fd]
- Updated dependencies [45c9cff]
- Updated dependencies [667f7c0]
- Updated dependencies [f3b5963]
- Updated dependencies [713dc5c]
- Updated dependencies [4fdcf26]
- Updated dependencies [17e911e]
- Updated dependencies [6c96182]
- Updated dependencies [9eb5ca4]
- Updated dependencies [808ef4d]
  - @coreleaf/render@0.2.0
  - @coreleaf/core@0.4.0
  - @coreleaf/plugin-kit@0.4.0
  - @coreleaf/schema@0.5.0
  - @coreleaf/admin@0.3.0
  - @coreleaf/db@0.4.0
  - @coreleaf/sdk@0.3.0
  - @coreleaf/theme-base@0.2.0
  - @coreleaf/plugin-forms@0.2.0
  - @coreleaf/plugin-map@0.2.0
  - @coreleaf/plugin-sections@0.2.0
  - @coreleaf/plugin-seo@0.2.0
  - @coreleaf/plugin-pages@0.1.1
  - @coreleaf/plugin-posts@0.1.1

## 0.3.0

### Minor Changes

- fe108bf: Appearance in the admin, with `theme:manage`.
  - **Theme:** lists the site's themes with what stops each one. Activating one first says which entries chose a named template it does not offer, then asks to confirm.
  - **Tokens:** a color picker that writes hex, oklch as text, "Reset to default" per token, read-only tokens when `cms.config.ts` sets them, and a note on each override the theme ignores.
  - **API:** `GET /api/appearance/themes`, `POST /api/appearance/themes/activate` and `GET`/`PUT /api/appearance/tokens` go through the settings service.
  - **Settings:** a setting may name a capability that changes it besides `settings:manage`; `theme.active` and `theme.tokens.*` name `theme:manage`.
  - **Docs:** the guide for theme authors is in the base theme's README.
- c0ca80c: The base theme renders every level of the template hierarchy.
  - **Layout:** a skip link, header and footer menus, posts with their date and author, and pagination.
  - **Other collections:** an entry of a collection without a template of its own shows its fields.
  - **Styles:** accessible, built on the theme's tokens.
  - **Listings:** they carry a `label` for their heading.
- bdb2405: What follows a stored setting never reverts it (ADR 0025). An effect's `committed` step returns notices instead of throwing; `settings.update` returns `{ settings, notices }`, and `PUT /api/settings` and the config import answer with success and those notices. An imported theme that is not available is stored, and the site uses the base theme with a notice. `pnpm dev` builds the base theme first; in development, the boot log and the 503 say how to build it when it is missing, and in production the 503 gives no details.
- 9dfb4fa: Entries choose a named template (ADR 0027). The new `template` column is kept in revisions and rendered through the template hierarchy. A write accepts `null`, a template the active theme offers for the collection, or the stored value unchanged; anything else is refused with `template_not_offered` on `body.template`.

  `GET /api/collections/:collection/templates` lists what the active theme offers. `countEntryTemplates` counts the chosen templates in one grouped query.

  The entry form has a Template selector in its side column, with a notice when the active theme does not offer the stored template, and the template takes part in the conflict merge. "Merge and save" no longer reverts a slug the other person changed.
- a0b777c: Image variants of fixed widths (320–1920 px) made with sharp on upload and by `cms media process`, with the EXIF orientation applied; recorded in the new `cms_media.variants` column, returned by the media API, served only under their recorded keys, deleted with their media, and used by the render for `srcset` (the original only up to 2,560 px) and `src` (the largest variant up to 1,280 px).
- cb374dd: Islands on the public site: `defineIsland` declares a component with a Zod schema of its props, checked by the server while rendering and sent in the container's `data-cms-props` attribute; the core serves Preact and the islands loader, writes the import map hashed in the CSP and preloads the modules, only on pages with islands. Theme assets with `uses` are linked only where their blocks or islands appear. The base theme's header menu on small screens is a native `<details>` enhanced by its island. Props that fail or weigh more than 32 KB are shown in Settings → System.
- f7eee77: The menus service and its API.
  - **`/api/menus`:** saves a menu whole, with its version. New items get ids, and each item says what it points to now and why it is hidden.
  - **`/api/menu-locations`:** assigns menus to the active theme's locations.
  - **Rendering:** `MenusService.forLocation` returns only what shows, with the tags of the page cache.
  - **Dry runs:** deleting an entry for good asks to confirm when it is in a menu, a term's usage lists its menus, and deleting a menu that fills locations asks to confirm.
  - **Appearance:** the activation summary lists the new theme's locations without a menu.
  - **Entry lists:** they accept `ids`.
- 35ddee3: Add URL, email and location fields to collection contracts, storage, generated forms and the collection builder. Render public links and locations using a configurable external map URL, without loading map scripts or tiles. Include field definitions in configuration round trips and keep the admin initial bundle within its existing budget.

  The media list's `mime` filter takes several exact types or families separated by commas, and the media picker filters by its field's `accept` on the server.
- b747812: A page cache for the public site: pages for visitors without a session are kept in memory, bounded by `cache.maxBytes` in `cms.config.ts` (64 MiB by default, `0` turns it off), and dropped by tag when the content they show changes, after the change is committed. Anonymous pages carry a strong ETag and answer 304. The core emits change events after each commit. Settings → System shows the cache and can empty it (`POST /api/system/cache/clear`).
- 35ddee3: Add opt-in, indexed public listing filters for first-level number, date, boolean, select, term and location fields. Share normalization across API lists, template queries, native HTML forms and page-cache keys. Include dry-run index changes, collection-builder controls, translated base-theme forms and isolated SQLite/Postgres integration coverage.
- 2982979: The public pipeline: every `GET` or `HEAD` outside `/admin`, `/api`, `/assets` and `/media` is a page of the site, with 405 for other methods, 301 for a trailing slash, `?page=1` and old slugs, 404 for unknown paths and invalid pages, and the core's 500 when a template throws. Every answer carries the public Content-Security-Policy and the security headers; redirects are built on `CMS_BASE_URL`. `renderDocument`, `renderCorePage` and `createRenderErrorLog` in `@coreleaf/render`; `createPublicSite` and `webStreamOf` in `@coreleaf/core`; `lastHolderOfPath` and `publishedEntryPage` in `@coreleaf/db`.
- 3c1cffb: Reading and route adjustments. A posts page set while the front page shows the posts is kept and ignored. Site notices (a term without a page because its path is taken, a taxonomy whose slug is a reserved prefix, a Reading combination of `cms.config.ts` that is not applied) are listed by the config status and logged once. Taxonomies whose slug is a reserved prefix no longer fail to load: their terms have no pages. Deleting the front page or the posts page for good needs `?confirm=true` and clears the setting. A term whose path is taken is refused on `slug`, naming what holds the path.
- ec7b131: The route's entry carries its terms, and the base theme links them.
  - **Terms:** term fields and the terms assigned through the collection's taxonomies come with their pages, read in one query.
  - **Base theme:** posts show their categories and tags. The posts' index takes the posts page's title. Numbers keep their decimals.
- f3d0330: Public pages carry a description, a canonical URL from the base URL, Open Graph with the featured image and the feed's link. The site serves `robots.txt`, `sitemap.xml` (an index above 50,000 URLs) and the posts' RSS feed at `feed.xml`. New setting `site.tagline`. Every API request body but an upload's is limited by `CMS_MAX_JSON_BYTES` (2 MiB by default): over it, 413 `payload_too_large`.

  The entry form's "Preview" button shows a saved entry's page with its unsaved values in a named tab: `POST /api/preview/collections/:collection/entries/:id`, a form body holding JSON (`form()` in the SDK), never cached.

  Settings → Reading: the front page (latest posts or a static page), the posts page, entries per page and "Discourage search engines".
- 129e2b0: Settings → System shows the state of the site: `GET /api/system/status` (`settings:manage`) returns the site notices, the themes (requested, active, restart required, the available ones and what stops them), the node and mark types rendered without a component and the last 50 template errors, kept in memory since `since`. The dashboard says how many notices there are and names a theme that fell back or a site without any. `SiteNoticeSchema` and `SystemStatusResponseSchema` in `@coreleaf/sdk`.
- fa6b189: The public site renders templates and a layout with queries.
  - **Pages:** each page gets its media in one query, and `richText(source, path)` and `media(id)` bound to it. `?page` has one owner per route.
  - **Themes:** a theme past a query limit is not activated. Query functions that throw, or that name what the site lacks, give notices.
  - **Settings → System:** it shows what pages worked around, such as missing media or fields that are not rich text.
- a20decf: Pages carry the tags of what they list, and page tags are reported by cache key.
  - **Listings:** a term's page carries every collection its taxonomy classifies, and a static front page carries its page. A new entry changes the listings it will appear on.
  - **Theme notices:** the notices of the theme's queries are memoized until a definition changes (`SchemaRegistry.revision()`).
- 51ebd71: The active theme's files and tokens are served (ADR 0029, ADR 0030). The files listed in `theme.json` are read into memory when the theme is activated and served at `/assets/theme/<name>/<hash>/<path>`, with an immutable cache, `nosniff`, and a policy that runs nothing for SVG. The tokens become `/assets/site/tokens.<hash>.css`, linked before the theme's global styles. Each usable theme has a setting `theme.tokens.<package name>` with the site's overrides, exported with the config; an import for a theme the site does not have stores them with a notice. `ThemeTokenOverridesSchema`, `themeTokensSettingKey` and `themeOfTokensSettingKey` in `@coreleaf/schema`; `readThemeAssets`, `themeTokensSettings`, `themeTokenOverridesSchema` and `effectiveTokens` in `@coreleaf/core`.
- 172e521: Themes are discovered and activated (ADR 0026). `cms.config.ts` takes `themes` (package names or paths) and the setting `theme.active` chooses one, the base theme by default. Themes are listed from their `package.json` and `theme.json` without running them, and refused with a message naming the field; only the active one is imported, within 10 seconds, and its named templates and menu locations must equal its manifest's. A theme that cannot be used makes the site use the base theme, and when not even the base theme loads the public site answers a 503 of the core; both leave a notice in the config status. Changing `theme.active` is logged with who changed it, from which theme and to which. Setting effects gain a `committed` step. `discoverThemes`, `loadTheme`, `createThemes` and `CMS_VERSION` in `@coreleaf/core`; `BASE_THEME`, `PackageNameSchema` in the main entry and `versionSatisfies` in the manifests entry of `@coreleaf/schema`.
- f2ee650: Themes can show any field of a page.
  - **`fields(source)`:** gives the fields of an entry's collection or a singleton in their public shape (name, label, type, options, subfields), with the title field.
  - **Relations of the route's entry:** its relation fields come expanded beside `values`, published targets only.
  - **`plugin-kit`:** it re-exports `imageSources`.
- 709a3b5: A theme's token overrides are resolved one token at a time (ADR 0030): one the theme no longer accepts is ignored and its default used, while the others still apply, and every override stays stored. Setting definitions take an optional `read` schema, more lenient than the one values are written with; `resolveTokens` replaces `effectiveTokens` and reports what it ignores. A theme whose files weigh more than the limit is refused with their real size.

### Patch Changes

- b29c935: The admin's Content-Security-Policy allows images from the public URL of an S3 bucket or CDN set in `media.storage.publicBaseUrl`; before, it was never passed at boot and those images were blocked.
- 129e619: `pnpm dev` compiles the base theme in watch mode and restarts the server when it changes. The base theme passes an accessibility check with the WCAG 2.2 AA rules on every level of the hierarchy.
- 44438c5: The labels of `theme.json` can be translated for the admin. The base theme offers "Full width" for pages.
  - **Labels:** named templates, menu locations, fonts and tokens (`tokenLabels`, new) share one label schema with optional `translations` by locale. The admin shows each label in its own language, with `themeLabel` of `@coreleaf/admin-ui`.
  - **Base theme:** "Full width" (es "Ancho completo") renders a page at the site's wide width. Every label of the theme is in English and Spanish.
- Updated dependencies [fe108bf]
- Updated dependencies [129e619]
- Updated dependencies [c0ca80c]
- Updated dependencies [bdb2405]
- Updated dependencies [9dfb4fa]
- Updated dependencies [a0b777c]
- Updated dependencies [cb374dd]
- Updated dependencies [35ddee3]
- Updated dependencies [1a096aa]
- Updated dependencies [0de28d3]
- Updated dependencies [f7eee77]
- Updated dependencies [35ddee3]
- Updated dependencies [b747812]
- Updated dependencies [35ddee3]
- Updated dependencies [2982979]
- Updated dependencies [3c1cffb]
- Updated dependencies [13c70fe]
- Updated dependencies [d47a5a2]
- Updated dependencies [ec7b131]
- Updated dependencies [358ea3a]
- Updated dependencies [f3d0330]
- Updated dependencies [129e2b0]
- Updated dependencies [0cf5827]
- Updated dependencies [fa6b189]
- Updated dependencies [a20decf]
- Updated dependencies [e0c9cd2]
- Updated dependencies [51ebd71]
- Updated dependencies [25e0760]
- Updated dependencies [172e521]
- Updated dependencies [f2ee650]
- Updated dependencies [44438c5]
- Updated dependencies [709a3b5]
  - @coreleaf/sdk@0.2.0
  - @coreleaf/core@0.3.0
  - @coreleaf/admin@0.2.0
  - @coreleaf/theme-base@0.1.0
  - @coreleaf/plugin-kit@0.3.0
  - @coreleaf/schema@0.4.0
  - @coreleaf/db@0.3.0
  - @coreleaf/render@0.1.0

## 0.2.0

### Minor Changes

- dad1bd7: The server serves the admin under `/admin` with a strict Content-Security-Policy (ADR 0018). `EMBED_PROVIDERS` and `embedFrameOrigins()` list the allowed embed providers and the origins their players are framed from (ADR 0022).
- 7953671: `GET /api/me` returns the user's `capabilities`, so the admin shows only what they allow.
- 90850da: `@coreleaf/sdk` holds the HTTP API's contract (ADR 0021): every route as data with `defineRoute()` (grouped in `api`, listed in `API_ROUTES`), its request and response schemas, `ErrorBodySchema`, the error codes with their status (`ERROR_STATUS`), and the pagination and confirmation schemas. The server implements each contract with `routes.implement()`; `HealthResponseSchema` is no longer exported by `@coreleaf/server`: import it from `@coreleaf/sdk`.
- eedc1b8: A config import is planned, then applied (breaking): `?dryRun=true` answers the plan with its `planHash`, and applying requires `?expectedPlanHash=`; when the plan changed meanwhile, nothing changes and the answer is 409 `plan_changed` with the new plan. `cms config import` applies exactly the plan it showed. The registry's import takes a `decide` step between planning and applying.
- d89653d: At boot, once, the media used in already stored rich text is registered, so it cannot be deleted either.
- f456d53: `CMS_DATA_DIR` (default `./data`) gives the defaults of the database and the uploads; `CMS_ENCRYPTION_KEY` or the key file `<CMS_DATA_DIR>/encryption.key` is the key of the secrets entered in the admin (ADR 0025), and `cli key generate` creates the file. `@coreleaf/core` encrypts secrets with AES-256-GCM (`encryptSecret`, `decryptSecret`, `parseEncryptionKey`); `@coreleaf/db` adds `listSettings`.
- 3c760c0: Removing a collection or taxonomy that other definitions refer to answers `conflict` with `details` described by `DefinitionInUseDetailsSchema`: each definition that refers to it and the field that does (`null` for `supports.taxonomies`), instead of a validation error about the definitions that would break.
- 1b03167: Definition changes are planned, then applied. `?dryRun=true` on creating, changing or removing a collection, singleton or taxonomy answers the plan and its `planHash` without changing anything; applying requires `?expectedPlanHash=` and answers 409 `plan_changed`, with the new plan, when the plan computed under the schema lock is no longer that one. **Breaking:** applying without a planned hash is refused. A collection's dry run reports fields made required with the published entries that have no value, and taxonomies no longer supported with their hidden assignments (`countPublishedWithout`, `countTermAssignments` in `@coreleaf/db`). The SDK describes the dry run with `MigrationDryRunSchema` and `TaxonomyDryRunSchema`, and the error code `plan_changed`.
- 2f33227: Entries can be searched with `q`: text in the slug or the collection's `slugSource` field, A–Z in either case, wildcards as text, the same on SQLite and Postgres. `GET /api/authors` lists the public profiles of the users (id and name) for whoever may see others' entries (`content:read_private`).
- 99a5a20: Entries of hierarchical collections move with `POST /api/collections/:collection/entries/:id/move` (`MoveEntryInputSchema`: `parentId`, `before` or `after` a sibling, `expectedVersion`), which renumbers the siblings in one transaction and asks to confirm changed published addresses. Breaking: `PATCH` and `UpdateEntryInputSchema` no longer take `parent` or `position`. A conflict with a stale `expectedVersion` carries `details: { reason: "stale_version", currentVersion }`; `ConflictError` takes `details`.
- e0c6509: Stable issue codes (ADR 0017): every validation issue carries a `code` and the `params` a translated message needs; `issuesFromZod` in `@coreleaf/schema` gives them. A slug in use is a `409 conflict` with the issue on `body.slug`. `withoutNulls`, `withDefaults` and `emptyValues` move from `@coreleaf/core` to `@coreleaf/schema`. Breaking in `@coreleaf/sdk`: `fieldErrors()` returns issues (`{ code, message, params }`) instead of messages, and also takes a form's own issues.
- 3399203: Deleting media in use answers `conflict` with `details` described by `MediaInUseDetailsSchema`: each referencing entry with its title and status as the user can see it (`null` when the user cannot), and the singletons.
- 0b870cc: `cms media process` processes the images stored without `sharp`. A re-encoded image gets a new key (`-p` before the extension): the new file is written, the row updated, then the old file removed. Files that cannot be removed, here or when media are deleted, are recorded in `cms_media_orphans` and removed on the next run.
- 89c91e0: Images are processed with `sharp` when it is installed (an optional dependency): dimensions are filled, damaged images and images above 100 megapixels (all frames together) are refused, and EXIF, XMP and IPTC metadata (GPS included) are removed by re-encoding once, oriented and keeping the ICC profile; clean images are stored byte for byte. Without `sharp`, uploads still work, with a warning at boot. The config status (API and `cms config status`) reports the media storage, whether processing is available, and media held by another storage.
- 2cbcff0: S3-compatible media storage: `media.storage` in `cms.config.ts` (`driver: "s3"` with a stable `id`, endpoint, region, bucket, path-style addressing, prefix and public base URL; credentials as `{ "$env" }` references), served by `createS3Storage` over `aws4fetch`. A public base URL on the site's own origin stops the boot. Media URLs point to the public base URL when the storage has one.
- e425a0d: Each media item records the storage that holds its file (`storage`: `local` or `s3:<id>`); media of another storage answer 404. The media library filters by name with `q`, ignoring case and accents.
- e425a0d: `StorageDriver.put` receives the size, SHA-256, type and disposition of the file, and every driver passes one shared suite. Uploads are checked into a private temporary folder (`<dataDir>/tmp`) before they are stored; stale temporary files are removed at boot.
- f8090cc: A password an admin sets for another user must be changed at the next sign-in (`must_change_password`, migration `must_change_password`): until then the API answers 403 `password_change_required` to everything but `GET /api/me` and `POST /api/me/password`. Users and `/api/me` carry `mustChangePassword`. Every user changes their own name with `PATCH /api/me` (`UpdateOwnAccountInputSchema`) and their own password with `POST /api/me/password` and the current one (`ChangeOwnPasswordInputSchema`); the other sessions end.
- 3fd1350: The server validates rich text with the base nodes and marks (`createBaseContentRegistry`): links limited to safe addresses, embeds limited to YouTube and Vimeo and stored normalized, images required to have an alternative text to be published. Media used inside rich text cannot be deleted. New table `cms_content_media`.
- 0f8f21b: Entry search (`q`) ignores case and accents: "jose" finds "José", the same on SQLite and Postgres. `foldForSearch` in `@coreleaf/schema` folds the text; entries keep a folded search label, filled for existing entries at boot in resumable batches.
- 4341b34: `GET`/`PUT /api/settings` (ADR 0025). The posts permalink and the media limits are settings (`posts.permalink`, `media.maxBytes`, `media.allowedMimeTypes`, `media.pdfDisposition`), set in the admin or locked with `settings` in `cms.config.ts`; `posts: { routing }` and `media: { limits }` are removed and fail with a message naming the setting. Changing the permalink moves the URLs of posts at once, with confirmation when published posts move. New error code `secret_unavailable` (503).
- a1f7dc0: Settings service with encrypted secrets (ADR 0025): `createSettingsService` lists and changes settings with `settings:manage`, stores secrets entered by value encrypted, and reports secrets it cannot decrypt as errors. `cms.config.ts` takes a `settings` block, checked at boot and typed in `defineConfig` from `SiteSettingsSchema`. The config status reports each secret's `source`, `locked` and `error`; `deleteSetting` joins `@coreleaf/db`.
- 2190802: Entry responses carry their `route` (`{ path, live }` or `null`), and `GET /api/site` gives the site's name, URL and language. Changing the site's language moves its content to the new locale after a confirmation. `CMS_MAX_UPLOAD_BYTES` (64 MB by default) is the hard upload limit: the upload route's body limit and the ceiling of `media.maxBytes`.
- 684471c: `createClient()` in `@coreleaf/sdk`: a typed client on `fetch` that calls the contracts of `api` and checks each response against its contract, with `ApiError` and `fieldErrors()` to map issues to form fields. Every issue of the API now starts with its location (`body`, `query`, `params` or `header`): routes declare where the input of their service comes from and the server locates the services' issues (ADR 0017 amended). Invalid config files answer `config_invalid` (422) with `details.files` (`ConfigInvalidError` in `@coreleaf/core`); `cms config import` prints them grouped by file. `AppContext.validateResponses` is renamed `strict`.
- 78ff663: Deleting a user answers `status`, `owned` and `reassigned` (breaking: the answer was `reassigned` only), and `?dryRun=true` answers what the user owns without deleting anything. The content goes only to an author, an editor or an admin (`CONTENT_OWNER_ROLES`). Nobody deletes their own account (`conflict`) or removes their own admin role (a validation error on `role`).
- 89c3df3: Web installer (ADR 0024): while the site has no users, the server log prints a one-hour, single-use setup link, and `POST /api/install` creates the first admin, stores the site's name and language, creates the encryption key file and signs the admin in. `CMS_ADMIN_EMAIL` and `CMS_ADMIN_PASSWORD` still create the first admin without it. The settings service takes the encryption key as a function, so it can appear while the server runs.

### Patch Changes

- 95dbc82: Settings has a "Config files" section, for `config:manage`: whether the database drifted from the config files, an export, and an import whose plan is reviewed, confirmed when it removes or rewrites data, and applied by its hash. Structure links to it while the files differ, and the dashboard lists required secrets the server cannot read. Settings shows only the sections the user's capabilities open. The SDK exports the config response types, and an import's errors carry the plan with the same fields as its answer.
- Updated dependencies [fa968e6]
- Updated dependencies [dad1bd7]
- Updated dependencies [4b094da]
- Updated dependencies [90850da]
- Updated dependencies [95dbc82]
- Updated dependencies [eedc1b8]
- Updated dependencies [d89653d]
- Updated dependencies [f456d53]
- Updated dependencies [3c760c0]
- Updated dependencies [1b03167]
- Updated dependencies [4a8ee07]
- Updated dependencies [36a1d42]
- Updated dependencies [c3013c6]
- Updated dependencies [5345f88]
- Updated dependencies [9cb2662]
- Updated dependencies [2f33227]
- Updated dependencies [e41cd14]
- Updated dependencies [6655ef3]
- Updated dependencies [99a5a20]
- Updated dependencies [c755106]
- Updated dependencies [c8991dd]
- Updated dependencies [5418be6]
- Updated dependencies [0e8bd4a]
- Updated dependencies [e0c6509]
- Updated dependencies [69e5414]
- Updated dependencies [3399203]
- Updated dependencies [dfa0901]
- Updated dependencies [0b870cc]
- Updated dependencies [89c91e0]
- Updated dependencies [2cbcff0]
- Updated dependencies [e425a0d]
- Updated dependencies [e425a0d]
- Updated dependencies [4997453]
- Updated dependencies [f8090cc]
- Updated dependencies [42417c3]
- Updated dependencies [88b9718]
- Updated dependencies [5b4542d]
- Updated dependencies [3fd1350]
- Updated dependencies [0f8f21b]
- Updated dependencies [f2b2c58]
- Updated dependencies [4341b34]
- Updated dependencies [293dcdc]
- Updated dependencies [a1f7dc0]
- Updated dependencies [2190802]
- Updated dependencies [87ef3d0]
- Updated dependencies [910d089]
- Updated dependencies [b028c47]
- Updated dependencies [684471c]
- Updated dependencies [78ff663]
- Updated dependencies [162333c]
- Updated dependencies [89c3df3]
  - @coreleaf/admin@0.1.0
  - @coreleaf/sdk@0.1.0
  - @coreleaf/schema@0.3.0
  - @coreleaf/core@0.2.0
  - @coreleaf/db@0.2.0
  - @coreleaf/plugin-kit@0.2.0

## 0.1.0

### Minor Changes

- 9b62565: Config files (ADR 0010): `CMS_CONFIG_DIR`, `GET /api/config/status`, `POST /api/config/export`, `POST /api/config/import`, boot checks for definitions in code and in the folder and for missing secret variables, and `cli config status|export|import`.
- dfc37ab: HTTP API (ADR 0017): route registry with Zod schemas, one error shape, origin check for cookie sessions, routes for entries, definitions, terms, singletons, media, users and hook events, and media files served under `/media/`. `media` is a reserved path prefix.
- d2de5fa: `cms.config.ts` sets the media limits with `media: { limits: { maxBytes, allowedMimeTypes, pdfDisposition } }` (`MediaLimitsSchema`, `MEDIA_MIME_TYPES`). The liveness check moves from `/health` to `/api/health`.
- 5235815: Minimal media (ADR 0015): storage driver interface and local driver, media service with streamed size limit, checksum and type check, and media in use protected by the service and `ON DELETE RESTRICT`.
- 66b30f1: Authentication (ADR 0014): Better Auth at `/api/auth/*` with closed sign-up, rate-limited sign-in and secure cookies; the session becomes the core actor; first admin from the environment; users service and `reset-password` CLI.
- 315b866: Routes and permalinks (ADR 0016): `cms_routes` kept by the entries service, built-in pages, posts, categories and tags, `cms.config.ts` loaded at boot, and `renamedFrom` for fields defined in code.

### Patch Changes

- Updated dependencies [a48c8a9]
- Updated dependencies [79edc8b]
- Updated dependencies [72a358f]
- Updated dependencies [521dac6]
- Updated dependencies [e2474ff]
- Updated dependencies [05a4a09]
- Updated dependencies [04da26c]
- Updated dependencies [1f207f8]
- Updated dependencies [c87e001]
- Updated dependencies [c7b69af]
- Updated dependencies [60316e6]
- Updated dependencies [9fd0473]
- Updated dependencies [b348839]
- Updated dependencies [23b8dde]
- Updated dependencies [0fd111e]
- Updated dependencies [dfc37ab]
- Updated dependencies [d2de5fa]
- Updated dependencies [5235815]
- Updated dependencies [c8bf824]
- Updated dependencies [214fe00]
- Updated dependencies [66b30f1]
- Updated dependencies [40ecf41]
- Updated dependencies [315b866]
- Updated dependencies [7a38fc7]
- Updated dependencies [d1cadd4]
  - @coreleaf/db@0.1.0
  - @coreleaf/schema@0.2.0
  - @coreleaf/core@0.1.0
  - @coreleaf/plugin-kit@0.1.0
