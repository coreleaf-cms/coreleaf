# 0038. Plugin extension points

- Status: Accepted
- Date: 2026-12-13
- Amended: 2026-12-13 (the owner's review: form routes under `/api/forms/`, the JSON-LD serialization, redirect rules as data)

## Context

The architecture lists the extension points: collections, fields, blocks, admin pages and slots, API routes, jobs, templates and typed hooks. The design cases of phase 4 (Commerce, Forms Pro, Memberships, SEO Pro, Backups/Staging, Bookings) need public forms, webhooks, scheduled jobs, settings and secrets per plugin, additions to the page's head, and content that varies by visitor. Each need maps to one extension point. This ADR fixes the shape of the points that have no ADR of their own.

## Decision

Every point is declared in `plugin.json`, registered by `definePlugin`, gated by a permission (ADR 0034), and stops when the plugin is deactivated.

- **Collections, singletons, taxonomies and fields:** through `defineCollection` and its siblings, with the usual plan of definition changes (ADR 0017). Their definitions are marked as owned by the plugin.
- **Typed hooks** (ADR 0008), unchanged: actions and filters with a timeout and an `AbortSignal`, the circuit breaker, and rejections that do not count as failures.
- **Admin pages, slots and block editors** (`admin:ui`, renamed from `admin:pages` on 2026-12-15):
  - pages under `/admin/plugins/<plugin>/…`, in the navigation by capability;
  - slots in named places of the core's screens (the entry sidebar, the dashboard, settings), loaded through ADR 0037.
- **API routes** (`api:routes`):
  - under `/api/plugins/<plugin>/…`, defined with the same route contract as the core (`defineRoute`, Zod for params, query, body and response);
  - the core's session, CSRF checks, body limit and capability checks apply;
  - a route declares the capability it needs.
- **Public form routes** (`forms:public`):
  - `POST` routes under `/api/forms/<plugin>/…`, a prefix the core already reserves. A new public prefix such as `/forms/` would collide with sites that already have a page at that path;
  - the site's origin (`Origin` or `Sec-Fetch-Site: same-origin`; no CSRF token, amended in step 3g), a rate limit per IP, the honeypot and the antispam hook (ADR 0040);
  - they answer with a `303` to the page the form came from (post/redirect/get) or to the form's success URL, and with JSON when the request asks for it (`Accept: application/json`). They work without JavaScript.
- **The render's head** (`render:head`): a hook that adds `meta`, `link` and JSON-LD (`<script type="application/ld+json">`) to public pages.
  - It adds elements described as data, which the core serializes and escapes. It cannot add executable scripts, and no plugin or theme writes raw HTML.
  - **JSON-LD** goes in `<script type="application/ld+json">`. Preact would escape its text (`&quot;`) and break it, as with islands' props, so the core serializes it in one audited place in `@coreleaf/render`, an exception documented in `scripts/check-boundaries.ts`:
    - `JSON.stringify`;
    - then `<`, `>` and `&` written as `\u003c`, `\u003e` and `\u0026`;
    - and U+2028 and U+2029 escaped.

    A test uses the payload `</script><script>alert(1)</script>`. A data block is not executed, so it causes no CSP violation; a Playwright test confirms it with the CSP violation detector.
  - What it adds enters the page's cache tags.
- **Redirect rules:** an SEO-style plugin adds redirects as data.
  - The pipeline resolves a request in this order: current routes, then `cms_slug_history`, then the plugins' rules.
  - A rule maps an exact source path, or a prefix, to a destination, with `301` or `302`.
  - Rules are validated when saved: external destinations go through `isSafeHref`, and cycles are refused.
  - A destination is never built from the request's query string, so there are no open redirects.
- Settings and secrets (ADR 0039), webhooks and outgoing requests (ADR 0040), jobs (ADR 0041), the visitor-dependent cache (ADR 0042), blocks (ADR 0036).

## Amendment (2026-12-14, phase 4 step 3d): API routes

- **Declared in the module**, in `definePlugin({ routes })`, each with `pluginRoute` (Zod for params, query and a JSON body; a JSON or empty response): their schemas are code, so `plugin.json` only declares the `api:routes` permission. A plugin with routes and without it is refused at activation, naming the permission. `definePlugin` checks each route: a path of lowercase segments and `:params` (a params schema required), a body only on `POST`, `PUT` and `PATCH`, one route per method and path.
- **Served under `/api/plugins/<package name>/<path>`** by one dispatcher mounted after the core's routes, reading the running plugins per request: a route works from its activation and answers 404 from its deactivation, without a restart. The core's own routes under `/api/plugins` (`install`, `approve`, `activate`, `deactivate`, `uninstall`, `snapshots`) come first, and `plugin.json` refuses `api:routes` to a plugin with one of those names.
- **The core's checks apply**: the session, the origin check of writes, the body limit and the access (`public`, `session` or a capability), then the input against its schemas, with issues located in the request (`["params", "id"]`, `["body", "text"]`).
- **The answer is always checked**, also in production: it is code the core did not write. Only what the schema declares is sent; an answer out of its schema is a 500 naming the plugin.
- **What the handler gets**: the parsed params, query and body, the user as `{ id, role }` (or `null`), and the plugin's context. Never the request, the response or the session.
- Uploads (binary bodies) and form bodies are left out for now; public forms are `forms:public` (step 3g).

## Amendment (2026-12-14, phase 4 step 3h): the render's head

- **Declared in the module**: `definePlugin({ head(page, context) })`, needing `render:head` (refused at activation without it). `page` is the path, the canonical URL, the locale, what the route shows (`kind`), and the entry's or term's id, collection or taxonomy, and slug; the plugin reads more with its own permissions.
- **The contract** is `HeadElementSchema` in `@coreleaf/schema`: `meta` by `name` or `property` (no `http-equiv`; `viewport`, `robots`, `description` and `charset` are the core's), `link` with a closed list of relations (`alternate`, `author`, `license`, `me`, `help`, `search`, `prev`, `next`, `preconnect`, `dns-prefetch`, `icon`, `apple-touch-icon`, `manifest`; never `stylesheet`, `preload` or `modulepreload`) and an `href` that passes `isSafeHref`, and `jsonLd` with a JSON value of at most 64 KB. At most 50 elements per plugin and page; no control characters.
- **Serialized** by `@coreleaf/render` after the core's own elements: meta and links by Preact, JSON-LD by `jsonLdText`, the one audited place (`JSON.stringify`, then `<`, `>`, `&`, U+2028 and U+2029 escaped), named in `scripts/check-boundaries.ts` with the import map.
- **Run when a page renders**, one plugin after another, a second each at most. A plugin that throws, times out or gives elements out of the contract adds nothing, a warning names it, and the page still renders. A page with a plugin's elements carries its tag `plugin:<name>`; every page carries `settings`, so a change of the plugin's settings empties it, and so does activating or deactivating it.
- Tests: the contract, the serialization with the payload `</script><script>alert(1)</script>` (on a page with islands too), the server with a broken and a slow plugin, and a Playwright test on the base theme's site that reads the JSON-LD back with the CSP violation detector on.

## Amendment (2026-12-14, phase 4 step 3h): redirect rules

The owner's decisions:

- **Permission and storage:** the new permission `redirects` (ADR 0034 amended), and the core's table `cms_redirects` (plugin, source, match, destination, status), written through `context.redirects` (`list`, `add`, `update`, `remove`). A rule is the plugin's data: kept while it is deactivated, not applied; counted in the dry run of uninstalling with its data, and deleted with it.
- **The contract** is `RedirectRuleInputSchema` in `@coreleaf/schema`: a source path as a URL's `pathname` gives it (no query, fragment, trailing slash, empty, `.` or `..` segment), `exact` by default or `prefix`, a destination that is a path of the site or an http(s) URL and passes `isSafeHref`, and `301` by default or `302`. A prefix takes the source and the paths under it, by whole segments, and keeps the rest of the path (`/blog/a` by `/blog → /news` goes to `/news/a`), so its destination has no query or fragment.
- **Refused when saved, each a field error with a code:** `/` as a source (the front page, and the whole site as a prefix); any source under the CMS's own prefixes (`/api`, `/admin`, `/assets`, `/media`); a source a published page, archive or term holds now (`"/x" is a published page`, `redirect_live_path`), since the routes come first and the rule would never apply; a source and match another rule has, naming its plugin (`redirect_taken`); a destination that leads back through the rules, or a prefix that grows without end (`redirect_cycle`, followed 20 hops); a rule to itself. A plugin keeps at most 10 000 rules (`redirect_limit`).
- **Shadowed:** a page published later at a rule's source takes the path. `context.redirects.list()` gives that rule `shadowed: true`, for the plugin's screen to show. A path the slug history still sends to a live page is not marked: the history answers it first.
- **Resolved from memory:** the exact rules in a map, the prefixes in another, looked up by the path and then each shorter prefix, so the longest wins; only the running plugins' rules apply. The maps load at boot and change with every write of this process: no query to the database per request. Another process sees the change at its next boot, the same limit as the page cache (ADR 0028).
- **Not exported** with the configuration in this phase: rules are a plugin's data. Moving them between sites belongs to staging (phase 5).

## Consequences

- Each design case is expressed with these points; Forms and Memberships prove it as real test plugins, the others are mapped on paper.
- The core's own features (posts, pages, SEO, forms) use the same points (ADR 0045). A gap found while rewriting them becomes a public addition with its own ADR.

## Amendment (2026-12-16, phase 4 step 5b-2)

- **A plugin declares what it writes in the head:** `plugin.json` gains `head: { meta, jsonLd, links }`, required with `render:head` and refused without it. `meta` lists names or properties, `og:*` for a family. The render leaves out, with a warning, an element whose key (`headKeyOf`: the meta's name or property, `jsonLd`, `link:<rel>`) the plugin did not declare.
- **The page a plugin's head receives carries what the page shows**, resolved by the core: see ADR 0048.
- **Two plugins that declare the same keys:** see ADR 0048. The order the plugins run no longer decides anything.

## Amendment (2026-12-20, phase 4 step 5d-1): a route that answers a file

- **`response: download(type, description)`**, `GET` only, of a type in a closed list (`DOWNLOAD_TYPES`: `text/csv` for now). The handler returns `{ name, body }`: `body` is an async iterable of text, which the core streams as the client pulls it, so a large export never sits in memory, and which it stops when the client goes away.
- **The core writes the headers:** `Content-Type` with `charset=utf-8`, `Content-Disposition: attachment` with a file name it builds (an ASCII slug of `name`, at most 60 characters, the date and the type's extension, never the plugin's raw text in a header), `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.

## Amendment (2026-12-20, phase 4 step 5d-2): a route's own errors, and no-store

- **`routeError(404 | 409, message)`** (the class `PluginRouteError`): a route answers that what it names does not exist, or that the request conflicts with its state (a stale version), and the core writes the answer as its own `not_found` or `conflict`. Any other throw is still a 500. The core reads the error by its shape, since a plugin may hold another copy of the kit.
- **Every answer of a plugin's route is `Cache-Control: no-store`:** a plugin's data is never kept by a browser or a proxy.
