# @coreleaf/plugin-kit

## 0.6.1

### Patch Changes

- Updated dependencies [0231c68]
- Updated dependencies [2baf026]
- Updated dependencies [5294623]
- Updated dependencies [f24e109]
  - @coreleaf/render@0.6.1
  - @coreleaf/schema@0.6.1
  - @coreleaf/sdk@0.6.1

## 0.6.0

### Minor Changes

- afd868f: A plugin's block loads its data wherever the page renders it: in a singleton the layout shows, or in an entry a template's query brings, and the page is still cached. At most 30 loads a page within 2 s; a block shown with its fallback is a notice in System. A block's render gets `appearance`, so the same form can show twice on a page with ids of its own.
- a859970: Themes are Liquid only (ADR 0058). **Breaking:** `@coreleaf/plugin-kit` no longer exports `defineTheme`, `defineTemplate`, `defineLayout` nor their types and probes (`defineIsland` stays, for plugins); `theme.json` refuses an `entry`; `@coreleaf/core` drops `THEME_IMPORT_TIMEOUT_MS` and `checkThemeTargets`, and `cms check` refuses any script of a theme that is not an island's asset.

  A theme in a folder, or uploaded, needs no `package.json`: `theme.json` then gives its `name` and `version`. In development the server watches the folders of the themes `cms.config.ts` lists and uses a change at the next request, emptying the page cache; a change that does not compile keeps the last version and says why in the log. A theme's update or rollback no longer recommends a restart. A page queries only the menus its template and layout read, and renders an entry's rich text once.
- 782be06: The core's mail (ADR 0059): `mail` in `cms.config.ts` sets one SMTP server, TLS required. A plugin with the new `mail:send` permission queues a message with `context.mail.send` (bare recipients, a one-line subject, plain text, an optional reply-to), delivered from the site's address by a job of the core with retries, limited per plugin and hour, and deleted once delivered or at most 7 days later. Job names that start with `cms:` are the core's.
- 97e58d7: A template's data block takes `filters` on an `entries` query: `any`, `range` and `boolean` on filterable fields, and `relates`, which matches a relation field holding the entry the page shows (`"to": "page"`) or one by slug or id. `q.entries` gains `related`. A filter the collection does not offer empties the query with the page notice `filter_unavailable`, instead of failing the page. The reference lists the data block's queries and filters.
- 321ddc9: An `entries` query takes `fields` (at most 10): each entry summary in a Liquid theme carries `fields.<name>`, valued as a page's, with named relations and term fields resolved in one query per target collection and one for every term. Rich text and internal fields are never given. Every summary gains `fields`, empty unless named.

### Patch Changes

