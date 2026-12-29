# Architecture

The architecture of CoreLeaf, by topic: the living reference, first written from the original design document (Dec 3, 2026).

When an implementation decision departs from this document, it is recorded as an ADR in [`docs/adr`](adr/README.md) and reflected here.

## Overview

An open source, self-hosted CMS written in TypeScript that keeps the versatility of WordPress and removes its structural mistakes. A non-technical user installs themes and plugins from the admin and publishes without touching code; a developer extends everything through typed APIs.

### What is kept from WordPress

- Themes and plugins installable from the admin, with no build and no terminal.
- Hooks everywhere: almost any behavior can be extended.
- Template hierarchy (`single-{type}` → `single` → `index`).
- Self-hosted, open source, one-click install, the user owns the data.

### What is fixed

| WordPress mistake                                    | Solution in this CMS                                                         |
| ---------------------------------------------------- | ---------------------------------------------------------------------------- |
| Plugins with full access (main cause of hacks)       | Permissions declared in the manifest; sandbox for marketplace plugins        |
| A broken plugin takes the site down                  | Each hook runs isolated; a failing plugin deactivates itself                 |
| Updates that break the site                          | Plugin API with semver, compatibility check, snapshot and one-click rollback |
| Content tied to the theme (shortcodes, builder HTML) | Structured JSON document, independent of the theme                           |
| `wp_posts` + `wp_postmeta` (slow EAV, no types)      | Base `entries` table + a real table per collection                           |
| Config mixed with content in the DB                  | Config and schemas exportable as versionable files                           |
| Plugin JS and CSS loaded on every page               | Zero JS by default, islands and per-block assets                             |
| Admin full of banners and upsells                    | Notification center and defined UI slots                                     |
| Gutenberg vs classic, confusing Full Site Editing    | Two levels: content editor and section-based composition                     |
| Untyped, undocumented hooks                          | Typed, self-documenting hooks                                                |

### Principles

1. **The schema is the source of truth.** A Zod schema defines the DB, API, admin, editor and render.
2. **Structured content.** Content survives theme and frontend changes.
3. **Minimal core, no private APIs.** Posts and pages are built with the same API as any plugin.
4. **Secure by default.** Declared permissions, fault isolation, rollback.
5. **Fast without a build.** SSR, tag-based caching and islands.
6. **AI-ready.** Everything comes from schemas, so an AI can generate valid content, pages and plugins.

### Out of scope for v1

- Multi-tenancy and managed hosting.
- Public marketplace with sandboxed plugins (phase 7).
- Runtime compatibility with WordPress themes: importers only.

**Name:** CoreLeaf (final, [ADR 0011](adr/0011-product-name-and-package-scope.md)). Packages use the `@coreleaf/` scope; technical identifiers (tables, environment variables, config files) stay neutral with `cms`.

## Architecture

The CMS is a modular monolith: a single process serves the public site, the admin and the API, and everything is extended with plugins that declare their permissions. The headless API exists, but as an extra: the main product renders on its own.

Requests come in through the site, the admin or the API. Themes and plugins connect to the core, and only the core touches the database and storage.

Related ADR: [0001 TypeScript and modular monolith](adr/0001-typescript-and-modular-monolith.md).

### Content model

