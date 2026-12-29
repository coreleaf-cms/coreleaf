# 0045. Bundled plugins and upgrading existing sites

- Status: Accepted
- Date: 2026-12-13

## Context

Principle 3 of the architecture: a minimal core with no private APIs, where posts and pages are built with the same API as any plugin. The exit criterion of phase 4 is that every core feature fits in the public API. Posts, pages, SEO and forms are rewritten as plugins for real, not shown to be possible, and this ADR fixes which can be turned off. Sites created in phases 1–3 already have posts, pages, their routes and their content.

## Decision

- **Bundled plugins:** `pages`, `posts`, `seo` and `forms` ship with the core, are active by default, and use only the public API. `scripts/check-boundaries.ts` checks that they import only public entry points, and that the core imports nothing from them.
- **`pages` is required:** it cannot be deactivated, because the front page and the routes depend on it.
- **`posts`, `seo` and `forms` can be deactivated:**
  - a dry run first shows the URLs that are lost;
  - their content is kept;
  - reactivating restores their URLs.
- **When a rewrite needs something the API does not give, that is a finding:** the need is added to the public API with an ADR, never through a private shortcut.
- **Upgrade of existing sites:**
  - a site created in phase 3 keeps its data and its URLs;
  - the definitions of `posts` and `pages` become owned by their plugins with the same slugs, tables and routes, so no data moves;
  - a test upgrades a phase 3 database and checks entries, URLs, menus and settings.
- `CMS_SAFE_MODE=1` (ADR 0033) keeps the bundled plugins, so a site in safe mode still serves its pages.

## Consequences

- The core's own features are the first test of the plugin API, and its gaps show up during phase 4, not in third-party plugins later.
- Phase 4 grows with each gap found; each one is visible as an ADR.
- Dependencies between plugins (`requires`) are out of scope: no bundled plugin depends on another.

## Amendment (2026-12-14, phase 4 step 2d)

- **The first bundled plugin is `sections`** (hero, features, call to action; ADR 0036), ahead of the rewrites of task 5.
- **On by default, once:** at boot, a bundled plugin that the site has never recorded is installed, its permissions approved (it ships with the core), and activated. This covers new sites and sites upgraded from a version without it. Once it is recorded, what an administrator chose stays: a deactivated or uninstalled bundled plugin is not turned on again. A bundled plugin whose namespace another plugin already holds is left out, with an error in the log.
- **`scripts/check-boundaries.ts`** now checks that a bundled plugin's code imports only `@coreleaf/plugin-kit` and `preact` (its tests may import more), that it never inserts raw HTML, and that no package of the core depends on one; only the server ships them.

## Amendment (2026-12-16, phase 4 step 5a-3)

