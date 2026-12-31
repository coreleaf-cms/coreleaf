# @coreleaf/render

## 0.6.1

### Patch Changes

- 0231c68: `image_tag` takes `fetchpriority` (`high`, `low`, `auto`); `high` loads the image eagerly unless `loading` says otherwise, and `cms check` warns of `high` with `loading: "lazy"`. The starters' main images use `high`.
- 2baf026: `page.listing_url`: the page that lists an entry's collection (the front page or the posts page for the site's index, the archive for another collection, `nil` without one). The `blank` and `blog` starters link every post from an article with it.
- Updated dependencies [2baf026]
- Updated dependencies [5294623]
  - @coreleaf/schema@0.6.1

## 0.6.0

### Minor Changes

- 3cad8da: The theme engine of ADR 0058: LiquidJS 10.31.0 in `@coreleaf/render`, with a fixed configuration (every value escaped but the core's `SafeHtml`, own properties only, unknown filters refused, files from memory, parse, render and memory limits), `include` and the `raw` filter refused, and the core's filters `date`, `t` and `asset_url`. A new site setting, `site.timeZone` (an IANA name, `UTC` by default), in which `date` shows dates; it is in Settings › General.

  The data a Liquid template sees (ADR 0058): `@coreleaf/schema` gains its schemas (`ThemeDataSchema` and the rest, every key in snake_case, `SafeHtmlSchema`, `THEME_FIELD_VALUES`, `THEME_NODE_ATTRS`, `themeNodeSchema`) and `fromSnakeCase`, the inverse of `toSnakeCase`; `@coreleaf/render` gains `themeData()`, which builds it, and the filters `image_url` and `image_tag`.

  Loading a Liquid theme (ADR 0058): `theme.json`'s `entry` is optional, with `defaultLocale` and `islands`; `@coreleaf/core` reads and compiles a theme's templates, parts, locales and data blocks (`readLiquidThemeFiles`, `compileLiquidTheme`), and `cms check` reports their errors and warnings. A Liquid theme is not activated yet.

  Rendering a Liquid theme (ADR 0058): a theme without `entry` is compiled when activated and the public pipeline renders it: its template from the hierarchy, its data blocks' results in the data model, `layout.liquid` around it with `content`, its menus, its `parts/blocks/<type>.liquid` for core nodes, and its optional `templates/500.liquid`. `@coreleaf/render` gains `richTextHtml`, `themeNodeAttrs`, `themeQueryResult` and `themeFieldValues`; `renderPage` takes a `SafeHtml` body.

  **A Liquid theme's islands.** `{% island "name", prop: value %}…{% endisland %}` renders HTML that works without JavaScript; the island's script, declared in `theme.json` `islands`, is an ES module whose default export the loader calls with the element and the props, checked on the server. A page whose islands are all its theme's loads no Preact.

  The base theme in Liquid (ADR 0058): `@coreleaf/theme-base` is a theme of Liquid files, with nothing to build, and the same HTML as before; its header menu's island is a plain browser module that takes no props. The data model gains `page.field_list`, `summary_source`, `listing.pagination`, `listing.filters` and `listing.reset_url`, and the engine a `number` filter; `date` shows a date field's day as it is; `templates/404.liquid` is accepted. `scripts/measure-render.ts` measures the base theme's pages without the page cache.
- b4f41e4: The site's icon: a `site.icon` setting in Settings › General, an image of the library. The core makes square PNGs of it at 32, 180 and 512 pixels on demand (`ImageProcessor.icon`), serves them at `/icon-32.png`, `/apple-touch-icon.png`, `/icon-512.png` and `/favicon.ico`, and links them in every page's head with the media id as their version. It counts as a use of the file and travels with the configuration. A settings screen's image choice is named by its field's label.
- 321ddc9: An `entries` query takes `fields` (at most 10): each entry summary in a Liquid theme carries `fields.<name>`, valued as a page's, with named relations and term fields resolved in one query per target collection and one for every term. Rich text and internal fields are never given. Every summary gains `fields`, empty unless named.
- ff98f01: A theme declares settings in `theme.json` (`settings`, `settingLabels`, `settingDescriptions`), edited in Appearance › Theme settings (`GET`/`PUT /api/appearance/settings`) and read as `settings.<name>`. The site's logo (`site.logo`) and social links (`site.social`) are core settings, in Settings › General and Settings › Social links, which every theme reads. A setting that holds an image counts as a use of the file: the media conflict's details gain `references.settings`. The base theme shows the logo and the social links, and declares `footer_text`.

### Patch Changes

- a09f847: `cms check` warns of a file a template names with `asset_url` that the theme's `assets` do not list by that path, which gives nothing on the page; the reference's example shows the path as listed, with its `./`.
- afd868f: A plugin's block loads its data wherever the page renders it: in a singleton the layout shows, or in an entry a template's query brings, and the page is still cached. At most 30 loads a page within 2 s; a block shown with its fallback is a notice in System. A block's render gets `appearance`, so the same form can show twice on a page with ids of its own.
- a859970: Themes are Liquid only (ADR 0058). **Breaking:** `@coreleaf/plugin-kit` no longer exports `defineTheme`, `defineTemplate`, `defineLayout` nor their types and probes (`defineIsland` stays, for plugins); `theme.json` refuses an `entry`; `@coreleaf/core` drops `THEME_IMPORT_TIMEOUT_MS` and `checkThemeTargets`, and `cms check` refuses any script of a theme that is not an island's asset.

  A theme in a folder, or uploaded, needs no `package.json`: `theme.json` then gives its `name` and `version`. In development the server watches the folders of the themes `cms.config.ts` lists and uses a change at the next request, emptying the page cache; a change that does not compile keeps the last version and says why in the log. A theme's update or rollback no longer recommends a restart. A page queries only the menus its template and layout read, and renders an entry's rich text once.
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

## 0.2.0

### Minor Changes

- 0ad7a9d: A plugin's block may load what it shows before the page renders (ADR 0036): `load(attrs, ctx)` runs beside the template's queries, a second at most, its result reaching `render` as `data`; it tags the page (`context.pages.invalidate` drops it) or makes it private, and a failure shows the block's neutral `fallback` and keeps the page out of the cache.
- Blocks hold a place as a `location` attr, checked as a `location` field is (ADR 0036), with the same input in the editor. A block's `load` gets the site's public data in `ctx.site` (name, tagline, URL, language and `mapLinkTemplate`), with no permission (ADR 0034). `defineIsland({ load: "visible" })` waits until the island nears the screen, and its script is not preloaded (ADR 0029).
- 4bc7ab0: Breaking: the site's index and the front page are roles a collection declares (`index`, `frontPage`), with `templates: "page" | "single"` for its hierarchy (ADR 0046). The template targets `posts-page` and `shows: "posts"` are now `index-page` and `shows: "index"`; `cms check` and loading a theme refuse the old names. Without an index, `/feed.xml` is a 404.
- 941878c: An entry's summary and image are decided in one place (ADR 0046): a collection may name them with `fieldRoles`, else the fields `excerpt` and `featuredImage` play them. Templates get them as `entry.preview` and on each listed entry, the feed gives the whole summary, and a plugin's `render:head` receives the page's site, roles, preview and SEO group, resolved by the core (ADR 0048). `plainText` and `shorten` move to `@coreleaf/schema`.
- What a forms plugin needs from the core. Public forms whose fields come from data, within the core's limits (ADR 0040), and the core's page for a refused plain form; a dropped submission is answered as an accepted one and counted in System. `http:fetch` to the host of a setting (ADR 0034). A plugin's own capabilities, admin-only, while it runs (ADR 0009). Routes that answer a file, streamed, with a name the core builds (`download`), a route's own 404 and 409 (`routeError`) and `no-store` on every plugin route (ADR 0038). Orders, keyset pages, counts and ranges on plugin tables (ADR 0035); `links.entryPath`; `settings.setSecret` and `secretStatus` (ADR 0039). The honeypot is hidden by the core's stylesheet, not by an inline style the public policy refused.
- 79ae2a1: Plugins add to the head of public pages (`render:head`, ADR 0038): `definePlugin({ head })` gives meta tags, links and JSON-LD as data, checked by `HeadElementSchema`, serialized and escaped by the core (`jsonLdText`), with a timeout, and tagged `plugin:<name>` in the page cache.
- 6c96182: The description and Open Graph of public pages move, unchanged, to the bundled `seo` plugin, on by default and replaceable by another SEO plugin (ADR 0048). The core keeps the title, the canonical URL and the feed's link. The head data of `render:head` gains `label`. Breaking (0.x): `@coreleaf/render` no longer exports `shorten`, `plainText`, `DESCRIPTION_MAX_LENGTH`, `SeoImage` or `openGraphLocale`, and `SeoHead` holds only `canonical` and `feed`; a plugin may now write `description`.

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

## 0.1.0

### Minor Changes

- a0b777c: Image variants of fixed widths (320–1920 px) made with sharp on upload and by `cms media process`, with the EXIF orientation applied; recorded in the new `cms_media.variants` column, returned by the media API, served only under their recorded keys, deleted with their media, and used by the render for `srcset` (the original only up to 2,560 px) and `src` (the largest variant up to 1,280 px).
- cb374dd: Islands on the public site: `defineIsland` declares a component with a Zod schema of its props, checked by the server while rendering and sent in the container's `data-cms-props` attribute; the core serves Preact and the islands loader, writes the import map hashed in the CSP and preloads the modules, only on pages with islands. Theme assets with `uses` are linked only where their blocks or islands appear. The base theme's header menu on small screens is a native `<details>` enhanced by its island. Props that fail or weigh more than 32 KB are shown in Settings → System.
- 35ddee3: Add opt-in, indexed public listing filters for first-level number, date, boolean, select, term and location fields. Share normalization across API lists, template queries, native HTML forms and page-cache keys. Include dry-run index changes, collection-builder controls, translated base-theme forms and isolated SQLite/Postgres integration coverage.
- 2982979: The public pipeline: every `GET` or `HEAD` outside `/admin`, `/api`, `/assets` and `/media` is a page of the site, with 405 for other methods, 301 for a trailing slash, `?page=1` and old slugs, 404 for unknown paths and invalid pages, and the core's 500 when a template throws. Every answer carries the public Content-Security-Policy and the security headers; redirects are built on `CMS_BASE_URL`. `renderDocument`, `renderCorePage` and `createRenderErrorLog` in `@coreleaf/render`; `createPublicSite` and `webStreamOf` in `@coreleaf/core`; `lastHolderOfPath` and `publishedEntryPage` in `@coreleaf/db`.
- d47a5a2: Rich text rendered on the server with Preact: a component for every node and mark of the base registry, links checked again, embeds from youtube-nocookie.com or Vimeo with `dnt=1`, and `PublicMediaSchema` for media as the public site receives it.
- f3d0330: Public pages carry a description, a canonical URL from the base URL, Open Graph with the featured image and the feed's link. The site serves `robots.txt`, `sitemap.xml` (an index above 50,000 URLs) and the posts' RSS feed at `feed.xml`. New setting `site.tagline`. Every API request body but an upload's is limited by `CMS_MAX_JSON_BYTES` (2 MiB by default): over it, 413 `payload_too_large`.

  The entry form's "Preview" button shows a saved entry's page with its unsaved values in a named tab: `POST /api/preview/collections/:collection/entries/:id`, a form body holding JSON (`form()` in the SDK), never cached.

  Settings → Reading: the front page (latest posts or a static page), the posts page, entries per page and "Discourage search engines".
- fa6b189: The public site renders templates and a layout with queries.
  - **Pages:** each page gets its media in one query, and `richText(source, path)` and `media(id)` bound to it. `?page` has one owner per route.
  - **Themes:** a theme past a query limit is not activated. Query functions that throw, or that name what the site lacks, give notices.
  - **Settings → System:** it shows what pages worked around, such as missing media or fields that are not rich text.
- 25e0760: Theme contracts. `ThemeManifestSchema` (`@coreleaf/schema/manifests`) is the `theme.json` of ADR 0026: optional `name` and `version`, `engines.cms`, `entry`, tokens, fonts, menu locations, named templates and assets, with paths only inside the package and assets limited to `css`, `js`, `mjs`, `woff2`, `woff`, `png`, `jpg`, `webp`, `avif` and `svg`. Breaking: it no longer extends the plugin manifest, and the token grammar of ADR 0030 replaces the old one (hex or `oklch()` colors, lengths with `px`, `rem`, `em` or `%`, typography by font id); the token schemas move to the main entry of `@coreleaf/schema`. `tokensStylesheet` in `@coreleaf/render` writes the tokens as custom properties and the `@font-face` rules. New capabilities `theme:manage` (admin) and `menus:manage` (admin and editor). `defineTheme` and `TemplateProps` in `@coreleaf/plugin-kit`.

### Patch Changes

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