- **Base `entries` table** with what all content shares: id, collection, slug, status, author, dates, locale. Revisions, search, routing, permissions and menus operate on it. Slugs are generated from a source field and fixed after the first publication, with a history for redirects; locales are canonical BCP 47 tags from the site's enabled locales; restoring from the trash returns a draft (ADR 0012).
- **One table per collection** (1:1 with `entries`) with real columns, types and indexes. No serialized key-value meta.
- **Collections defined in code** (`defineCollection`) or from the admin. Both generate a schema and a real migration, and the schema is exported as a versionable file. A change from the admin or the API is planned first (`?dryRun=true`, with a `planHash`) and applied only as that plan (`?expectedPlanHash=`): if the site changed meanwhile, nothing changes and the answer is the new plan (ADR 0017).
- **Posts and pages** ship with the core, built with `defineCollection`. Pages is always present; posts can be disabled.
- **HTTP API:** generic routes per collection, declared once in a route registry with their Zod schemas (OpenAPI in phase 6), one error shape, an origin check for cookie sessions, and media files under `/media/` with strict security headers (ADR 0017).
- **Routes:** every published entry has one public path in a routes table, unique per locale across collections. Pages use `/:path`, posts the site's permalink (default `/:slug`), other collections `/<collection>/:slug` by default (ADR 0016).
- **First-class taxonomies:** terms shareable across collections, with real relations.
- **Singletons** for unique global content (footer, business data, social links).
- **Outside `entries`:** media, menus, users, settings and form submissions are their own models.
- **Field types** _(phase 1)_: besides the eight initial types, `group` (subfields, optionally repeated in a child table), `term` (a taxonomy term as a property of a piece of data) and exact `decimals` on `number` (ADR 0003). _Phase 3:_ `url`, `email` and `location`, and `filterable` fields with an index and public filters (ADR 0032).
- **Two databases** _(phase 1)_: SQLite and Postgres are both supported from phase 1; only `@coreleaf/db` knows the dialect (ADR 0006).
- **Migrations** _(phase 1)_: core tables use migrations generated by drizzle-kit; collection and singleton tables use DDL generated by the CMS from their definitions, with additive changes applied automatically and destructive ones only after confirmation and a snapshot (ADR 0007). Field names are camelCase in code and snake_case in the database.
- **`required`** _(phase 1)_: columns are nullable; drafts save without checking `required`, publishing checks it. A new required field leaves existing published entries published but incomplete, unless its default is backfilled (ADR 0007).
- **Users and roles** _(phase 1)_: Better Auth authenticates; roles (`admin`, `editor`, `author`, `contributor`) are sets of capabilities checked by the core on every operation, and plugins can register capabilities (ADR 0009). There is no email yet: a password chosen by someone else (an admin) must be changed at the next sign-in, and until then the API allows only that change and signing out (ADR 0014). Deleting a user gives their content to another author, editor or admin; nobody deletes their own account or removes their own admin role.

Related ADRs: [0003 Data model](adr/0003-entries-table-plus-one-table-per-collection.md), [0006 SQLite and Postgres](adr/0006-sqlite-and-postgres-from-the-start.md), [0007 Migrations](adr/0007-migrations-for-core-and-collection-tables.md), [0009 Roles](adr/0009-roles-as-sets-of-capabilities.md), [0014 Authentication](adr/0014-authentication-with-better-auth.md), [0015 Media](adr/0015-media-storage-and-deletion.md), [0016 Routes](adr/0016-routes-and-permalinks.md).

### Editor

- The document is stored as a ProseMirror-compatible JSON tree (`type`, `attrs`, `content`, `marks`), validated against a schema on the server.
- **Level 1, content:** rich text with embedded blocks and `/` to insert.
- **Level 2, composition:** page sections (hero, features, CTA) with defined fields, not a free-form canvas.
- Blocks choose theme variants and tokens, never arbitrary CSS.
- Each block registers three pieces: attrs schema, edit component and render component.

- **Phase 2:** Tiptap in `@coreleaf/editor`, built from the content registry of `@coreleaf/schema`, so the editor and the server share one set of nodes and marks. Embeds store an allowlisted URL, never HTML, and pasted content is normalized to the registry.

Related ADRs: [0002 Content document](adr/0002-prosemirror-compatible-content-document.md), [0022 Editor and content registry](adr/0022-editor-and-content-registry.md).

### Admin _(phase 2)_