- **`@coreleaf/plugin-pages` and `@coreleaf/plugin-posts`** declare in `plugin.json` exactly the definitions the core gave pages, posts, categories and tags (a test holds them equal to the frozen definitions in `built-ins.ts`), and run no code of their own. The permalink of posts is the setting `plugin.@coreleaf/plugin-posts.permalink`, which its collection's URL pattern follows (ADR 0047).
- **Adoption:** at every boot, before the schema registry is built, a bundled plugin takes the stored definitions of the `code` origin whose slugs it declares: their source becomes `plugin` and their owner the plugin, in one transaction; tables, entries, routes, terms and menus are untouched. Only bundled plugins adopt, and only from the `code` origin; an uninstalled plugin adopts nothing. A bundled plugin not yet recorded is installed then, its permissions approved. The change from the stored definition to the declared one is planned when the plugin starts, as for any activation.
- **Required plugins:** the server names the bundled plugins the site cannot be without: `pages`. One cannot be deactivated nor uninstalled (409), a record left inactive is made active at boot, and one that cannot start, or waits for a confirmation, stops the boot with a message that says so, instead of serving a site without its pages.
- **Turned off by the config:** `cms.config.ts` gains `plugins: { disabled: [...] }`, by package name. Such a plugin is installed inactive, made inactive at boot if it was active, and cannot be activated from the admin (the admin shows why). `posts: false` is deprecated: it is read as `plugins: { disabled: ["@coreleaf/plugin-posts"] }`, with a warning at boot. A required plugin cannot be turned off.
- **Slugs:** `cms.config.ts` can no longer define `pages`, `posts`, `categories` or `tags`, posts off or not: they belong to the bundled plugins, installed or not (ADR 0044). A site that defined `categories` or `tags` with `posts: false` must rename them.
- **A change that needs confirmation at boot:** a plugin whose tables or content types need a confirmed change stays active and waits, as one waiting for new permissions does; activating it from the admin shows the change, and `CMS_CONFIRM_DESTRUCTIVE=1` (ADR 0007) applies it at the next boot. This is how a permalink locked in `cms.config.ts` moves published posts.
- **Releases never remove data unattended:** each bundled plugin with content types keeps `released-definitions.json`, the definitions of its last release, and a test refuses any step from them that removes or rewrites data (a field, a collection, a taxonomy, a URL pattern not bound to a setting). Such a change needs a migration of its own, with an ADR. The file is updated when a version is released.
- **The upgrade test** builds a phase 3 database (the core's definitions, a custom permalink, a term, a menu), boots the server on it, and checks entries, URLs, terms, menus, the permalink, and that the config export is the same but the permalink's key.

## Amendment (2026-12-20, phase 4 step 5c-3)

- **What a bundled plugin imports:** `@coreleaf/plugin-kit`, `preact` and `zod`, the names an uploaded plugin shares with the server. Its browser code (`src/client/`) may also import what its build bundles into its islands, listed by plugin in `scripts/check-boundaries.ts`: Leaflet, only for `plugins/map`, with a single version in the lockfile. Such code never reaches the server: the plugin's build turns it into a file under `dist/`, declared as an asset of its island, which imports Preact from the page's import map.
- **A bundled plugin with a build of its own** (the map's island, built with Vite, only in its `vite.config.ts`) is built before the server's tests and `dev` (`apps/server/turbo.json`), and keeps the licences of what it bundles in the built file.

## Amendment (2026-12-20, phase 4 step 5d-2)

- **`@coreleaf/plugin-forms` is bundled and on by default.** It adds two tables, a public form and two capabilities, but shows nothing and receives nothing until an admin creates a form. CI checks it as an upload (`cli check --upload plugins/forms`).

## Amendment (2026-12-20, phase 4): a bundled plugin's admin code

- **`src/admin/` of a bundled plugin is admin code (ADR 0037):** it imports only what the admin's import map shares (`react`, `react/jsx-runtime`, `react-dom`, `@coreleaf/admin-ui`) and the plugin's own files, with `import type` for its server code's types, never `zod` or `@coreleaf/plugin-kit`, which its build would bundle. `scripts/check-boundaries.ts` and a Biome override check it; the rest of the plugin still imports only `@coreleaf/plugin-kit`, preact and zod.
- **Built with Vite in the plugin's package** (`vite.config.ts`, as the map's island): its modules have fixed names in `dist/admin`, which `plugin.json` lists, and a test compares the list with the build. The plugin's tests depend on its build (`turbo.json`).

## Amendment (2026-12-22): new permissions of a bundled plugin come with the core

- **Granted with the core's update.** At boot, an active bundled plugin whose new version declares permissions its record has not approved gets them approved before it starts. Updating the core is the administrator's act, and the plugin ships with it: waiting for an approval would leave it off after the update (a contact form that stops sending). The first case is `forms` declaring `mail:send` (ADR 0059).
- **Said in System.** Each grant leaves a notice, `bundled_permissions_granted`, that names the plugin, its version and the permissions, and points to Plugins to deactivate it. It stays until the plugin's next version, until it is deactivated, or until it is uninstalled.
- **What does not change.** A deactivated bundled plugin is not granted anything: activating it asks for the approval, as before. Uploaded plugins and those of `cms.config.ts` still wait for an administrator's approval after an update (ADR 0044).
- **Tests:** the grant at boot, the notice and its life (kept on a restart, cleared by the next version and by deactivating), and a deactivated plugin that asks when activated.
