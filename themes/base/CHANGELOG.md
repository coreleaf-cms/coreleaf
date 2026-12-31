# @coreleaf/theme-base

## 0.6.1

No changes in this release.

## 0.6.0

### Minor Changes

- 3cad8da: The theme engine of ADR 0058: LiquidJS 10.31.0 in `@coreleaf/render`, with a fixed configuration (every value escaped but the core's `SafeHtml`, own properties only, unknown filters refused, files from memory, parse, render and memory limits), `include` and the `raw` filter refused, and the core's filters `date`, `t` and `asset_url`. A new site setting, `site.timeZone` (an IANA name, `UTC` by default), in which `date` shows dates; it is in Settings › General.

  The data a Liquid template sees (ADR 0058): `@coreleaf/schema` gains its schemas (`ThemeDataSchema` and the rest, every key in snake_case, `SafeHtmlSchema`, `THEME_FIELD_VALUES`, `THEME_NODE_ATTRS`, `themeNodeSchema`) and `fromSnakeCase`, the inverse of `toSnakeCase`; `@coreleaf/render` gains `themeData()`, which builds it, and the filters `image_url` and `image_tag`.

  Loading a Liquid theme (ADR 0058): `theme.json`'s `entry` is optional, with `defaultLocale` and `islands`; `@coreleaf/core` reads and compiles a theme's templates, parts, locales and data blocks (`readLiquidThemeFiles`, `compileLiquidTheme`), and `cms check` reports their errors and warnings. A Liquid theme is not activated yet.

  Rendering a Liquid theme (ADR 0058): a theme without `entry` is compiled when activated and the public pipeline renders it: its template from the hierarchy, its data blocks' results in the data model, `layout.liquid` around it with `content`, its menus, its `parts/blocks/<type>.liquid` for core nodes, and its optional `templates/500.liquid`. `@coreleaf/render` gains `richTextHtml`, `themeNodeAttrs`, `themeQueryResult` and `themeFieldValues`; `renderPage` takes a `SafeHtml` body.

  **A Liquid theme's islands.** `{% island "name", prop: value %}…{% endisland %}` renders HTML that works without JavaScript; the island's script, declared in `theme.json` `islands`, is an ES module whose default export the loader calls with the element and the props, checked on the server. A page whose islands are all its theme's loads no Preact.

  The base theme in Liquid (ADR 0058): `@coreleaf/theme-base` is a theme of Liquid files, with nothing to build, and the same HTML as before; its header menu's island is a plain browser module that takes no props. The data model gains `page.field_list`, `summary_source`, `listing.pagination`, `listing.filters` and `listing.reset_url`, and the engine a `number` filter; `date` shows a date field's day as it is; `templates/404.liquid` is accepted. `scripts/measure-render.ts` measures the base theme's pages without the page cache.
- ff98f01: A theme declares settings in `theme.json` (`settings`, `settingLabels`, `settingDescriptions`), edited in Appearance › Theme settings (`GET`/`PUT /api/appearance/settings`) and read as `settings.<name>`. The site's logo (`site.logo`) and social links (`site.social`) are core settings, in Settings › General and Settings › Social links, which every theme reads. A setting that holds an image counts as a use of the file: the media conflict's details gain `references.settings`. The base theme shows the logo and the social links, and declares `footer_text`.

## 0.2.0

### Minor Changes

- 941878c: An entry's summary and image are decided in one place (ADR 0046): a collection may name them with `fieldRoles`, else the fields `excerpt` and `featuredImage` play them. Templates get them as `entry.preview` and on each listed entry, the feed gives the whole summary, and a plugin's `render:head` receives the page's site, roles, preview and SEO group, resolved by the core (ADR 0048). `plainText` and `shorten` move to `@coreleaf/schema`.

### Patch Changes

- Updated dependencies [0ad7a9d]
- Updated dependencies
- Updated dependencies [d3fd9af]
- Updated dependencies [4bc7ab0]
- Updated dependencies [c4b074c]
- Updated dependencies [941878c]
- Updated dependencies
- Updated dependencies [6382a65]
- Updated dependencies [632c568]
- Updated dependencies [740e49a]
- Updated dependencies [79ae2a1]
- Updated dependencies [940a76e]
- Updated dependencies [93d0c66]
- Updated dependencies [2213e28]
- Updated dependencies [a1196fd]
- Updated dependencies [45c9cff]
- Updated dependencies [713dc5c]
- Updated dependencies [6c96182]
- Updated dependencies [808ef4d]
  - @coreleaf/plugin-kit@0.4.0

## 0.1.0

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
- 172e521: Themes are discovered and activated (ADR 0026). `cms.config.ts` takes `themes` (package names or paths) and the setting `theme.active` chooses one, the base theme by default. Themes are listed from their `package.json` and `theme.json` without running them, and refused with a message naming the field; only the active one is imported, within 10 seconds, and its named templates and menu locations must equal its manifest's. A theme that cannot be used makes the site use the base theme, and when not even the base theme loads the public site answers a 503 of the core; both leave a notice in the config status. Changing `theme.active` is logged with who changed it, from which theme and to which. Setting effects gain a `committed` step. `discoverThemes`, `loadTheme`, `createThemes` and `CMS_VERSION` in `@coreleaf/core`; `BASE_THEME`, `PackageNameSchema` in the main entry and `versionSatisfies` in the manifests entry of `@coreleaf/schema`.
- 44438c5: The labels of `theme.json` can be translated for the admin. The base theme offers "Full width" for pages.
  - **Labels:** named templates, menu locations, fonts and tokens (`tokenLabels`, new) share one label schema with optional `translations` by locale. The admin shows each label in its own language, with `themeLabel` of `@coreleaf/admin-ui`.
  - **Base theme:** "Full width" (es "Ancho completo") renders a page at the site's wide width. Every label of the theme is in English and Spanish.

### Patch Changes

- fe108bf: Appearance in the admin, with `theme:manage`.
  - **Theme:** lists the site's themes with what stops each one. Activating one first says which entries chose a named template it does not offer, then asks to confirm.
  - **Tokens:** a color picker that writes hex, oklch as text, "Reset to default" per token, read-only tokens when `cms.config.ts` sets them, and a note on each override the theme ignores.
  - **API:** `GET /api/appearance/themes`, `POST /api/appearance/themes/activate` and `GET`/`PUT /api/appearance/tokens` go through the settings service.
  - **Settings:** a setting may name a capability that changes it besides `settings:manage`; `theme.active` and `theme.tokens.*` name `theme:manage`.
  - **Docs:** the guide for theme authors is in the base theme's README.
- 129e619: `pnpm dev` compiles the base theme in watch mode and restarts the server when it changes. The base theme passes an accessibility check with the WCAG 2.2 AA rules on every level of the hierarchy.
- 1a096aa: Appearance → Menus.
  - **Menus:** an editor builds menus with entries, terms, archives and custom links, nests them one level and moves them with buttons. Hidden items say why, and the menu is assigned to the theme's locations.
  - **Navigation:** Appearance opens with `menus:manage` too.
  - **Dialogs:** deleting an entry names the menus it is in, and activating a theme names the locations it leaves empty.
  - **Base theme:** it declares `header` and `footer`.
- f3d0330: Public pages carry a description, a canonical URL from the base URL, Open Graph with the featured image and the feed's link. The site serves `robots.txt`, `sitemap.xml` (an index above 50,000 URLs) and the posts' RSS feed at `feed.xml`. New setting `site.tagline`. Every API request body but an upload's is limited by `CMS_MAX_JSON_BYTES` (2 MiB by default): over it, 413 `payload_too_large`.

  The entry form's "Preview" button shows a saved entry's page with its unsaved values in a named tab: `POST /api/preview/collections/:collection/entries/:id`, a form body holding JSON (`form()` in the SDK), never cached.

  Settings → Reading: the front page (latest posts or a static page), the posts page, entries per page and "Discourage search engines".
- Updated dependencies [c0ca80c]
- Updated dependencies [cb374dd]
- Updated dependencies [35ddee3]
- Updated dependencies [35ddee3]
- Updated dependencies [ec7b131]
- Updated dependencies [f3d0330]
- Updated dependencies [0cf5827]
- Updated dependencies [fa6b189]
- Updated dependencies [25e0760]
- Updated dependencies [f2ee650]
  - @coreleaf/plugin-kit@0.3.0