- A single-page app built ahead of time and served by the core under `/admin`, with the same cookie session as the API, a strict Content-Security-Policy and `frame-ancestors 'none'`.
- Components in `@coreleaf/admin-ui` (shadcn/ui on Radix), styled with CSS variable tokens. Plugins use these components and tokens, never Tailwind.
- Text in a typed catalog on `Intl`, in English and Spanish; plugins register their own messages.
- The API's request and response schemas live in `@coreleaf/sdk`, shared by the server and the admin. The inputs of the services, which some routes take as bodies, live in `@coreleaf/schema`, which knows nothing about HTTP; the core never depends on the SDK. Each route is a contract there, as data; the server adds only access and the handler, and a test checks that contracts and routes match in both directions.
- A web installer protected by a one-time setup token.
- Settings are edited from the admin unless `cms.config.ts` sets them; secrets entered there are encrypted with AES-256-GCM, with a key from `CMS_ENCRYPTION_KEY` or a key file generated at install.
- The shell (the redesign of 2026-12-21): a sidebar in groups (Dashboard; Content: the collections the user edits, singletons, Media; Manage: taxonomies, Menus and the plugins' pages; Admin: Structure, Users, Plugins, Appearance, Settings), collapsible to a rail and a drawer below 1024 px; a top bar with breadcrumbs, View site, the theme (system, light or dark, applied before the first paint) and the account menu; one page header pattern. Lists are tables in a card with a "…" menu per row; short forms open in a dialog, users and terms in a side panel; Settings is an index of rows, each section a page of its own. Old addresses redirect to their screen's new one.
- Sections, each shown by a capability: Content (entries, singletons, terms), Media, Structure (collections, singletons and taxonomies created from the admin, with their dry run read as plain lines), Users, and Settings. Settings has its own sections, each with its address and capability: the site's settings and secrets, Config files (drift, export, import reviewed and applied by its plan) and System (plugins switched off by the hooks' circuit breaker, with errors shown as plain text without stacks).

Related ADRs: [0010 Config files](adr/0010-config-as-versionable-files.md), [0018 Admin](adr/0018-admin-single-page-app.md), [0019 Components and tokens](adr/0019-admin-components-and-tokens.md), [0020 Translations](adr/0020-admin-translations.md), [0021 API contract](adr/0021-api-contract-in-the-sdk.md), [0024 Installer](adr/0024-web-installer.md), [0025 Settings and secrets](adr/0025-settings-and-encrypted-secrets.md).

### Plugin system

- **Manifest:** name, version, compatibility range with the core, permissions (`content:read`, `media:write`, `http:fetch`) and entry.
- **Lifecycle:** install → activate → deactivate → uninstall, with their own migrations.
- **Extension points:** collections, fields, blocks, admin pages and slots, API routes, jobs, templates and typed hooks (actions and filters).
- **Shape:** `definePlugin()`, which receives and transforms the site config.
- **Fault isolation:** a hook that throws is logged, the plugin is deactivated and the site stays up. Hooks are typed actions and filters with a timeout and an `AbortSignal`. A single failure only skips the handler; a circuit breaker deactivates the plugin after repeated failures (5 in 10 minutes by default). A handler can reject an operation on purpose without it counting as a failure. A timeout stops waiting but cannot stop in-process code: real isolation only comes with the sandbox (ADR 0008).
- **Two trust levels:** plugins installed by the developer run in the same process; marketplace plugins run in a sandbox (phase 7) and only talk to a host API that validates permissions.
- **Permission-scoped context** _(added in ADR 0004)_: even in-process, each plugin receives a context with only the core APIs its manifest authorizes. It does not block direct access to Node (only the sandbox does), but it enforces permissions on every CMS API.
- **New permissions need approval** _(added in ADR 0004)_: an update that requests new permissions is not activated until an admin approves it.
- **Mail through the core** _(added in ADR 0059)_: `mail` in `cms.config.ts` sets one SMTP server (TLS required, certificates checked); a plugin with `mail:send` queues a closed message (bare recipients, a one-line subject, plain text, an optional reply-to) from the site's address, delivered by a job of the core with retries, limited per plugin and hour, and deleted once delivered or at most 7 days later.
- **Bundled plugins' new permissions come with the core** _(amended in ADR 0045)_: at boot, an active bundled plugin's new permissions are approved, since updating the core is the administrator's act, with a System notice until its next version; uploaded plugins still wait for an approval. The forms plugin emails each submission to the addresses its form lists (ADR 0059), and Settings › Email shows the mail server read-only with a test message.

