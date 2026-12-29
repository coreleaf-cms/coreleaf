# 0037. Plugin admin code without a server build

- Status: Accepted
- Date: 2026-12-13

## Context

The admin is a single-page app built with Vite (ADR 0018) and served as files. Plugins add admin pages, slots and block edit components (Tiptap node views), all React. CoreLeaf installs plugins from the admin with no build and no terminal, so the server cannot rebuild the admin when a plugin is added. If each plugin bundled its own React or Tiptap, a page would load several copies, which breaks hooks and context and multiplies the bytes. The admin's initial bundle has a budget of 195.3 KB gzip. Theme islands already solve the same problem for the public site with an import map (ADR 0029).

## Decision

- A plugin's admin pages, slots and block edit components arrive **precompiled as ES modules**, declared in `plugin.json` with their paths in the package. The server serves them like theme assets: from a map built at activation, with hashed URLs, `nosniff` and an immutable cache.
- The admin shares one copy each of **React, ReactDOM, `@coreleaf/admin-ui` and Tiptap/ProseMirror** through an **import map**.
  - Plugin modules import these by their bare names.
  - A plugin whose files bring their own copy of a shared library is refused at install, by a static check of its modules.
- The import map is inline, and its hash goes in the admin's Content-Security-Policy, as the public import map does (ADR 0029).
- Everything a plugin adds loads **lazily**, when its page, slot or block is first needed. The admin's initial budget does not change, and a test keeps it.
- `@coreleaf/admin-ui` is the shared contract for components, tokens and translations (ADRs 0019 and 0020). Plugins use it, never Tailwind; their messages are registered through it.

## Amendment (2026-12-15, phase 4 step 3j)

The owner's decisions:

- **Shared:** `react`, `react/jsx-runtime`, `react-dom` and `@coreleaf/admin-ui`, one copy each. `react-dom/client` is not shared: `@coreleaf/admin-ui` does not use it, and a plugin never makes a root. **Tiptap is not in the import map** until an extension point needs it, with an ADR: no extension point of phase 4 uses it (block editors are React forms).
- **Facades.** The admin's build emits one chunk per shared name that re-exports the admin's own copy, never preloaded; the import map in `index.html` points at them. A CommonJS library's names are read from the library in Node at build time; a check after the build (`scripts/shared-modules-check.ts`) compares each facade's exports with the library's production exports, so a new export fails the build and not a plugin. In development the map points at the facades Vite serves, which import the same optimized dependencies as the admin, with their `?v=` hash.
- **Copies of their own.** A plugin's admin modules may import only the shared names and its own listed modules. A fingerprint check of React's and ReactDOM's internals in its files refuses an embedded copy, with the file, line and column and what to do ("mark react as external"). It is a safety net, not a guarantee: code written to avoid it passes. ProseMirror's fingerprints join when Tiptap joins the import map; until then a plugin may bundle its own Tiptap for its page without clashing with anything.
- **One permission,** `admin:ui` (renamed from `admin:pages`, which no plugin used): pages, slots and block editors. Its text: "Adds screens and panels to the admin, which run with your session".
- **Not a sandbox.** A plugin's admin code runs in the admin's origin with the administrator's cookie. The `api` client it receives is a convenience for its own routes, not a limit: the code can call any API the administrator can.
- **The budget.** The admin's boot is measured as everything the browser downloads before the first render, transitively. The facades cost 1.5 KB of it (common chunks and `@coreleaf/admin-ui`'s exports, the same code); the budget went from 195.3 to 197.0 KB with a recorded decision. From now on, **everything new in the admin loads lazily by default**: a plan that puts something in the boot justifies its bytes. Plugin links in the sidebar load with a dynamic import after the first render.

## Amendment (2026-12-15, phase 4 step 3j-2): slots and block editors

- **Slots.** `entry.sidebar` (a panel beside the entry's form, read-only: the collection and the entry as the REST API gives it, or null before it is saved; `collections` narrows it), `dashboard` and `plugin.settings` (a section of the plugin's settings dialog, which opens for it even without declared settings). Each module loads when first shown, inside its own boundary: one that fails shows a notice, and the rest of the screen goes on.
- **Block editors.** A component `{ block, attrs, onChange, issues, locale, plugin, api }` in place of the generated form. It works on the same form state: what it changes is checked as the generated form checks it, and the issues come back by attr name. If its module fails to load or throws, the generated form takes its place, with what the editor left: the user can always edit the attrs.
- **The boot.** The sidebar's links and the dashboard's panels are one chunk, imported after the first render, and the admin's build gives that import no preload list (`build.modulePreload.resolveDependencies`): the list is boot bytes for code that is never on the first render's path. The boot measures 196 983 bytes of the 197 000 budget.

## Consequences

- Plugin authors build their admin code on their side, as theme authors do. The guide documents the externals and the import map's names.
- A major version of React or Tiptap in the admin is a breaking change for plugins, and is announced through `engines.cms`.
- A plugin cannot break the admin's first paint: its code only loads when used.
- The core's own plugin screens follow the same rule (phase 4 step 1e): the route contracts of an area the first screen never uses live outside `api` (`pluginsApi` of `@coreleaf/sdk`; `API_ROUTES` still lists them for the server), their texts are a message namespace of their own, and both load with the screens that use them. Later areas of this phase (jobs, forms, plugin pages) do the same.
