# 0036. Blocks and sections

- Status: Accepted
- Date: 2026-12-13

## Context

Sections (editor level 2: hero, features, CTA) moved to the start of phase 4, as blocks with an attrs schema, an edit component and a render component, the same contract plugin blocks use. Phase 3 left node render overrides, per-block assets and islands in the render (ADR 0029). Phase 2 kept node registration internal (`ServerOptions.content`) and noted that plugins would register rich text nodes through their manifests. Phase 4 places blocks right after the lifecycle, as the first extension point, tested with a plugin.

## Decision

- A **block** is declared in `plugin.json` and registered by `definePlugin` with:
  - a name, namespaced by the plugin: `<namespace>/<block>`, where `plugin.json` declares the `namespace` (amended 2026-12-14, below);
  - an **attrs declaration** with the field vocabulary, from which the core builds the Zod schema that validates the block's attrs on save like any other value (amended 2026-12-14, below);
  - an **edit component**: a Tiptap node view, precompiled (ADR 0037);
  - a **render component**: Preact, like theme templates;
  - optional **assets** and **islands**, under the rules of ADR 0029.
- A block is a rich text node in the document. Plugins register nodes only through this contract; `ServerOptions.content` stays internal.
- A block's assets load only on pages whose documents use it.
- **Deactivated or missing plugin:** its blocks keep their data, untouched, in the document. The public render shows a neutral fallback (nothing visible, a comment-free empty output), and the editor shows a locked placeholder naming the plugin. Reactivating the plugin restores them.
- The first **sections** (hero, features, CTA) are blocks of a bundled plugin, through this API. The core has no private path for them.
- `cms theme check` checks islands statically: an island's component file imports only `preact`, `preact/hooks`, `preact/jsx-runtime` and relative files listed as assets.

## Amendment (2026-12-14, the plan of phase 4 task 2)

- **Attrs are declared in `plugin.json`** with the field vocabulary (`text`, `url`, `number`, `boolean`, `select`, `media`, `group`, `multiple` included), not as Zod in the module. The server validates and keeps blocks without running the plugin's code, also when it is inactive, in safe mode or failed; the admin builds their form without the plugin's code; media references are tracked as in collections. `relation`, `term` and `richText` are left out for now. A block `url` goes through `isSafeHref`; a block image needs alt text to publish unless marked decorative.
- **The namespace is declared, not derived from the install segment:** a document must be portable between sites (staging and production, copies, importers), and a segment may carry a local hash. `namespace` is kebab-case, by convention from the package (`@acme/forms` → `acme-forms`). Install refuses a namespace another package uses; it is stored with the plugin's segment and never changes: an update that changes it is a manifest error.
- Until task 3 brings precompiled edit components through the import map (ADR 0037), the editor edits every block with a generic form built from its attrs.
- **Blocks of an inactive plugin are counted**, apart from unknown types: the dry run of deactivating says in how many entries they are used, and System shows that count per inactive plugin, computed at deactivation and updated when an entry that uses them is saved. The count reads the stored rich text of entries and singletons in batches, without locking them; a save the public site sees (an entry or a singleton) starts a recount after its commit, one at a time, so the count follows; a draft that is never shown is counted at the next recount. A deactivation that hides blocks needs `confirm`, like a destructive table change.

## Amendment (2026-12-14, phase 4 step 2e)