- **Phase 4 decisions** _(2026-12-13)_:
  - a static `plugin.json`, safe boot and `CMS_SAFE_MODE=1` (ADR 0033);
  - a closed permission vocabulary, with collections and `http:fetch` hosts (ADR 0034);
  - declarative plugin tables `cms_p_<plugin>_` through the collections' planner, with no raw SQL (ADR 0035);
  - blocks with an attrs schema, an edit component and a render component (ADR 0036);
  - admin code precompiled and shared through an import map (ADR 0037);
  - extension points (ADR 0038), settings and secrets declared in `plugin.json` and stored with the site's settings (ADR 0039, amended in steps 3c and 5c-3), network safety: SSRF-checked outgoing requests pinned to the checked address, and webhooks with HMAC and replay protection (ADR 0040, amended in step 3f), scheduled jobs with leases, a concurrency limit, a timeout per attempt and a dead state with "Retry" in System (ADR 0041, amended in step 3e);
  - the visitor-dependent cache (ADR 0042) and internal fields (ADR 0043);
  - installing, updating and rolling back scoped to the plugin, without a restart (ADR 0044);
  - posts, pages, SEO and forms as bundled plugins (ADR 0045), and with them sections and the map, whose island bundles Leaflet and whose tile provider's origin enters only the CSP of the pages that show it (`render:csp`, ADR 0049);
  - for forms (step 5d-1): public forms whose fields are the plugin's data, checked only after the core's checks, and the core's page for a plain form it refuses (ADR 0040); `http:fetch` to the host of a setting, over `https:` only (ADR 0034); a plugin's own capabilities, held by the admin while it runs (ADR 0009); routes that stream a file to download (ADR 0038);
  - for forms (step 5d-2): orders, keyset pages, counts and ranges on a plugin's tables (ADR 0035); `links.entryPath`, an entry's public path without a permission (ADR 0034); a secret a plugin makes and stores encrypted (ADR 0039); a route's own 404 and 409, and `no-store` on every plugin route (ADR 0038); a dropped submission answered as the accepted one, and counted in System (ADR 0040). The bundled `@coreleaf/plugin-forms` uses them all, and is the first plugin with admin pages: React modules built with Vite, styled against the tokens with React's `style` property (ADR 0019), importing only what the admin's import map shares (ADR 0045). Its form block is an island that sends with `fetch` and reads the core's answers (ADR 0040), with no kit in its bundle (ADR 0029); without JavaScript it is a plain form.

Related ADRs: [0004 Plugins](adr/0004-plugins-with-declared-permissions-and-two-trust-levels.md), [0033 Plugin package](adr/0033-plugin-package-manifest-and-lifecycle.md), [0034 Permissions](adr/0034-plugin-permissions-and-scoped-context.md), [0035 Plugin tables](adr/0035-declarative-plugin-tables-and-migrations.md), [0036 Blocks](adr/0036-blocks-and-sections.md), [0037 Admin code](adr/0037-plugin-admin-code-without-a-server-build.md), [0038 Extension points](adr/0038-plugin-extension-points.md), [0039 Settings and secrets](adr/0039-plugin-settings-and-secrets.md), [0040 Network safety](adr/0040-network-safety-for-plugins.md), [0041 Jobs](adr/0041-scheduled-jobs.md), [0042 Visitor-dependent cache](adr/0042-visitor-dependent-page-cache.md), [0043 Internal fields](adr/0043-internal-fields.md), [0044 Install and rollback](adr/0044-installing-updating-and-rolling-back-plugins-and-themes.md), [0045 Bundled plugins](adr/0045-bundled-plugins-and-upgrading-existing-sites.md), [0049 Plugin blocks that widen the CSP](adr/0049-plugin-blocks-that-widen-the-page-csp.md).

### Render and themes

