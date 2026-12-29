# 0018. Admin single-page app

- Status: Accepted
- Date: 2026-12-05

## Context

Phase 2 builds the admin. The architecture fixes the stack (React, Vite, TanStack Router and TanStack Query, "SPA served by the core"), but not how it is served, how it authenticates, or how it is protected. Constraints:

- One process serves the site, the API and the admin (ADR 0001), and a one-click install runs no build on the server.
- The session is a Better Auth cookie (ADR 0014), and writes are protected by an `Origin` check (ADR 0017).
- The admin is where an administrator's session lives, so a script injected into it, or the admin framed by another site, can do anything that administrator can.

## Decision

### Build and serving

- `apps/admin` is a Vite app built ahead of time. Its build ships with the server package; the server never runs Vite in production.
- The server serves it under `/admin` (a reserved prefix, ADR 0017):
  - `/admin/assets/*` are the hashed files of the build. A path that does not exist there is a 404, never `index.html`, so a stale chunk fails clearly instead of loading HTML as a script.
  - Any other path under `/admin` returns `index.html`, and TanStack Router resolves it on the client.
- In development, Vite serves the admin and proxies `/api` and `/media` to the server. `pnpm dev` starts both.

### Lazy routes and the size budget (amended 2026-12-05, phase 2 task 4)

- Routes are lazy by default. The initial chunk holds only the shell (layout and navigation), the dashboard and the error pages (sign-in is lazy since task 6b). Every other screen is a `routes/*.lazy.tsx` file loaded with TanStack Router's `.lazy()` and `createLazyRoute`, without `@tanstack/router-plugin`. The installer, the settings, the content screens and every screen added later are lazy. A test of `router.tsx` enforces the rule.
- Loaders stay in the router, with the queries in `src/queries.ts`, so a screen's data and code load in parallel.
- Workspace packages the admin imports declare `sideEffects` (`@coreleaf/schema` and `@coreleaf/sdk`: `false`; `@coreleaf/admin-ui`: only its CSS), so unused modules leave the bundle. The plugin and theme manifests, which need `semver`, are exported from `@coreleaf/schema/manifests` and not from the main entry.
- The build fails when the initial chunk (the entry script and its static imports, gzip) is over its budget (`apps/admin/scripts/bundle-budget.ts`). The budget is the measured size plus 5 %. It is raised only with a recorded decision. Amended 2026-12-15 (phase 4 step 3j, ADR 0037): the budget counts everything the browser downloads before the first render (the entry, its modulepreloads and their static imports, transitively), and is 197.0 KB for the import map's shared modules.

### Authentication

- The admin uses the same Better Auth cookie session as the API, on the same origin. It sends no tokens of its own, and the `Origin` check of ADR 0017 applies unchanged.
- Signed-out visitors are sent to the sign-in screen. The navigation shows only what the user's capabilities allow; the server still checks every request (ADR 0009).
- Data goes through TanStack Query; conflicts (`409` with `expectedVersion`, ADR 0017) are shown to the user instead of overwriting.

### Security headers

Every response under `/admin`:

- `Content-Security-Policy`:
  - `default-src 'self'`; `script-src 'self'` with no `'unsafe-inline'` and no `'unsafe-eval'`, so the build must not inline scripts;
  - `style-src 'self' 'nonce-…'`: a style nonce for the `<style>` tags Radix's scroll lock inserts (see below); `img-src 'self' data: blob:` plus the public media base URL when one is set (ADR 0023), `connect-src 'self'`, `font-src 'self'`;
  - `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`;
  - `frame-src` lists only the embed origins of the allowed providers (`https://www.youtube-nocookie.com`, `https://player.vimeo.com`), derived from the same provider list as the embed schema (ADR 0022), so adding a provider updates both;
  - `frame-ancestors 'none'`, against clickjacking.
- `X-Frame-Options: DENY`, for browsers that ignore `frame-ancestors`.
- `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`.

Style nonce:

- Each response of `index.html` gets a new nonce: 16 random bytes from `crypto.randomBytes`, in base64. It is in the response's `style-src` and in `<meta name="csp-nonce">`, and the admin passes it to `get-nonce` before rendering, so the `<style>` tags of `react-remove-scroll` (used by Radix dialogs and menus) carry it. `index.html` is never cached, so a nonce is never reused.
- The nonce is for styles only. `script-src` stays `'self'` with no nonce, hash or other exception.
- A nonce covers `<style>` tags, not `style="…"` attributes set with `setAttribute`. React and Radix set styles through the CSSOM (`element.style`), which the policy allows. If the editor (ProseMirror, Tiptap extensions) sets style attributes, the policy blocks them; that is checked with the editor screen (task 6), and `style-src-attr` would be the narrower option before touching `style-src`.

Caching:

- `index.html`: `Cache-Control: no-cache`, so a new release is picked up on the next load.
- `/admin/assets/*`: `Cache-Control: public, max-age=31536000, immutable`, since the hash changes with the content.

The headers are tested on the built admin.

## Consequences