- 7433696: Forms emails each submission to the addresses a form lists, with the visitor's address as the reply-to (ADR 0059); a submission never fails because of its email. A bundled plugin's new permissions are granted with the core's update, with a notice in System (ADR 0045). Settings › Email shows the mail server read-only and sends a test message to the admin who asks.
- Updated dependencies [a09f847]
- Updated dependencies [8fd816d]
- Updated dependencies [18bce69]
- Updated dependencies [2ea6bff]
- Updated dependencies [afd868f]
- Updated dependencies [a859970]
- Updated dependencies [c99774c]
- Updated dependencies [782be06]
- Updated dependencies [97e58d7]
- Updated dependencies [5ed7e08]
- Updated dependencies [7433696]
- Updated dependencies [ed43989]
- Updated dependencies [1228d53]
- Updated dependencies [3cad8da]
- Updated dependencies [38bc7f4]
- Updated dependencies [76f7323]
- Updated dependencies [058f8ed]
- Updated dependencies [014e46b]
- Updated dependencies [5df85b8]
- Updated dependencies [e8eb451]
- Updated dependencies [33a090f]
- Updated dependencies [b4f41e4]
- Updated dependencies [14c8f28]
- Updated dependencies [321ddc9]
- Updated dependencies [ff98f01]
- Updated dependencies [7f8b80e]
  - @coreleaf/render@0.6.0
  - @coreleaf/sdk@0.6.0
  - @coreleaf/schema@0.6.0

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
- 4bc7ab0: Breaking: the site's index and the front page are roles a collection declares (`index`, `frontPage`), with `templates: "page" | "single"` for its hierarchy (ADR 0046). The template targets `posts-page` and `shows: "posts"` are now `index-page` and `shows: "index"`; `cms check` and loading a theme refuse the old names. Without an index, `/feed.xml` is a 404.
- c4b074c: The entry's and media's response contracts live in `@coreleaf/schema` (the SDK re-exports them). A plugin's `content` and `media` return `EntryResponse` and `MediaResponse`, and take `EntryListInput` and `MediaListInput`; `createPlugins` takes the responders that build them.
- 941878c: An entry's summary and image are decided in one place (ADR 0046): a collection may name them with `fieldRoles`, else the fields `excerpt` and `featuredImage` play them. Templates get them as `entry.preview` and on each listed entry, the feed gives the whole summary, and a plugin's `render:head` receives the page's site, roles, preview and SEO group, resolved by the core (ADR 0048). `plainText` and `shorten` move to `@coreleaf/schema`.
- What a forms plugin needs from the core. Public forms whose fields come from data, within the core's limits (ADR 0040), and the core's page for a refused plain form; a dropped submission is answered as an accepted one and counted in System. `http:fetch` to the host of a setting (ADR 0034). A plugin's own capabilities, admin-only, while it runs (ADR 0009). Routes that answer a file, streamed, with a name the core builds (`download`), a route's own 404 and 409 (`routeError`) and `no-store` on every plugin route (ADR 0038). Orders, keyset pages, counts and ranges on plugin tables (ADR 0035); `links.entryPath`; `settings.setSecret` and `secretStatus` (ADR 0039). The honeypot is hidden by the core's stylesheet, not by an inline style the public policy refused.
- 6382a65: Plugins' API routes (ADR 0038): `definePlugin({ routes })` with `pluginRoute`, served under `/api/plugins/<plugin>/…` while the plugin runs, with the core's session, origin, body limit and access checks, the input checked by Zod and the answer by its schema. Needs `api:routes`.
- 632c568: The block contract (ADR 0036): `namespace`, `blocks` and `assets` in `plugin.json`, block attrs in the field vocabulary, `blockNodeDefinition`, and `blocks` in `definePlugin`. The content registry gains `unregisterNode`, `publishProblems` and `publishDocumentSchema`, keeps attrs' issue codes and finds nested media ids; entry and singleton schemas take `publishDocument`.
- 740e49a: Public forms for plugins (ADR 0040): `definePlugin({ forms })` with `pluginForm`, served at `/api/forms/<plugin>/<name>` from the site's origin (`Origin` or `Sec-Fetch-Site: same-origin`, no CSRF token), with a rate limit per address, a body limit, fields checked by Zod, the honeypot (`HoneypotField`) and the antispam hook of running plugins. Needs `forms:public`.
- 79ae2a1: Plugins add to the head of public pages (`render:head`, ADR 0038): `definePlugin({ head })` gives meta tags, links and JSON-LD as data, checked by `HeadElementSchema`, serialized and escaped by the core (`jsonLdText`), with a timeout, and tagged `plugin:<name>` in the page cache.
- 940a76e: Plugins' scheduled jobs (ADR 0041): `definePlugin({ jobs })` with one-off jobs queued by `context.jobs.enqueue` and recurring ones by interval, in the `cms_jobs` table, taken with a lease, at most four at once per process, with a timeout per attempt, retries with backoff and a dead state. System lists them, with "Retry" for a dead job. Needs `jobs`.
- 93d0c66: Add the plugin lifecycle (ADR 0033): install, approve, activate, deactivate and uninstall, with safe boot and `CMS_SAFE_MODE`. A plugin's context grants only what its approved permissions allow (ADR 0034); a plugin that fails to load is left deactivated with the `plugin_failed` notice of System.
- 2213e28: Add the plugin contract of phase 4. `plugin.json` (`PluginManifestSchema`) takes a translated label, permissions from the closed vocabulary of ADR 0034 as scoped objects (collections for content, hosts for `http:fetch`), and declared tables whose generated names fit in 63 characters. `cms.config.ts` gains `plugins: { packages, allowUploads }`, uploads allowed by default. Add the `plugins:manage` capability and `definePlugin`. The previous list of seven permissions is replaced.
- a1196fd: Network safety for plugins (ADR 0040): `context.http.fetch` reaches only the hosts `http:fetch` lists, over `http:` and `https:`, and only public addresses (IPv4 and IPv6 checked after resolution, the connection pinned to the checked address, every redirect checked again), with a deadline and a limit on the answer's size. Incoming webhooks (`definePlugin({ webhooks })`, `webhooks:incoming`) are served without a session, with a rate limit per source, a body limit, the raw body, an HMAC check in constant time and replay protection.
- 45c9cff: Plugins keep redirect rules (`redirects`, ADR 0038): `context.redirects` adds, changes, lists and removes exact or prefix rules, checked when saved (reserved paths, published pages, owners, cycles, 10 000 per plugin), stored in `cms_redirects` and applied from memory after the routes and the slug history while the plugin runs.
- 713dc5c: Plugin settings and secrets (ADR 0039): declared in `plugin.json` with the field vocabulary, stored as `plugin.<name>.<setting>` with the site's settings (locked by `cms.config.ts`, exported, secrets never shown), read by the plugin through `context.settings`, edited from Plugins → Settings, and deleted with the plugin's data.
- 6c96182: The description and Open Graph of public pages move, unchanged, to the bundled `seo` plugin, on by default and replaceable by another SEO plugin (ADR 0048). The core keeps the title, the canonical URL and the feed's link. The head data of `render:head` gains `label`. Breaking (0.x): `@coreleaf/render` no longer exports `shorten`, `plainText`, `DESCRIPTION_MAX_LENGTH`, `SeoImage` or `openGraphLocale`, and `SeoHead` holds only `canonical` and `feed`; a plugin may now write `description`.
- 808ef4d: Public pages may vary by visitor (ADR 0042): a plugin declares dimensions in `plugin.json` (`visitor`, with `cache:visitor`; at most 16 values each) and computes a user's value in `definePlugin({ visitor })`, kept a minute; templates read them with `visitor()`, block loads with `ctx.visitor()`, and the page cache keeps one variant per value it read, with `Vary: Cookie`.