- **SSR with JSX** in the core, with Preact and `preact-render-to-string`, for the core's nodes and plugins' blocks; rendering is synchronous, and `@coreleaf/render` depends only on `@coreleaf/schema`, `preact` and `liquidjs`, the theme engine (ADR 0005, amended in phase 3 and for ADR 0058).
- **Themes in Liquid** (ADR 0058): a theme is files (Liquid templates, parts, translations, a stylesheet, islands' scripts and a static `theme.json`), with nothing to build and no code run on the server. The engine has a fixed configuration: everything escaped but the core's safe HTML, no `include`, no `raw`, templates from memory, and limits on parsing, rendering and memory. A template declares its queries in a `{% data %}` block in strict JSON, checked when the theme is installed (ADR 0027, amended). The available themes are the base theme, those listed in `cms.config.ts` (a folder needs only `theme.json` with its name and version; in development its changes show at the next request) and the uploaded ones; the active one is the setting `theme.active`, whose default is `defaultTheme` in `cms.config.ts` or the base theme, and a chosen theme that is no longer on the site gives way to that default (ADR 0064); a theme that does not compile falls back to the base theme, and a template that fails gives the theme's `500.liquid` or the core's 500 (ADR 0026, amended). Uploading, updating and rolling back a theme need no restart (ADR 0044, amended). A theme declares settings in `theme.json`, which the admin edits in Appearance › Theme settings and a template reads as `settings.<name>`; the site's logo and social links are the site's, core settings every theme reads as `site.logo` and `site.social` (ADR 0058, amended).
- **WordPress-style template hierarchy**, without slug-bound templates: named templates per collection, stored per entry, cover per-page layouts. Each block brings its render and the theme can override it. _Phase 4:_ the core names no collection: a definition declares the roles `frontPage` and `index` (at most one served) and its `templates`, and Reading, the feed and the hierarchy follow them (ADR 0046).
- **Public pipeline** _(phase 3)_: one routes table for entries, collection archives and terms, with one conflict check; 301 for a trailing slash, `?page=1` and the slug history; templates receive data from a closed vocabulary of queries, run with the visitor's access, in the public API's shape; absolute URLs always from `CMS_BASE_URL`; the title, canonical URL, sitemap, RSS and a preview of unsaved values (ADR 0027). The description and Open Graph are the bundled `seo` plugin's, which another SEO plugin can replace (ADR 0048).
- **Full-page cache with tag-based invalidation:** publishing an entry invalidates only the pages that show it. _Phase 3:_ in memory, bounded in bytes; only anonymous 200 answers without cookies; a key of locale, path and the parameters the render reads; invalidation after the commit with generation counters, and single-flight (ADR 0028).
- **Islands:** HTML without JS by default; only blocks that declare it are hydrated with Preact, sharing one runtime through an import map whose hash is in the CSP. A Liquid theme's islands (`{% island %}`, ADR 0058) are plain ES modules the loader mounts over HTML that already works: a page whose islands are all its theme's loads no Preact (ADR 0029, amended).
- **Per-block assets:** a block's CSS and JS are included only where it appears, served under `/assets/` with content hashes. The public site has a strict CSP without nonces nor inline styles (ADR 0029). A plugin block with `render:csp` may add origins to `img-src` and `connect-src`, from its plugin's settings, only on the pages that render it (ADR 0049).
- **Theme tokens** (colors, typography, spacing) editable from the admin, validated by a strict grammar per kind (hex or `oklch()`, lengths with allowed units, fonts the theme declares), served as an external stylesheet (ADR 0030).
- **Menus** _(phase 3)_: their own tables, items that follow their entry's route, locations declared by the theme (ADR 0031).
- **Public filters** _(phase 3)_: supported first-level fields opt in with `filterable`; migrations maintain their indexes. The API and templates share validated filters, the base theme uses a plain HTML `<Filters>` form, and only normalized declared values enter the page cache. Mixed-collection term archives ignore collection-specific filters (ADR 0032).
- **Responsive images** _(phase 3)_: variants of fixed widths generated on upload, never on demand (ADR 0023, amended).

Related ADRs: [0005 SSR with JSX](adr/0005-ssr-with-jsx-without-server-build.md), [0026 Theme package](adr/0026-theme-package-and-static-manifest.md), [0027 Render pipeline](adr/0027-public-render-pipeline.md), [0028 Page cache](adr/0028-page-cache.md), [0029 Assets, islands and CSP](adr/0029-public-assets-islands-and-csp.md), [0030 Tokens](adr/0030-theme-tokens.md), [0031 Menus](adr/0031-menus.md), [0032 Fields and public filters](adr/0032-url-email-location-fields-and-filters.md), [0049 Plugin blocks that widen the CSP](adr/0049-plugin-blocks-that-widen-the-page-csp.md).

### Operations

- Behind proxies _(phase 5)_: nobody may tell the client's address by default; `server.trustedProxies` in `cms.config.ts` trusts a local Cloudflare Tunnel on loopback (`CF-Connecting-IP`; the server then listens on loopback only), or the site's own proxies as CIDRs (`X-Forwarded-For`, read from the right), such as Caddy in front of an origin exposed to Cloudflare. Rate limits count IPv6 by its /64 (ADR 0053).
- HTTPS from the base URL _(phase 5)_: `Secure` cookies and HSTS (a year, without `includeSubDomains`, never on localhost) when `CMS_BASE_URL` is `https:`; `GET /api/health` answers 200 while the database answers a `SELECT 1` within two seconds, 503 otherwise, with nothing about the site (ADR 0054).
- Logs _(phase 5)_: JSON lines on stdout in production, readable lines in development, the level from `CMS_LOG_LEVEL`; secrets, cookies, credentials and bodies redacted by the logger; one line per request (method, path without its query, status, duration, the address truncated to /24 or /48 unless `CMS_LOG_FULL_IP=1`), `/assets/` and `/media/` only when they fail (ADR 0055).
- Automatic snapshot before every core, plugin or theme update, with one-click rollback. _(Phase 5:)_ a core update with migrations pending copies a SQLite database into `<data folder>/backups/` first (`VACUUM INTO`, mode 600, the three most recent kept); no room or a failed copy stops the start, and nothing is migrated without it. The log and System say where; Postgres is backed up with `pg_dump` (ADR 0056).
- **Backups and restore** _(added in ADR 0060)_: `cms backup` writes a `.tar.gz` any `tar` opens: the SQLite database (copied with `VACUUM INTO` in a worker), the uploaded plugins and themes, the local media, and the bucket's only when asked, with the config for reference; never the encryption key, whose id the manifest records. Mode 600, written under a temporary name, `manifest.json` first and `checksums.json` last. `cms restore` puts it on an empty, stopped site; scheduled backups go to a private bucket of their own. A restored site shows the copies of destructive migrations, which are not in a backup, as not available.
- _(Phase 5:)_ memory for a 1 GB server: images are processed one at a time with libvips' cache off (ADR 0023); measured with `scripts/measure-memory.ts`: 237 MiB at rest, 280 MiB serving pages, 472 MiB at the peak of four large photo uploads at a time. The page cache stays bounded at 64 MiB by default (ADR 0028).
- _(Phase 5:)_ deployment: `deploy/` holds the systemd unit, the environment's example, the production configs (tunnel, Caddy, Docker) and the guide's steps as `deploy/steps.sh`; `cli config check` validates the environment and `cms.config.ts` without the database; a workflow runs the guide's steps in a clean Debian container (ADR 0057).
- Safe mode: boots without third-party plugins if the site does not respond.
- Config and schemas are exported to files to move from staging to production via git: `cms.config.ts` for what is defined in code, JSON files in `config/` for what is created from the admin, with a stable key order. Secrets are exported as references to environment variables, and the CMS reports drift between the database and the last export or import (ADR 0010). An import is planned, then applied by its plan hash, after a snapshot of the database; from the admin or with `cms config import`.

### Distribution

_(Phase 5, ADR 0061.)_ The CMS and the site are apart:

- **The site's folder** (`CMS_SITE_DIR`, the current directory by default) holds only what is the site's: `cms.config.ts`, `.env`, the exported config, the data by default, and its own themes and plugins. Every relative path, in the environment and in `cms.config.ts`, starts from it; the server and the CLI read its `.env` under the environment's own variables. `cms.config.ts` needs no `node_modules`: the module hook of uploaded packages (ADR 0044) gives the site's own files the server's copies of the shared names, with the same closed list, and never covers the CMS's own folder. `pnpm dev` uses `sites/dev`, the same way.
- **The CMS never writes in its own folder**, so it can be read-only.
- **A release archive per platform**, built in CI with `pnpm deploy --prod`: the server, the CLI, the admin's build, the bundled plugins and the base theme, compiled, with their production dependencies and licenses, a `SHA256SUMS` next to it, and no Node. Checked against a list of what may be in it. Private while the repository is.
- **Installed in `/opt/cms/releases/<version>/`** behind a link `/opt/cms/current`, the site in `/srv/cms` and its data in `/var/lib/cms`. Updating moves the link after `cms config check`; rolling back moves it back and, after a migration, restores the copy taken before migrating.
- Later, when the repository opens: a Docker image from the same archive, `npm create coreleaf`, and updates from the admin with signed archives.

### Importers

- **WordPress content:** posts, pages, media, taxonomies and users; block-based `post_content` is converted to the JSON document.
- **WordPress block themes:** `theme.json` to tokens, templates and patterns to sections, and the 20–30 most used core blocks. Everything else is flagged for manual review.

## Stack

Strict TypeScript end to end: a single Zod schema types the DB, API, admin, editor and render.

| Layer             | Technology                                         | Why                                                                                                                                                                                   |
| ----------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime           | Node 24 LTS (Bun optional in dev)                  | Stable, compatible with the whole ecosystem                                                                                                                                           |
| HTTP / API        | Hono                                               | Lightweight, typed, runs on Node, Bun and edge unchanged                                                                                                                              |
| Schemas           | Zod                                                | Validation, types and OpenAPI from a single definition (OpenAPI generated in phase 6 from the route registry built in phase 1)                                                        |
| Database          | SQLite (`node:sqlite`) and Postgres (`postgres`)   | SQLite for one-click install; Postgres to scale; both from phase 1                                                                                                                    |
| ORM / migrations  | Drizzle ORM + drizzle-kit                          | Typed, explicit SQL; drizzle-kit for core tables, CMS-generated DDL for collections                                                                                                   |
| Auth              | Better Auth                                        | Sessions and OAuth without depending on a SaaS; roles and capabilities live in the core                                                                                               |
| Jobs              | pg-boss (Postgres) or a SQLite queue               | No mandatory Redis dependency                                                                                                                                                         |
| Media             | S3-compatible storage + sharp (optional, ADR 0023) | Optimized images; local or cloud                                                                                                                                                      |
| Mail              | SMTP through nodemailer (ADR 0059)                 | One transport, TLS required; plugins send through the core with `mail:send`                                                                                                           |
| Admin             | React + Vite + TanStack Router/Query               | SPA served by the core; forms generated from the schema                                                                                                                               |
| Editor            | Tiptap (ProseMirror)                               | Strict schema, custom blocks, collaboration with Yjs                                                                                                                                  |
| Render            | Preact render-to-string (ADR 0005, amended)        | Fast, typed SSR, no build on the server                                                                                                                                               |
| Interactivity     | Preact (islands)                                   | ~4 KB, only where a block declares it                                                                                                                                                 |
| Hooks             | hookable (UnJS)                                    | Lightweight typed async hooks                                                                                                                                                         |
| Sandbox (phase 7) | Extism (WASM) or isolated-vm                       | Third-party plugins without direct system access                                                                                                                                      |
| Monorepo          | pnpm workspaces + Turborepo                        | Incremental builds and caching                                                                                                                                                        |
| Lint / format     | Biome                                              | A single, fast tool                                                                                                                                                                   |
| Tests             | Vitest + Playwright                                | Unit and E2E for the admin and the site                                                                                                                                               |
| Versioning        | Changesets                                         | Per-package semver, automatic changelogs                                                                                                                                              |
| CI                | GitHub Actions                                     | Lint, typecheck, tests and build on every PR                                                                                                                                          |
| Documentation     | Astro + Starlight (ADR 0050)                       | A local reference for now, in the monorepo; never served by the CMS. The reference is generated from the sources and checked by `pnpm lint`; guides' samples are read from real files |

Additions approved during implementation (not in the original table): `@hono/node-server` (Node adapter for Hono), `semver` (version and range validation in manifests), `postgres` (Postgres driver) and `prosemirror-model` (content expressions shared by the editor and the server, ADR 0002). TypeScript is pinned to version 7.