- **One command, `cms check <folder>`**, with `cms theme check` and `cms plugin check` as aliases of it. It detects `theme.json` or `plugin.json`; a folder with both, or with neither, is an error. It needs no site (no database, no config), and gives a readable report or, with `--json`, the same result for agents and CI; it exits with 1 on any problem.
- It reads the package as the site does (the discovery and the reading of assets, with their 50 MB limit), then **every listed script**, not only those an island names: a script the browser may load is checked once, and a relative import must resolve to a listed script. Allowed: `preact`, `preact/hooks`, `preact/jsx-runtime` (`ISLAND_IMPORTS`, which the server's import map must match, checked by its types). Refused: any other package, a URL or absolute path, a path leaving the package, a listed file that is not a script, `import()` of an expression (it cannot be checked).
- Imports are read with `es-module-lexer` (2.3.2, one copy in the lockfile, checked by `scripts/check-boundaries.ts`), not a regular expression: third parties' files have comments, strings and templates a regex misreads. A script over 5 MB is not parsed and is a problem, never a long parse.
- The check is advice for authors, not a security boundary: the browser's import map and the CSP decide what loads.

## Amendment (2026-12-14, phase 4 step 3i): the load phase of a block

The render is synchronous and a block gets only its attrs, so a block could not show what its plugin keeps in its own tables (Memberships' restricted text; Forms and Bookings later). The owner added a load phase:

- `definePlugin({ blocks: { x: { load(attrs, ctx), render, fallback } } })`. `load` is async; what it returns reaches `render` as `data`.
- **When:** in the page's load phase, beside the template's and the layout's queries, in parallel, a second each, once per page for each block type and set of attrs. It runs for the blocks of the documents the route shows (its entry and a listing's entries).
- **`ctx`:** the plugin's `context` (its permissions apply), the `page` (path, URL, locale, kind, entry, term), `tag(...)` and `private()`. A page with a loaded block carries `plugin:<name>`, and `plugin:<name>:<tag>` for each tag; `context.pages.invalidate(tag)` drops those pages. `private()` keeps the page out of the cache. `ctx.visitor(dimension)` gives the visitor's value of a dimension (ADR 0042), recording that the page varies by it.
- **Failure:** a load that throws or takes longer than a second leaves its block on its `fallback` (neutral, nothing by default), the server logs a warning naming the block, the plugin and the path, and the page is not stored. So is a page where the render met a block that did not load (one in an entry a template query brought).

## Amendment (2026-12-15, phase 4 task 4): blocks of uploaded plugins

A plugin uploaded as a zip (ADR 0044) renders its blocks with the core's Preact and checks with the core's Zod: its server code imports them by name, and a module hook gives the core's instances. A block of an uploaded plugin that bundled its own Preact would break its hooks in the core's render, so `cms check --upload` refuses any name but the shared ones.

## Consequences

- Themes and plugins share one way to put components in a document.
- A document keeps blocks it cannot render, so deactivating a plugin is reversible.
- The attrs schema makes blocks generable and checkable like the rest of the content (principle 6, AI-ready).

## Amendment (2026-12-16, phase 4 step 5c-2): `location` attrs

- The attr vocabulary gains **`location`**: a place, with the value of a `location` field (`lat` and `lng` together, in range, and an optional address; ADR 0032). It is checked on save like the field, `required` asks for it at publish, and the editor's generated form edits it with the field's input, storing it without an empty address.
- The map block (step 5c-3) holds its own place in it rather than naming a field of the entry it is shown in: a document stays portable, and the block works on any page.

## Amendment (2026-12-23): blocks in content every page shows

A block with a `load` in a singleton the layout renders (a footer with a newsletter form, a map) showed its fallback on every page and kept them all out of the cache: the load phase ran only for the route's own documents. One rule now:

- **Every rich text the page renders loads the data of its blocks:** the route's entry, a listing's entries, and the results of the template's and the layout's `entry` and `singleton` queries, in each of their public rich text fields. An `entries` query's summaries carry no rich text, so they have no blocks to load.
- **One path:** the page gathers its blocks after its queries ran, keeps one load for each block type and set of attrs, and runs them in parallel. The loads no longer run beside the queries.
- **What the visitor sees, only.** The blocks come from what the queries returned: published entries, and fields without `public: false`. No load runs for content the visitor cannot see.
- **Bounds:** 30 distinct loads a page at most, all of them within 2 s, besides the second each. Past either, the block shows its fallback and the page is not stored.
- **Nothing silent.** A block that shows its fallback (its load failed, timed out, was past the bounds, or did not run) is a notice in System, grouped by block, reason and place (the entry or the singleton, and the field), with a count, as the islands' notices are: no value is ever in it.
- **Each showing knows its number.** The same block can show twice on a page (in the entry and in the footer): its render gets `appearance`, from 1, so the ids it writes are its own. The forms plugin writes them, and a plain submission sent from a showing comes back to that showing's message.