### Patch Changes

- Updated dependencies [0ad7a9d]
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
  - @coreleaf/render@0.2.0
  - @coreleaf/schema@0.5.0
  - @coreleaf/sdk@0.3.0

## 0.3.0

### Minor Changes

- c0ca80c: The base theme renders every level of the template hierarchy.
  - **Layout:** a skip link, header and footer menus, posts with their date and author, and pagination.
  - **Other collections:** an entry of a collection without a template of its own shows its fields.
  - **Styles:** accessible, built on the theme's tokens.
  - **Listings:** they carry a `label` for their heading.
- cb374dd: Islands on the public site: `defineIsland` declares a component with a Zod schema of its props, checked by the server while rendering and sent in the container's `data-cms-props` attribute; the core serves Preact and the islands loader, writes the import map hashed in the CSP and preloads the modules, only on pages with islands. Theme assets with `uses` are linked only where their blocks or islands appear. The base theme's header menu on small screens is a native `<details>` enhanced by its island. Props that fail or weigh more than 32 KB are shown in Settings → System.
- 35ddee3: Add URL, email and location fields to collection contracts, storage, generated forms and the collection builder. Render public links and locations using a configurable external map URL, without loading map scripts or tiles. Include field definitions in configuration round trips and keep the admin initial bundle within its existing budget.

  The media list's `mime` filter takes several exact types or families separated by commas, and the media picker filters by its field's `accept` on the server.
- 35ddee3: Add opt-in, indexed public listing filters for first-level number, date, boolean, select, term and location fields. Share normalization across API lists, template queries, native HTML forms and page-cache keys. Include dry-run index changes, collection-builder controls, translated base-theme forms and isolated SQLite/Postgres integration coverage.
- ec7b131: The route's entry carries its terms, and the base theme links them.
  - **Terms:** term fields and the terms assigned through the collection's taxonomies come with their pages, read in one query.
  - **Base theme:** posts show their categories and tags. The posts' index takes the posts page's title. Numbers keep their decimals.
