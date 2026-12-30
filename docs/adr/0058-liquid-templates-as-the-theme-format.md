# 0058. Liquid templates as the theme format

- Status: Accepted
- Date: 2026-12-21
- Supersedes, for themes: ADR 0005 (templates as JSX components)

## Context

A theme today is a JavaScript module: its templates are Preact components (ADR 0005), registered with `defineTheme` and compiled by the theme's author (ADR 0026). This gives types and composition, and it has two costs that weigh more than they did when ADR 0005 was written:

- **Writing a theme is programming.** The author writes TypeScript, imports the kit, reads `props.entry` and `assignedTerms`, and runs a build. Whoever comes from WordPress, from an MVC framework's views or from a designer's tools expects a template to be HTML with holes in it. However safe, fast and manageable a CMS is, a site nobody can design does not get built.
- **An uploaded theme runs code on the server.** A zip uploaded from the admin is a module the server imports, with all of Node's power (ADR 0044): the same risk as a plugin, which the permissions do not contain (ADR 0034) and which only a sandbox would.

An experiment rendered the same post page (a centered title, the date and the author, the featured image, the body, the category and tags at the end) three ways, against the same site: a TSX theme with file conventions, a Liquid theme through an adapter, and a site of a JavaScript framework that reads the content API. All three showed the same page. The Liquid template was the shortest and the one a non-programmer, or a person editing what an AI wrote, could read and change. The framework site had to work around three gaps of the public API and gave up the render pipeline (page cache, menus, SEO, CSP, islands, the admin's preview): it suits developers who want that framework, through the headless API, not the default way of designing a site.

## Decision

### The format

- **A theme is files, not code:** `theme.json`, Liquid templates, stylesheets, images and fonts, and the islands' browser scripts (ADR 0029). It has no server code: no `entry`, no `defineTheme`, no build. A zip of the folder is the theme.
- **The file is the template:** `templates/<name>.liquid` is the template of that name in the hierarchy (ADR 0027), which does not change (`single-posts.liquid`, `single.liquid`, `home.liquid`, `index.liquid`, `404.liquid`…); `templates/<collection>/<name>.liquid` is a named template of that collection; `layout.liquid` wraps every page and receives it as `content`; `parts/` holds what `{% render %}` renders. `index.liquid` is required.
- **`theme.json` keeps what is global:** tokens, fonts, menu locations, the theme's settings, its islands, its assets and the labels of its named templates. What one template needs (its queries) is in that template's file, so a template, and a change of it from the admin, is one file.

### The engine

- **LiquidJS in the core,** at an exact version, reviewed as `yauzl` was (ADR 0044), with one copy in the lockfile (`scripts/check-boundaries.ts`). One engine for every theme; templates stay synchronous (ADR 0005).
- **Its configuration is fixed, each option with a test:**
  - `outputEscape`: the core's escape function, which escapes exactly as `"escape"` and lets through only the core's `SafeHtml` values (below). LiquidJS accepts a function here; the string `"escape"` alone could not tell a safe value from text.
  - `ownPropertyOnly: true`: a template reads only the data's own properties, never a prototype's.
  - `strictFilters: true`: an unknown filter is an error.
  - `strictVariables: false`: an unknown variable renders nothing, as Liquid's conditionals expect; `cms check` reports it (below).
  - `templates`: the theme's files, loaded by the core and given as a map. LiquidJS then ignores `root`, `partials` and `layouts`: the engine never reads the disk.
  - `parseLimit: 1_000_000` characters per parse (the template and the parts and layouts it uses); `renderLimit: 250` ms per render, a starting point: rendering is synchronous and blocks the event loop, so an uncached page past it would stall every other request. The first implementation measures the base theme's render (p99, uncached, on the smallest supported machine) and sets the final value from those numbers, written here; `memoryLimit: 10_000_000`, in LiquidJS's own units (the lengths of the strings and arrays it builds). A page past a limit renders the theme's error page and logs the template and the limit; the next requests are unaffected.
  - `renderLimit` is not a hard limit on CPU: LiquidJS checks it between templates, not inside a filter. So every filter and tag of the core is bounded by its input, and none loops over data a template chooses.
- **What is enabled is a closed list,** written in the core, tested, and generated into the theme handbook's reference:
  - Tags: `assign`, `capture`, `case`, `comment`, `cycle`, `decrement`, `echo`, `for` (with `break` and `continue`), `if`, `increment`, `layout` and `block`, `liquid`, `raw` (literal text of the template), `render`, `tablerow`, `unless`, and the core's `data` and `island`.
  - Filters: LiquidJS's standard filters, except `raw`, and the core's own.
  - **`include` is disabled:** it shares the caller's scope, so a part can read and change what it was not given. `render` and `layout` replace it.
  - **The `raw` filter is disabled,** registered as a filter that throws, like an unknown one. A theme has no way to print text without escaping it.
- **Only the core marks HTML as safe,** with its `SafeHtml` type: an entry's rendered body, the output of `image_tag`, the layout's `content`, an island's container. Everything else, including a field a contributor typed HTML into, is escaped in every template.
- **When the theme's error template fails too,** the core answers with its own 500 page, as it does today.
- **Parsed templates are cached by the theme version's hash** (ADR 0044): a version is parsed once, and a change of the site's files (below) changes the key.

### What a template sees

- **Plain objects, never methods of the core:** `site`, `page` (the entry of the route; also `post` when it is a post), `listing` (the posts' index, an archive, a term's page, with its pagination), `term`, `menus.<location>`, `settings` (the theme's), and the results of the template's queries.
- **An entry** has its title, URL, dates (`published_at`, `updated_at`), author (`name`), its fields by name, its featured image, its summary, its body as `SafeHtml`, and its terms by taxonomy (`name`, `url`), already resolved. A field's shape follows its type (an image has `url`, `alt`, `width`, `height`, `srcset`).
- **One naming rule: snake_case.** Every key of the data model is snake_case. An entry's fields, camelCase in their definitions, are converted with the rule their columns already use: each capital becomes `_` and its lowercase (`featuredImage` is `featured_image`). Field names have no `_` and start lowercase, so the conversion is one-to-one both ways; a test round-trips the names the field schema accepts.
- **Filters of the core** cover what a theme needs and cannot write: `date` in the site's locale and time zone, never the server's (the time zone is a new site setting, an IANA name, UTC by default), `image_url` and `image_tag` with the variants (ADR 0023), `asset_url` for the theme's files, `t` for its strings in the site's language.
- **A theme's strings live in `locales/<locale>.json`** in its folder: flat keys to strings, with `{name}` placeholders. `theme.json` names the theme's default locale; a key missing in the site's locale falls back to it, and a key missing there renders the key. `cms check` warns of keys a template uses that a locale lacks, and of locales missing keys the default has.
- **A node override receives its node:** `parts/blocks/<type>.liquid` sees `node.attrs` (the node type's attributes, in snake_case) and `node.content` (its children already rendered, as `SafeHtml`). Both are part of the data model's schemas, one per node type of the core.
- **This data model is a public contract,** written as Zod schemas like every other contract, its reference generated for the documentation, and versioned with `engines.cms`.

### Queries

- **A template that needs more than its route declares its queries in a data block at its top,** which the core reads without rendering the template:

  ```liquid
  {%- data -%}{ "posts": { "entries": "posts", "limit": 6 } }{%- enddata -%}
  ```

  The block holds strict JSON (no new dependency, none of YAML's ambiguities): one object whose keys are the names the template reads. A template has at most one block, and only first in the file (whitespace and comments may precede it); anywhere else, or twice, is an error of `cms check`. The block is checked when the theme is installed, with the vocabulary and limits of `q` (ADR 0027); the core runs the queries before the render, as today, and the template reads `posts`. Templates never fetch.

### Islands

- **A template mounts an island with the core's tag:** `{% island "menu-toggle", items: menus.header, label: "Menu" %}`. `theme.json` declares each island: its browser script (an asset) and its props, in a closed vocabulary (string, number, boolean, URL, list and object of those, with their lengths). The core validates the props on the server while rendering, serializes them into the container's attribute and hashes the script for the CSP, as it does today (ADR 0029). Invalid props are a render error of that template.

### The theme's settings

- **`theme.json` declares settings** a site's admin changes without touching a template: text, long text, URL, image, boolean, choice. Colors and type stay tokens (ADR 0030). A template reads `settings.footer_text`. Defaults come from `theme.json`; the values are site configuration, exported and imported with it (ADR 0010).

### Changing a theme on a live site

- **An uploaded theme's versions stay as ADR 0044 decided:** a new version beside the previous ones, an update with its dry run, a rollback.
- **The admin edits a theme's files,** since a template is not executable code: a capability of its own, `themes:edit`, given to the admin role only, and a lock in `cms.config.ts`, `themes: { allowEditing: false }`, separate from `allowUploads`. The editor changes `.liquid` and `.css` files, never `theme.json`.
- **A saved file is a change of the site over the theme,** versioned, with its difference and a rollback; it is not a new theme. The site's changes are part of the site: in its backups and its exported configuration.
- **A site's change is never merged automatically.** When a new version of the theme changes a file the site changed, the admin shows both and the admin decides which stays.

### What goes away, and what stays

- **Code themes are not a supported format.** `defineTheme`, `defineTemplate` and `defineLayout` leave the kit's public surface, and the documentation teaches Liquid only. The base theme is rewritten in Liquid. Nothing published depends on code themes: the project has had no release.
- **Plugins keep their code, and their blocks still render with Preact** through `@coreleaf/render` (ADR 0036): a block's render is the plugin's component, and the core turns its output into `SafeHtml` inside the entry's body. A theme changes how a node of the core looks with `parts/blocks/<type>.liquid`, which replaces the core's rendering of that node type, as `renders.nodes` does now.
- **A JavaScript framework's site is not a theme.** It reads the headless API, which must close the gaps the experiment found: a media item's public details, an entry's terms resolved, and its body as HTML on request.

## Consequences

- An uploaded theme runs no code on the server: installing one from the admin needs no sandbox, and a theme can be generated, read and corrected by someone who does not program.
- The admin can edit a theme in place, safely and with history, which is how most sites change after launch.
- LiquidJS becomes a dependency of the core, outside the stack, pinned and reviewed.
- The data model given to templates is new public surface, with its tests and its versioning; a value missing from it is something no theme can show until the core adds it.
- What a template cannot express (logic, calls, loops over unbounded data) belongs to a plugin. Some themes will need a small plugin beside them.
- `cms check` reports as errors a template's syntax, unknown filters and tags, missing parts, cycles of parts, and data blocks that are invalid or out of place. With LiquidJS's static analysis (`globalVariableSegments`) checked against the data model's schemas, it reports a variable path the model does not have as a warning, not an error, since a conditional may guard it. What no check can see (a value that is empty on one entry) shows when a page renders.
- A site gets a time zone setting, which dates of the core's other surfaces may use later.
- ADRs 0005, 0026, 0027, 0029 and 0044 are amended when this is first implemented, with the base theme, the theme handbook and the kit's surface.

## Amendment (2026-12-22, step 1e): the island tag

- **The tag is a block,** `{% island "menu-toggle", items: menus.header, label: "Menu" %}…{% endisland %}`: its body is the HTML that works without JavaScript, which the island's script improves (ADR 0029, amended).
- **The boundary between the theme's mistakes and the site's data:**
  - What the theme's author gets wrong is an error of the template, found when it is parsed, and `cms check` refuses it: an island or a prop `theme.json` does not declare, a prop type outside the vocabulary.
  - What depends on the site's data (the value a prop gets) degrades the island and never takes the page down. The decision above made invalid props a render error; they are not. The body renders without the island's container, as a plugin's island does, and the page stays usable.
- **What is recorded of a degraded island never includes the value that failed:** only the template, the island, the prop and the reason (`expected string`, `longer than 40 characters`). The value may be personal data, or HTML a contributor typed.
- **One notice per template, island and prop,** in Settings → System, with its count, its last path and its last time; the log writes the first occurrence only. A popular page cannot fill System or the log.
- **The admin's preview shows it:** a note beside the island's HTML, in the editor's language, with the props and the reasons, so the problem is seen before publishing. A preview is not a visit and counts nothing. The public site shows nothing.
- **Fixing the value fixes the page:** the page cached with the degraded island is invalidated by its tags, like any page, and the island mounts again.

## Amendment (2026-12-22, step 1f): the base theme in Liquid, and the final renderLimit

- **The base theme is written in Liquid** (`themes/base`: `layout.liquid`, `templates/`, `parts/`, `locales/en.json` and `es.json`, `islands/menu-toggle.js`): it has no code to build, and its HTML is the HTML it rendered before, the white space between tags aside. Its header menu's island takes no props: the menu's links are the HTML of the `<details>` the island improves.
- **The data model gains what a theme without code needs** to show what it showed before: `page.field_list` (an entry's fields with their labels, in order, its title field left out, each with an `empty` flag and a group's rows); `summary_source` on an entry's summary (`field` or `text`), so a listing shows only the summary an editor wrote (ADR 0046); `listing.pagination`, `listing.filters` and `listing.reset_url` (ADR 0032). A `url` or `email` field, and a location's `map_url`, are given only when a link may take them.
- **A `number` filter** formats a number in the site's locale, grouped from five digits, with a field's exact decimals. `date` shows a date field's day (`YYYY-MM-DD`) as it is: no time zone moves a day of the calendar.
- **`templates/404.liquid`** is a level of the hierarchy, the one template name that starts with a digit.
- **The final `renderLimit` is 250 ms.** The base theme's pages, measured without the page cache (`scripts/measure-render.ts`: 30 posts with a body of 12 paragraphs, categories and tags, 5 pages, a header menu; 300 requests each, one at a time), answer with a p99 of 3.2 ms at the slowest (the posts' index of 10 posts) on a development machine. A response's time holds the render and more, so it is an upper bound of what the limit bounds. A small, throttled virtual machine is slower by an order of magnitude or more, which still leaves the limit above every page the base theme renders by a wide margin, and well below a stall a visitor would notice. The guide's deploy workflow runs the same measurement on Linux.

## Amendment (2026-12-22, step 2): the theme's settings, and the site's identity

### The site's identity is not a theme's

The logo and the social links of a site belong to it, not to a theme: they must survive a change of theme, and a plugin (the SEO's default image, its structured data) reads them too. They are core settings, and every theme reads them:

- **`site.logo`**: an image of the media library (Settings › General), or `nil` without one or when its file is gone.
- **`site.social`**: at most 20 links in the admin's order (Settings › Social links), each `{ network, url, label }`. `network` comes from a closed list: `instagram`, `facebook`, `linkedin`, `x`, `youtube`, `tiktok`, `whatsapp`, and `other`, which needs a label (`nil` for the others). `url` is `https:` only; a WhatsApp link is `https://wa.me/…`. A theme decides how to show them. This list is a type of its own: the settings' vocabulary gains no general lists.

Both are site configuration, exported and imported with it (ADR 0010), and empty the page cache when they change.

### A theme's settings

- **Declared in `theme.json`**: `settings` (at most 32), with `settingLabels` and `settingDescriptions` translated as the menu locations are. A name is `snake_case` (`^[a-z][a-z0-9_]*$`), as the template reads it. The types are part of the fields' vocabulary: `text` (with `admin.multiline` for several lines), `url`, `boolean`, `select`, and `media` for one image, never required and never multiple. The settings hold no lists.
- **One site setting per declared setting**, `theme.settings.<theme>.<name>`: changed with `theme:manage` (in Appearance › Theme settings, or `PUT /api/appearance/settings` by name), lockable in `cms.config.ts`, exported and imported. Each theme keeps its values while another is active. A change empties the page cache.
- **A template reads `settings.<name>`**: the stored value, else the declared default, else `nil`; an image setting is an image, resolved with the page's media, or `nil`.
- **A stored value the theme's version no longer accepts** (an option it dropped) is ignored, as a token's override is (ADR 0030): the template reads the default, Appearance lists it, and System counts it per key (`theme_setting_ignored`). The value stays stored.
- **`cms check`** refuses an invalid declaration, on upload or not, and warns of a `settings.x` a template reads that `theme.json` does not declare.

### A setting that holds an image

The logo and a theme's image settings hold the id of a media item. Such a setting refuses a file that is not an image. A configuration imported from another site may name an item this one lacks: it is stored, the template reads `nil`, and the import gives a notice; it never fails. Its use counts as a use of the file (ADR 0015, amended).

## Amendment (2026-12-22): filters in the data block

- **An `entries` query takes `filters`**, at most 8, each on another field, all of which must match. `any`, `range` and `boolean` are a listing's filters ([ADR 0032](0032-url-email-location-fields-and-filters.md)), on fields marked filterable. `relates` matches a relation field, single or multiple, that holds an entry: `"to": "page"`, the entry the page shows, or `{ "slug": … }` or `{ "id": … }` of the field's collection. A collection's page can then list what points to it, such as a species' products, with one template for every species.
- **`"page"` is the only reference to the page**, not an expression: the block stays JSON the core checks without running anything. On a page that shows no entry, or an entry of another collection, the query is empty. `cms check` refuses it in a template that never shows an entry (`home`, `archive`, `taxonomy`, `404`, `500`).
- **A theme is checked without the site's collections,** so a field the collection does not have, or cannot filter on, is found when a page renders: the query is empty, and Settings › System shows a `filter_unavailable` notice. A filter on an internal field is refused, as on a listing.
- The reference lists the block's queries, options and filters from the core's schemas.

## Amendment (2026-12-22): fields in a query's summaries

- **An `entries` query takes `fields`**, at most 10 names: each summary then carries `fields.<name>`, valued as a page's fields are. A card can show a product's registration number, its category and its maker without a query per card.
- A named relation is expanded as `expand` does, one query per target collection; named term fields' terms come in one query for every summary. The summaries of those relations carry no fields in turn.
- Rich text is never one: a summary is not where a body is rendered. Internal fields are never one ([ADR 0043](0043-internal-fields.md)), and a name the collection does not have is `nil`.
- Every summary has `fields`, empty unless its query names them.

## Amendment (2026-12-30, 0.6.1): an image's priority

`image_tag` takes `fetchpriority` (`high`, `low` or `auto`, as HTML has it;
anything else writes none). `high` is for the page's main image, and makes it
eager unless the theme writes `loading` itself: what the author writes is
respected, and `cms check` warns of `high` with `loading: "lazy"`, which makes
the browser wait for the image it should load first, and of an unknown value.
The starters' main images use `high`.