- The admin works in a one-click install without Node tooling on the server; changing the admin means a new release.
- Opening a lazy screen for the first time costs one more request. A screen that needs a component the shell does not use (Radix's dialog, for example) brings it in its own chunk.
- The strict policy rules out inline scripts and styles in the build and in admin components. React sets styles through the DOM, which the policy allows. Libraries that insert `<style>` tags at runtime must sign them with the nonce, as `get-nonce` does for Radix; others cannot be used.
- `get-nonce` 1.0.1 is a direct dependency of the admin (approved 2026-12-05); it was already in the tree through Radix, and there is one copy.
- The editor shows a live player for embeds, and the policy stays closed to every other frame. A provider without a known embed origin is shown as a card (ADR 0022).
- Plugin admin pages (phase 4) are loaded from the same origin and are bound by the same policy.

## Amendment (2026-12-06, phase 2 task 6b): the entry form

- **Two columns.** The main column has the title (the collection's slug source) first, then the other fields in their order. The side column has, in panels: the status with the actions (save draft, submit for review, publish…) and the trash; the URL (the entry's `route` joined to the site's URL, ADR 0016: a link when served, "Will be published at…" otherwise, computed from the title until the entry is saved) with "Edit" for the slug; the author; the parent (hierarchical collections; an existing entry moves at once, with the tree's confirmation); the existing terms of each taxonomy; and the fields marked `admin.placement: "sidebar"` (ADR 0003). The form is a container: with less than about 56rem, the side column goes after the fields.
- **Inputs.** Top-level groups of one item (SEO) are collapsible sections, closed while empty and opened by their errors; lists of items stay open, so "Add" is in sight. Multiline text is a `<textarea>`. A single image field is a thumbnail with "Choose image", which opens the library's images (the editor's dialog) until the library screen (task 7).
- Tasks 7 to 10 reuse these patterns: panels in a side column, the sticky unsaved-changes bar of the settings (ADR 0025), and `Combobox` for long lists.

## Amendment (2026-12-06, phase 2 task 6b): the shell and the Content page

- **Shell.** The side column shows the site's name (or its host when it has none) and "View site", from `GET /api/site` (ADR 0017); the navigation items carry `lucide-react` icons; the collections the user can edit are listed under "Content". The user menu shows the name, the role and the email, and "Sign out".
- **Content page.** One card per collection with its name, "New" next to it, and how many entries the user can see: the `total` of a one-item page per collection, requested in parallel, so the server counts only what the user may read. An endpoint of counts replaces it past about 15 collections (progress, future work).
- **Initial chunk.** The icons bring lucide's runtime (about 1.3 KB gzip) into the initial chunk and put it 2 KB over its budget. The analysis by package showed the user menu (Radix's dropdown with its positioning, focus and scroll code) at about 28 KB gzip of the initial chunk. The menu is now its own chunk, loaded with `React.lazy` right after the first paint (the user's name shows while it loads), and sign-in is a lazy route like the other screens. The initial chunk went from 194.8 to 168.8 KB gzip; the budget stays at 195.3 KB. The initial chunk now holds only the shell, the dashboard and the error pages.

## Amendment (2026-12-21, the admin's redesign): one language's text, and the status contracts, out of the boot

- **The admin's own text is split by language** (`src/messages/en.ts`, `src/messages/es.ts`). The boot carries none of them: `loadCoreMessages(locale)` loads the user's language's catalog before the first render, and the other is never downloaded. `registerMessages` is unchanged; English stays the keys' source, as a type.
- **The bundle's budget counts that catalog:** `scripts/bundle-budget.ts` adds the largest language catalog to the initial chunk, since nothing renders without it. The budget stays at 197,000 bytes.
- **The status contracts leave `api`:** `GET /api/system/status` and `GET /api/config/status`, with the site notices' schema, are `statusApi` in `@coreleaf/sdk` (also the subpath `@coreleaf/sdk/status`), like `pluginsApi`. `API_ROUTES` still lists them. The admin imports them when a screen asks for the status.
- **Measured:** 196,981 bytes before; 184,320 after, the catalog included (12,661 bytes less).

## Amendment (2026-12-21, the admin's redesign): the shell

- **The sidebar** replaces the side column of 2026-12-06. Dashboard, then three groups, each a list named by its heading: **Content** (the collections the user can edit, Pages and Posts first and the rest by name; the singletons; Media), **Manage** (the taxonomies, Menus and, by default, the plugins' pages) and **Admin** (Structure, Users, Plugins, Appearance, Settings). An item shows with its capability, as before; a group with no item does not show. The model is pure functions in `src/navigation.ts`, with tests. Collapsed, it is a 64 px rail of icons whose labels stay the links' names and show as tooltips on hover and on the keyboard's focus; the choice is kept in `localStorage`. Below 1024 px it is a drawer (Radix's dialog, loaded after the first paint) that traps the focus, closes with Esc or when a link is followed, and gives the focus back to its button. At the bottom, "CoreLeaf vX.Y.Z".
- **The top bar:** breadcrumbs on second-level screens (Settings › section, Collection › entry), "View site" in a new tab, the theme's toggle (system, light, dark) and the user's menu, whose button shows the initials, the name and the role and is named "Account of" with them (WCAG 2.5.3).
- **`PageHeader`** (`src/page-header.tsx`) is the admin's single page header: H1, an optional description, actions on the right, and the screens above it as breadcrumbs. It stays inside the admin; the screens adopt it as they are redesigned.
- **URLs:** Menus is its own screen at `/menus`; `/appearance/menus` redirects there. `/content` redirects to the first collection the user can edit, else to Media if they can see it, else to the dashboard. The redirects stay at least until 1.0.
- **The version:** `GET /api/me` (and the installer's answer, which signs the admin in) carries the CMS's version, for the sidebar. Signed-in only: a test checks that `/api/health`, the public pages, the admin's HTML and errors show it in no header and no body.
- **Initial chunk:** 188,977 bytes of the 197,000-byte budget (4,092 more than the previous step), the language catalog included. The logo's mark is a module of its own, so the sidebar does not carry the wordmark.