- f3d0330: Public pages carry a description, a canonical URL from the base URL, Open Graph with the featured image and the feed's link. The site serves `robots.txt`, `sitemap.xml` (an index above 50,000 URLs) and the posts' RSS feed at `feed.xml`. New setting `site.tagline`. Every API request body but an upload's is limited by `CMS_MAX_JSON_BYTES` (2 MiB by default): over it, 413 `payload_too_large`.

  The entry form's "Preview" button shows a saved entry's page with its unsaved values in a named tab: `POST /api/preview/collections/:collection/entries/:id`, a form body holding JSON (`form()` in the SDK), never cached.

  Settings → Reading: the front page (latest posts or a static page), the posts page, entries per page and "Discourage search engines".
- 0cf5827: The contract of template data.
  - **Queries:** `q` builds `entries`, `entry`, `singleton`, `menu` and `terms`.
  - **Templates and layout:** `defineTemplate` and `defineLayout` type their props from their queries.
  - **Limits:** `queryLimitIssues` checks them.
  - **Menus:** `PublicMenuSchema` is a menu as templates receive it.
- fa6b189: The public site renders templates and a layout with queries.
  - **Pages:** each page gets its media in one query, and `richText(source, path)` and `media(id)` bound to it. `?page` has one owner per route.
  - **Themes:** a theme past a query limit is not activated. Query functions that throw, or that name what the site lacks, give notices.
  - **Settings → System:** it shows what pages worked around, such as missing media or fields that are not rich text.
- 25e0760: Theme contracts. `ThemeManifestSchema` (`@coreleaf/schema/manifests`) is the `theme.json` of ADR 0026: optional `name` and `version`, `engines.cms`, `entry`, tokens, fonts, menu locations, named templates and assets, with paths only inside the package and assets limited to `css`, `js`, `mjs`, `woff2`, `woff`, `png`, `jpg`, `webp`, `avif` and `svg`. Breaking: it no longer extends the plugin manifest, and the token grammar of ADR 0030 replaces the old one (hex or `oklch()` colors, lengths with `px`, `rem`, `em` or `%`, typography by font id); the token schemas move to the main entry of `@coreleaf/schema`. `tokensStylesheet` in `@coreleaf/render` writes the tokens as custom properties and the `@font-face` rules. New capabilities `theme:manage` (admin) and `menus:manage` (admin and editor). `defineTheme` and `TemplateProps` in `@coreleaf/plugin-kit`.
- f2ee650: Themes can show any field of a page.
  - **`fields(source)`:** gives the fields of an entry's collection or a singleton in their public shape (name, label, type, options, subfields), with the title field.
  - **Relations of the route's entry:** its relation fields come expanded beside `values`, published targets only.
  - **`plugin-kit`:** it re-exports `imageSources`.

### Patch Changes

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
- Updated dependencies [51ebd71]
- Updated dependencies [25e0760]
- Updated dependencies [172e521]
- Updated dependencies [f2ee650]
- Updated dependencies [44438c5]
  - @coreleaf/sdk@0.2.0
  - @coreleaf/schema@0.4.0
  - @coreleaf/render@0.1.0

## 0.2.0

### Minor Changes

- a1f7dc0: Settings service with encrypted secrets (ADR 0025): `createSettingsService` lists and changes settings with `settings:manage`, stores secrets entered by value encrypted, and reports secrets it cannot decrypt as errors. `cms.config.ts` takes a `settings` block, checked at boot and typed in `defineConfig` from `SiteSettingsSchema`. The config status reports each secret's `source`, `locked` and `error`; `deleteSetting` joins `@coreleaf/db`.

### Patch Changes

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

- 214fe00: Routing contract for routes and permalinks (ADR 0016), `renamedFrom` on fields, `CmsConfigSchema`, and `defineCollection`, `defineSingleton`, `defineTaxonomy` and `defineConfig` with inferred entry value types.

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
