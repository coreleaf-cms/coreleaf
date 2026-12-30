# 0027. Public render pipeline

- Status: Accepted
- Date: 2026-12-07
- Amended: 2026-12-07 (the owner's review of the task 0 decisions and the plan of task 1); 2026-12-09 (task 7: SEO, the site's files and the preview); 2026-12-29 (a listed entry's terms, and an entry's previous and next); 2026-12-30 (`page.listing_url`)

## Context

Until phase 3, any request outside `/api`, `/admin` and `/media` answers the API's JSON 404. Phase 3 serves the public site from the active theme (ADR 0026). This ADR fixes how a path becomes a page: which template, with which data, and which answers are redirects or errors. ADR 0005 requires templates to be pure with respect to data.

## Decision

### Resolving a path

The public pipeline answers only `GET` and `HEAD`; any other method answers 405 with an `Allow: GET, HEAD` header. A path under a reserved prefix (`admin`, `api`, `assets`, `media`) that does not exist answers that prefix's own 404, never the theme's.

For a `GET` or `HEAD` outside the reserved prefixes:

1. **System files:** `/robots.txt`, `/sitemap.xml` (and its pages), `/feed.xml`. Slugs cannot contain `.`, so these never collide with content.
2. **Normalization:** a path with a trailing slash (other than `/`) answers 301 to the path without it, the convention of entry routes. On a listing (the posts' index, an archive, a term), `?page=1` answers 301 to the URL without `page`, and a `page` that is not a positive integer, or is past the last page, answers 404. On an entry or a page, `page` is ignored: no 404, and it does not enter the cache key. Both 301s keep the rest of the query string (`utm_*` parameters, for example). Query parameters other than `page` and declared filters are ignored by the render.
3. **Routes:** the path is looked up in `cms_routes` for the site's locale. `cms_routes` holds entries, collection archives and terms (below), so one unique index settles every public path.
4. **Front page:** `/` resolves to the Reading setting: a chosen page, or the posts' index. The front page's own path (for example `/home`) answers 301 to `/`, so its content has one URL. When the chosen page is unpublished or trashed, `/` shows the posts' index, never a 404, and the admin's Reading screen warns about it. The posts page renders the posts' index; its own content is ignored, as in WordPress.
5. **Slug history:** a path not in `cms_routes` but in `cms_slug_history` answers 301 to the current route of that entry, when it has one and is published. A history entry never wins over a current route; chains collapse to the final route; a cycle, or a history entry whose entry is trashed, unpublished or deleted, answers 404. The target is always a path of `cms_routes`, never a URL taken from the request.

Every `Location` header of the pipeline is a relative path, or an absolute URL built on `CMS_BASE_URL`; never on `Host`.
6. Otherwise, 404 with the theme's `404` template.

### Archives and terms

- A collection with `archive: true` (an additive change of the collection contract, off by default) has an archive at `/<collection>`. `pages` and `posts` cannot have one: the posts' listing is the Reading posts page, and two listings of the same entries would be duplicate content. Turning `archive` on or off goes through the plan and its dry run, like any routing change.
- A term has a page at `/<taxonomy>/<term slug>`. Term paths are flat, in hierarchical taxonomies too. A taxonomy definition gains `routing: false` (additive, `true` by default), as collections have, for internal taxonomies with no public URL. Renaming a term moves its route and keeps the previous path in `cms_slug_history`, with its 301. A term without published entries renders its empty archive with 200, but is left out of the sitemap.
- `cms_routes` gains a `kind` (`entry`, `archive`, `term`) with the entry, collection or term it points to; the migration fills `kind = 'entry'` in the existing rows, on SQLite and Postgres. A check constraint per kind, in both dialects: `entry` has `entry_id` and neither `term_id` nor `collection`; `term` has `term_id`; `archive` has `collection`. The foreign keys of `entry_id` and `term_id` are `ON DELETE CASCADE`. Pagination never creates rows.
- The unique index on `(locale, path)` covers every kind: it **is** the conflict detection between pages, archives and terms (ADR 0016). A page with the slug `products` and the products archive collide, and the conflict is refused with the same error and its dry run.
- Archive and term rows are in the site's locale (one language until phase 6), and move with it when `defaultLocale` changes. An archive needs a collection with routing and a slug that is not a reserved prefix. A taxonomy whose slug is a reserved prefix (`media`) has no term pages: the admin refuses creating or changing one with routing, and one that comes from code or an older site starts with a notice. Adding an archive needs no confirmation; removing one takes a public URL away and needs it, like moved entries.
- A term whose path something else holds is refused, whether its slug was typed or generated: terms are few and named by hand, and a silent `-2` would hide the clash. The error is on the `slug` field and names what holds the path (`/tags/news is used by the page "News"`). Turning `routing` on refuses the change the same way. At boot, term routes missing or left over (an upgrade, a runtime taxonomy) are put right, writing only what differs: a boot with nothing missing writes nothing. A term whose path is taken stays without a page.
- What the CMS works around instead of refusing to start (a term without a page, a taxonomy under a reserved prefix, a Reading combination of `cms.config.ts` that is not applied) is a **site notice**: kept with the site by source, replaced as a whole when its source is checked again, logged only when it first appears, and listed by the config status (`GET /api/config/status`, `cli config status`) and by Settings → System (task 2).
- The Reading settings: `reading.frontPage` (`posts` or a page id), `reading.postsPage` (a page id, when the front page is a page), `reading.perPage` (default 10, at most 100), `reading.discourageSearchEngines`. `frontPage` and `postsPage` must be different pages; the same page in both is refused with a field error. A posts page set while the front page shows the posts is kept and ignored, and that page is served as a normal page: the kind of front page can change without emptying another field first (the owner's adjustment of 2026-12-07; the admin shows the field disabled, with a note). A chosen id must be a page outside the trash when it is set; a page unpublished or trashed later is not refused, `/` falls back. A combination the rules refuse that `cms.config.ts` sets anyway is read as no posts page, with a site notice. Deleting the front page or the posts page for good says so in its dry run, needs confirmation, and clears the setting in the same transaction.

### The template hierarchy

A pure function in `@coreleaf/render` turns what the path resolved to into an ordered list of template names; the first one the theme defines is used. No template is tied to a slug, since a slug change would break it silently; named templates cover that need.

- entry of a collection: named → `single-{collection}` → `single` → `index`
- page: named → `page` → `index`
- front page showing a page: `front-page` → named → `page` → `index` (as in WordPress, `front-page` wins over the page's own template)
- front page showing the posts' index: `front-page` → `home` → `archive` → `index`
- posts page: `home` → `archive` → `index` (the page's named template is ignored, like its content)
- collection archive: `archive-{collection}` → `archive` → `index`
- term: `taxonomy-{taxonomy}` → `taxonomy` → `archive` → `index`
- not found: `404` → `index`

A named template is the entry's `template` column (nullable, an identifier, kept in revisions so restoring a revision restores it). When the active theme does not offer it, the hierarchy continues and the entry form shows "Template not offered by the active theme". The notice exists only in the admin's entry form; visitors never see it.

Amended on 2026-12-08 (phase 3, step 2e-1), the rules of the column:

- **What a write accepts.** `template` is `null` ("Default"), a named template the **active** theme offers for the entry's collection, or the value the entry already has, unchanged. That last case keeps a choice that a theme change left unoffered, without forcing the editor to lose it. Any other name is an error of the field (`body.template`, code `template_not_offered`). This catches typos, and a theme change never invalidates what is stored.
- **A change like any other.** Changing the template bumps the version, honors `expectedVersion`, makes a revision, runs the update hooks (so the page cache's `entry:<id>` tag of ADR 0028 follows) and takes part in the admin's field-by-field merge of a conflict. On a published entry it applies at once, like the other fields.
- **Restoring a revision** brings back its template whether the active theme offers it now or not: it was a valid choice when it was saved, and the form says when it is not offered.
- `GET /api/collections/:collection/templates` lists what the active theme offers for a collection, to any signed-in user: template names and labels are harmless. (`theme.json` itself is not public: it stays on the server's disk and is never served.) Each named template has a required, non-empty `label` in `theme.json`, and the selector shows the label, never the identifier; a kept template the theme no longer offers has no label, so it shows its identifier with "(not offered)". The entry form shows its selector, in the side column with "Default" first, only when the theme offers named templates for the collection or the entry kept one.
- What a theme change would leave unoffered is counted in one grouped query (collection, template, count), without loading entries. Trashed entries are not counted. Settings → Appearance shows that count before activating a theme.

A page after the first of a listing uses the same list as its first page.

### Template data

A template declares `queries`: an object, or a pure function of the route's context (the current entry or term, `page`, the filters). It never receives the request, a database or a service. The vocabulary is closed in phase 3:

- `entries(collection, { limit, order, terms, filters })`: `limit` at most 100; `filters` only on `filterable` fields (ADR 0032).
- `entry(ref)`, `singleton(slug)`, `menu(location)`, `terms(taxonomy)`.

The core runs the queries with the visitor's access: published content only, authors as a public profile (id and name, never email nor role). Results have the **same shape as the public API's responses** (the SDK's schemas), the contract of the headless client of phase 6. Media references arrive resolved (URL, dimensions, alternative text, variants); relations arrive as ids unless the query asks for `expand`, one level only. Every template also receives `site` (name, base URL, locale) and the route's own data (the entry; the archive's or term's page of entries with its pagination). The queries' tags feed the page cache (ADR 0028).

Rendering is synchronous (ADR 0005): all data is loaded before the render starts.

Amended on 2026-12-08 (phase 3, task 3b), the contract of template data:

- **The vocabulary.** `q` of `@coreleaf/plugin-kit` builds the queries:
  - `q.entries(collection, { limit, order, terms, paginate, expand })`;
  - `q.entry(collection, { id } | { slug }, { expand })`;
  - `q.singleton(slug)`, `q.menu(location)`, `q.terms(taxonomy)`.

  A query is a description validated with Zod, never a call.
- **Templates.**
  - `defineTemplate({ queries, render })`: `queries` is an object or a pure function of the route (`path`, `target`, `entry`, `term`, `page`), and `render`'s props carry `data`, typed from the queries.
  - `defineLayout` is the same, and `render` gets the template's output as `children`.
  - Templates written as plain functions keep working.
- **`order`.** A closed list, never any field, so no listing sorts on a column without an index:
  - `publishedAt` (newest first by default), `title` (the slug source) or `position` (hierarchical collections only), ascending or descending;
  - sorting on a collection's own fields comes later, with filterable and sortable fields.
- **`terms`.** Per taxonomy, slugs: an entry matches one of them in every taxonomy listed.
- **`filters`.** Left out until phase 3 task 10 (ADR 0032), an additive change.
- **Pagination.** `paginate: true` marks a query; its page always comes from the URL's `?page`, never from the template. At most one paginated query between the template and the layout: two refuse the theme at activation.

  `?page` has one owner, decided at runtime by the kind of route, so a template that serves both kinds (`index`, `front-page`) needs nothing at activation:
  - **A listing route** (an archive, a term, the posts' index): the route's own listing.
    - A paginated query runs there as if it were not paginated: the first page, with its `limit`.
    - It gives a notice in System, once per template.
    - It never decides a 404.
  - **Any other route** (an entry, a page, the front page showing a page): the paginated query, when the template or the layout has one.
    - Rule 2 of "Resolving a path" applies to that page: `?page=1` answers 301, and a `page` that is not a positive integer or is past the last page answers 404.
    - That page enters the cache key.
    - Without a paginated query, `page` is ignored on these routes, as before.
  - Only the owner decides the 404 for a page out of range.
- **`expand`.**
  - Only relation fields of the entry's first level, never those inside groups.
  - The entries come in `expanded`, beside `values` and never inside it, so `values` keeps the public API's shape.
  - Expanded entries are not expanded in turn.
  - A relation to nothing public is `null`.
- **Limits.**
  - `limit` at most 100, at most 10 queries in the template and 10 in the layout, one paginated query.
  - Past one of them, the theme is not activated.
  - The core probes query functions with a context of each kind of route. A function that throws with that context gives a theme notice, not a refusal: the probe's data may be the cause.
  - At runtime, a route the probe did not cover can still go past a limit:
    - a `limit` past 100 is cut to 100, with a notice: a shorter page, not wrong data;
    - more than 10 queries is a template error, the core's 500, not cached and recorded in System with the template's name. Dropping queries would cache a wrong page, which is worse than a visible error.
- **`richText(source, path)`.**
  - `source` is an entry (an expanded one included) or a singleton; `path` is a field name or a path into a group, such as `["group", 0, "body"]`.
  - It renders with the theme's renders, the media resolved and `isSafeHref` on links, and counts unknown types with the page's path.
  - A field that is not rich text renders nothing and is counted in System.
  - A document or a text passed alone does not compile.
- **`media(id)`.** One query per page gathers the media ids of:
  - `media` fields;
  - rich text documents;
  - singletons and expanded entries;

  for the template and the layout. A missing id is `undefined` and is counted in System, beside the unknown types, in memory.
- **Tags.**
  - `entries` gives `collection:<slug>`, plus `entry:<id>` of each expanded entry.
  - `entry` gives `entry:<id>`, plus its expanded entries'.
  - `menu` gives the tags of ADR 0031 with its targets.
  - `singleton` gives `singleton:<slug>`.
  - Each media item shown gives `media:<id>`.
  - Every page carries `settings`, for the shell.
  - Step 3b-2 adds the cases a result is empty, so that what appears later changes the page:
    - an `entry` that is not found gives `collection:<slug>`;
    - an unassigned `menu` gives `menu-location:<name>`;
    - `terms` gives `taxonomy:<slug>`.
- **Indexes.** `cms_entries` has an index per order on `(collection, status, …)`: `published_at`, `search_label` (the folded slug source, which `title` sorts by) and `position`.
- **Precisions of step 3b-3.**
  - **What templates receive.**
    - Templates written as plain functions also receive `richText` and `media`.
    - `defineTheme` takes `layout` and templates made with `defineTemplate`, named templates included.
    - Each query is parsed again when it runs, so a theme that writes the descriptors by hand gets the defaults too.
  - **Activation.**
    - Every query function runs with a route of each kind: an entry of the template's collection (or of posts and of pages), the front page showing a page, the posts' index, an archive, a term, a 404. The layout runs with each template.
    - The first structural limit passed refuses the theme, naming the template and the route.
  - **Theme notices.**
    - `theme_query_failed`: a function that threw.
    - `theme_query_reference`: a missing collection, singleton, taxonomy or menu location of `theme.json`; an order the collection does not have; `expand` on a field that is not a relation.
    - Both are computed from the active theme and the registry when notices are read, without a hook in every definition change.
    - They are memoized per activation and registry revision (`SchemaRegistry.revision()`, which changes with every definition created, changed or removed). Reading System never runs the theme's query functions with the probe contexts again: the probe runs once, at activation. A definition change invalidates the memo, so its notice shows at once.
    - They are not written to the log: a notice that disappears when the definition appears leaves no trace. Accepted.
  - **Page notices.** What the render works around goes to an in-memory log (`createPageNoticeLog`), counted per code and subject with the last path. Settings → System shows it beside the unknown types. Its codes, in `@coreleaf/schema`:
    - `media_missing`;
    - `not_rich_text`;
    - `limit_cut`;
    - `order_unavailable`;
    - `paginate_ignored`, once per template.
  - **The route's own tags.** A listing must change when an entry that is not on it yet is published, and that entry has no `entry:<id>` on the page, so a listing carries the collections it lists:
    - The entry, `entry:<id>`.
    - A term's page, `term:<id>` and `collection:<slug>` of every collection its taxonomy classifies.
    - An archive, `collection:<slug>`; the posts' index, or a front page showing posts, `collection:posts`. Even when empty.
    - A static front page, `entry:<id>` of its page.
    - 301s and 404s are never cached, so they carry no tags.
  - **Rendered pages.** The pipeline reports each page rendered with a 200 (`onRendered`), never a 404, a 500 or a redirect. It gives the page's cache key (`pageCacheKey`: the locale, the path and the `page` its owner read, so other parameters never split the cache) and the sorted tags. That is the input of the page cache (task 5). It is `@internal` in the server's options, because the tags API for plugins is designed in phase 4.
- **Precisions of phase 3 task 4 (decided 2026-12-09).**
  - **`fields(source)`.** A page tool that gives the fields of an entry's collection or a singleton in their public shape (`PublicFieldSchema` in `@coreleaf/schema`), in the definition's order, with the title field (the slug source).
    - Each field gives its name, label and type, and what reading a value needs: a date's mode, a select's options, a relation's target, a term's taxonomy, `multiple` and a group's subfields.
    - Never the admin's configuration, descriptions, defaults, validation rules nor migration hints.
  - **The route's own entry has its relations expanded** (`RouteEntry`).
    - Every first-level relation field is expanded beside `values`, with published targets only. Expanded entries are not expanded in turn.
    - The ids of every field go in one query per target collection, the grouping `expand` uses too. Each target adds its `entry:<id>`.
    - Listings and query results are expanded only through `expand`.
    - Why: a theme that shows every field, like the base theme's fallback, would otherwise hide content the editor sees in the admin.
  - **Dates in the base theme** are formatted with `Intl` in the site's locale and in UTC: there is no site timezone yet (future work), so this is expected, not a bug.
  - **`Listing.label`.** What a listing lists, for its heading. An empty archive has no entry to name it.
    - An archive: its collection's label (plural).
    - A term: its taxonomy's label (singular).
    - The posts' index: the title of the posts page when there is one (a static front page), so the editor chooses it; that page's `entry:<id>` is among the index's tags. Otherwise `null`, and the theme uses its own text ("Blog").
  - **The route entry's terms** (`expandedTerms`, `assignedTerms`).
    - Term fields are expanded by field name, and the terms assigned through the collection's taxonomies (`supports.taxonomies`) by taxonomy, in the entry's order.
    - Each is a `PublicTerm`: id, name, slug, and its route in the site's locale (`null` without a page).
    - All their ids go in one query (`publicTermsByIds`, joined to `cms_routes`). Each adds its `term:<id>`.
    - So the route's own entry costs at most two queries more: the related entries (one per target collection) and the terms.
  - **A listed entry's terms** (amended 2026-12-29). An entry of a listing (the posts' index, an archive, a term's page) or of an `entries` query carries `terms`, in the shape of `page.terms`: by taxonomy, in the entry's order, each with its page.
    - Loaded only when a file the page renders reads `terms` below its root variable: the template, the layout and the parts they render, the theme's static analysis followed through `{% render %}`. A theme that never shows them costs no query.
    - Every entry of the page in one query (`publicTermsByIds`), whatever the number of entries. Each term adds its `term:<id>`, so renaming, moving or deleting it updates the listings that show it.
    - An entry in a relation (`page.fields.related`) carries none: `terms` is empty there.
  - **An entry's previous and next** (amended 2026-12-29). `page.previous` and `page.next` are the published entries of the same collection and locale just before and just after the page's, as summaries: the older and the newer by `publishedAt`, the id breaking a tie in the listings' order, so two entries with the same date are neither repeated nor skipped.
    - `nil` at either end, in a hierarchical collection (its order is the tree's, not a date's), and in a draft's preview.
    - Loaded only when a file the page renders reads `previous` or `next` below its root variable, by the same analysis: two queries of one row each, and the two entries in one more. Each reads a range of `cms_entries_neighbors_idx` (collection, status, locale, `published_at`, id, outside the trash) in its order, the row value `(published_at, id)` marking where it starts: no sort, on SQLite or Postgres. `cms_entries_published_idx` is not enough: Postgres preferred scanning the collection's slugs and sorting them.
    - The page carries `collection:<slug>`: publishing, unpublishing, deleting or redating any entry of the collection updates it, as it updates the collection's listings.
    - A theme that shows a whole entry (`{{ page | json }}`) without naming them gets `nil`: the analysis cannot see what such an output reads.
  - **A `terms` query's terms have their page** (amended 2026-12-29). Each term of `q.terms(taxonomy)` has its `url`, the path of its page in the site's locale (`nil` when its taxonomy has no pages), all of them in one query (`publicTermsByIds`), so a theme can link every topic. The query's `taxonomy:<slug>` tag already covers a term renamed, moved or deleted.
  - **Limit: relations and terms inside groups are not expanded.** Expansion is first-level only. The base theme shows how many items they hold ("2 items"), so the editor sees they exist.
  - **`pnpm dev` and the base theme.** A theme's module is imported once and its manifest and assets are read at activation, so a change to the theme needs a new server process.
    - `themes/base` compiles in watch mode (`tsc -w`).
    - The server's `dev` script (`apps/server/src/dev.ts`, not built) runs the server in Node's watch mode, and restarts it when the theme's built files, `theme.json` or `styles.css` change in content.
    - `node --watch-path` is not used: Node offers it on macOS and Windows only, and it stops the watching of imported modules.
    - The server, stopped by itself, is not started again: the script exits with its code.

### The document

- `<html lang>` from the site's locale, `<meta charset="utf-8">` and a viewport `<meta>`; the tokens' CSS file and the page's assets (ADR 0029); the public CSP and security headers (ADR 0029).
- `<title>`, meta description (the excerpt by default), canonical URL, Open Graph (`og:title`, `og:description`, `og:url`, an absolute `og:image` from the featured image) and the feed's `<link rel="alternate">`.
- **Absolute URLs come from `CMS_BASE_URL`, never from the `Host` header:** canonical, sitemap, feed, `og:url`, `og:image` and redirects. With a page cache, a URL built from `Host` would poison it.
- With `reading.discourageSearchEngines`, every page carries `<meta name="robots" content="noindex">` and `robots.txt` says `Disallow: /`.
- `sitemap.xml` lists every published route with `lastmod`; above 50,000 URLs it becomes a sitemap index. `feed.xml` is RSS 2.0 with the last 20 posts and their excerpts.
- Rich text is rendered by components generated from the content registry (ADR 0022), one per node and mark, which the theme may override. No `dangerouslySetInnerHTML`, in `@coreleaf/render` nor in the base theme (a lint rule).
- A link's `href` is checked again when rendering with `isSafeHref` (`@coreleaf/schema`), the rule behind the editor's `cleanHref`, although the document was validated when saved (defence in depth); the render never rewrites an address, and a refused `href` renders its text without `<a>`.
- A node type without a component (a block of a removed plugin, a section of a later phase) renders nothing on the public site; a mark without a component keeps its text, without the mark. They are not logged per request: they are counted per type, with the last path where each appeared, and Settings → System lists them with the theme's other notices (task 2). The preview shows a notice of the core in their place, "Unknown block: <type>" (task 7).
- Embeds are an `iframe` with `loading="lazy"`, a `referrerpolicy`, `allow="fullscreen; picture-in-picture; encrypted-media"` and `allowfullscreen`, never autoplay, and `youtube-nocookie.com` or Vimeo with `dnt=1`.
- Images carry `width`, `height`, `srcset` and `sizes` from their variants (ADR 0023): the original enters `srcset` only when it is at most 2,560 px wide, and `src` is the largest variant at most 1,280 px wide. Without variants, a single `src`, the original.

### Errors

The theme's `404` template answers 404. A template that throws answers the core's 500 page (ADR 0026). Neither is cached.

### Preview

- `POST /api/preview/collections/:collection/entries` (an unsaved entry) and `POST /api/preview/collections/:collection/entries/:id` (a saved one), with their contracts in `@coreleaf/sdk` and a `text/html` answer.
- The body is the entry form's current values, validated in draft mode; the server lays them over the stored entry, in memory, and renders it as it would be published. It works for drafts and for published entries with unsaved changes. Nothing is saved.
- The admin opens it in a new tab by submitting a form (`target="_blank"`) with the values as one JSON field, so the request is a same-origin POST that passes the origin check (ADR 0017).
- It needs a session that can read the entry; otherwise 404, not 403. It answers `Cache-Control: private, no-store` and `X-Robots-Tag: noindex`, and never reads nor writes the page cache.
- The core adds a visible "Preview" bar to the page, outside the theme's control.

## Consequences

- One table answers every public path, and the conflicts between pages, archives and terms surface when they are created, not when someone visits them.
- Templates see only published data in the public API's shape: a theme cannot leak drafts or private fields, and the same data feeds the headless client.
- The closed query vocabulary will need to grow (search, related entries); each addition is a contract change with its tests.
- Slug-bound templates, common in WordPress themes, are not supported; the WordPress theme importer (phase 5) maps them to named templates.

## Amendment (2026-12-09, phase 3 task 7): the head and the site's files

### The head of a page

The core writes it; a theme does not change it in this phase (JSON-LD and per-entry SEO fields come later, or from a plugin).

- **Description**, cut to about 160 characters at a word, with "…":
  - an entry: its `excerpt` when it has one and it is not empty; else the plain text of the first rich text field of its collection (text nodes only: no image `alt`, no code blocks, whitespace collapsed); an empty document gives none;
  - a term: its description;
  - the front page and the posts' index: the new setting `site.tagline` (optional, in Settings → General, lockable; changing it empties the page cache);
  - another listing: none.
- **`<title>`:** the front page's is "Name — Tagline" when there is a tagline. Themes get `site.tagline` (or `null`) in their props.
- **Canonical URL:** `CMS_BASE_URL` and the normalized path, with no parameter but the listing's `page` after the first. Task 10: a filtered listing points its canonical URL to the listing without filters.
- **Open Graph:** `og:type` (`article` for posts, `website` otherwise), `og:site_name`, `og:locale`, `og:title` (the page's own title), `og:description`, `og:url`, and from the featured image `og:image` (the variant nearest 1200 px, absolute, on the media origin when it is a CDN), `og:image:width`, `og:image:height`, `og:image:alt`.
- The feed's `<link rel="alternate" type="application/rss+xml">` on every page.

### The site's files

Served by the pipeline before any route, at paths no slug can take (slugs hold no `.`, and a route pattern of one segment is a parameter). They go through the page cache like pages.

- `/robots.txt` (`text/plain; charset=utf-8`): `Disallow: /admin/` and `Disallow: /api/`, and the absolute `Sitemap:` line. `/assets/` and `/media/` stay open: search engines need the styles to render a page, and images may be indexed. With "Discourage search engines", only `Disallow: /`.
- `/sitemap.xml` (`application/xml; charset=utf-8`): `/` first, then every path by path: published entries outside the trash of collections with routes, archives, and terms with at least one published entry. Left out: collections and taxonomies without routes, the static front page's own path (it redirects to `/`), and paginated pages. `lastmod` is the entry's `updatedAt`; for an archive or a term, its newest entry's; for `/` showing the posts and for the posts page, the newest post's (or the page's own, if later). Above 50,000 URLs it becomes an index of `/sitemap-<n>.xml`. Its tags are `collection:<slug>` of every collection with routes and `taxonomy:<slug>` of every taxonomy with routes, so publishing anything drops it.
- `/feed.xml` (`application/rss+xml; charset=utf-8`): RSS 2.0 with the 20 newest posts. The channel has its title (the site's name), link, description (`site.tagline`, else "Latest posts of <name>" in the site's language), `language` and an `atom:link rel="self"`. Each item has its title, link, `pubDate`, its whole excerpt (else the start of its text) and `<guid isPermaLink="false">urn:uuid:<id></guid>`: a new slug is not a new post for feed readers.
- Text is escaped for XML (`&`, `<`, `>`, quotes), and characters XML cannot hold are dropped.

### The preview, as built

It replaces the bullets of "Preview" above where they differ.

- One route, `POST /api/preview/collections/:collection/entries/:id`, for a saved entry. An entry never saved has no preview: its button is disabled, with "Save the draft to preview" beside the Save button. Collections without routes show no button.
- The body is a form (`application/x-www-form-urlencoded`) whose field `entry` holds the JSON: `values`, `slug`, `template` and the admin's `language`. The SDK gained this kind of body (`form()`). It is under the limit of request bodies (ADR 0017 amendment).
- Only the values sent are checked, in draft mode; the stored ones were checked when saved. A slug and a template are checked as an update checks them. Nothing is saved and no hook runs.
- The admin submits a hidden form to a named tab, `target="cms-preview"`, so a second preview reuses the tab. There is no `blob:` URL.
- The page renders at the path the entry has or will have; the static front page renders at `/` with its template. The posts page previews as a page: its unsaved title shows in the index only once saved.
- Answers carry `Cache-Control: private, no-store` and `X-Robots-Tag: noindex`, no ETag, and the public CSP with `script-src 'self'`. The bar's close button needs the core's script `preview.js`; nothing inline runs. The page cache is never read nor written.
- The core's bar, first in `<body>`, is outside the theme's control: "Preview — unpublished changes" and a "Close tab" button, in the admin's language. Its stylesheet and script are core files under `/assets/core/<hash>/`.
- A block without a component shows "Unknown block: <type>". The preview does not count it in System's unknown types: only visits do.

## Amendment (2026-12-16, phase 4 step 5b-3)

- The description and Open Graph above moved, unchanged, to the bundled `seo` plugin ([ADR 0048](0048-seo-by-shape.md)), which uses `render:head` like any plugin. The core keeps the `<title>`, the canonical URL and the feed's link.
- A test (`apps/server/src/public/seo.test.ts`) pins the tags each kind of page had before the move: with `seo` active they are the same, with the same values; only their place in the head changed (a plugin's elements follow the core's).
- `description` is no longer a key the core reserves: `CORE_HEAD_META` keeps `viewport`, `robots` and `charset`.

## Amendment (2026-12-22, ADR 0058, Liquid themes step 1g)

- **Queries are declared in a template's `{% data %}` block**, in strict JSON, instead of a `defineTemplate`'s `queries`: the core reads them without rendering, turns them into queries of `q` and checks them against the structural limits above when the theme is installed. A theme past a limit is refused, naming the file. A query that depends on the page (a function of the target) no longer exists: a template declares what it reads, and the hierarchy picks a more specific template when a page needs other data. The probe of query functions, and its `theme_query_failed` notice, are gone; the notices of what the site lacks (a collection, a singleton, a taxonomy or a menu location) remain.
- **Menus per template.** A page queries only the menu locations its template and the layout read (`menus.header`), found by the engine's static analysis; reading `menus` whole, or by a variable key, reads every location. A change to a menu clears only the pages that show it.
- **Rich text is rendered once per page**: an entry's body is shared by `page.body`, its fields and its field list.

## Amendment (2026-12-22, ADR 0058): relation filters

- **An `entries` query gains `related`**: per relation field, the entry it must hold, `"page"` (the entry the page shows, given to the query's run) or one by id or slug; every one listed must match, at most 4. A relation is matched through its column or its join table, as a term field's filter is.
- **A filter the collection does not offer is no longer a template error**: the query is empty, with the page notice `filter_unavailable`. A Liquid theme is checked without the site's collections, and a page should not fail for it.

## Amendment (2026-12-22): the site's icon

- **`site.icon`** is a core setting, a media item of the library (an image), like `site.logo`: it counts as a use of the file, it is exported and imported with the configuration, and changing it empties the page cache.
- **The core makes the icons, not the theme.** Square PNGs at 32, 180 and 512 pixels, cropped to the image's centre, served at `/icon-32.png`, `/apple-touch-icon.png` and `/icon-512.png`, and at `/favicon.ico`, which browsers ask for unprompted. Every page's head links the first three, with the media id as `?v=`: at that URL a browser keeps an icon for a year, and a new icon is a new URL.
- **Made on demand, kept in memory.** An icon is made the first time it is asked for, through the image queue (one image at a time), and kept until the setting names another item: three small files, nothing written to the storage, the same with a bucket. Without `sharp`, or for an image it cannot resize, the path redirects to the image itself. Without an icon there are no links, and the paths answer 404, never a page.
- The image choice of a settings screen is named by its field's label ("Logo Choose image"), so two of them on a screen are told apart.

## Amendment (2026-12-23, ADR 0036): loads after the queries

The page's load phase runs in two steps: the template's and the layout's queries, the menus and the route's entry first, in parallel; then the loads of the blocks of every rich text the page renders, from the route's documents and the `entry` and `singleton` results, in parallel too. A query's result is read once, after the visitor's access and without its internal fields, and the blocks are found in that result. The page's tags are the union of the queries' and the loads': no new tag.

## Amendment (2026-12-30, 0.6.1): `page.listing_url`

The entry of a page carries `listing_url`, the path of the page that lists
its collection, by the collection's role (ADR 0046), never by its slug:

- the site's index: `/` while the front page lists it; with a static front
  page, the posts page's path; `nil` without a posts page;
- any other collection: its archive's path, `nil` without an archive.

Like `previous` and `next`, it is loaded only when the template, the layout
or their parts read it. A page that reads it carries the tags of the front
page and the posts page it depends on: renaming or unpublishing them changes
it, and a change of Reading empties the cache already.
