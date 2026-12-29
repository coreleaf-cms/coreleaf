# 0005. SSR rendering with JSX and no build step on the server

- Status: Accepted
- Date: 2026-12-04
- Amended: 2026-12-07 (phase 3: the JSX runtime is Preact)

## Context

WordPress themes are PHP templates resolved through a template hierarchy (`single-post.php` → `single.php` → `index.php`). This is flexible and lets anyone install a theme without tooling, but templates mix logic and markup without types, and themes end up owning content markup.

We want server-side rendering with typed, composable templates, a template hierarchy, and themes installable from the admin. Requiring a bundler or a build step on the production server would make installing or updating a theme fragile, which is one of the WordPress problems we want to fix.

## Decision

- Pages are rendered **on the server (SSR)** to HTML by `@coreleaf/render`, which also implements the template hierarchy and caching.
- Templates are written as **JSX components** that receive typed data (the entry, its collection, site settings and theme tokens) and return HTML. Rich content is rendered from the JSON document (ADR 0002) by components registered per node type.
- **Themes are precompiled packages.** The JSX transform happens when the theme is built by its author, not on the server. Installing a theme means uploading and activating it.
- **The server never runs a build step**: no bundler and no compilation on install or update.
- Templates are pure with respect to data: data loading happens in the core, not in templates.

## Consequences

- Themes get types and component composition instead of string templates.
- Installing or updating a theme cannot fail because of a build, and does not need build tooling on the server.
- Theme authors need a build step on their side to compile JSX; the theme tooling must make this simple.
- Interactive client-side features in themes (islands, hydration) are out of scope for this decision.

## Open decision

~~The JSX runtime is still open: **Hono JSX** or **Preact `render-to-string`**. It will be decided in phase 3, when `@coreleaf/render` is built.~~ Decided on 2026-12-07: Preact (amendment below).

## Amendment (2026-12-07, phase 3)

### Decision

- The JSX runtime is **Preact**, with `preact-render-to-string` on the server. Islands hydrate with Preact (architecture), so an island is the same component on the server and in the browser. Hono JSX is not used for the public site.
- `preact` and `preact-render-to-string` are pinned to exact versions that pass pnpm's minimum release age policy. The lockfile holds one copy of `preact`, checked by `scripts/check-boundaries.ts` like `prosemirror-model` (ADR 0022).
- A theme declares `preact` as a `peerDependency`; the core refuses at boot a theme whose range does not include its own `preact`, naming the field (ADR 0026).
- Rendering is **synchronous**: templates are never async components. Their data is loaded before the render starts (ADR 0027).
- `@coreleaf/render` depends only on `@coreleaf/schema` and `preact` (with `preact-render-to-string`, part of the same runtime); it never imports `@coreleaf/db`, `@coreleaf/core` or the server. A boundaries test and `scripts/check-boundaries.ts` check it.
- Versions installed in task 1: `preact` 11.2.0 and `preact-render-to-string` 6.8.3, both stable and within the release age policy. Preact 11 needs `preact-render-to-string` 6.8.2 or later.
- `@coreleaf/render` builds its trees with `h()`, not JSX: in development Node runs its TypeScript by type stripping, which does not handle `.tsx` files. Biome's `noDangerouslySetInnerHtml` sees only JSX, so `scripts/check-boundaries.ts` also refuses the word `dangerouslySetInnerHTML` in the render's and the themes' sources.

### Preact 11 and islands

Checked against Preact's upgrade guide for version 11; recorded now so task 6 starts from it:

- **Modules:** Preact 11 ships only ES modules (`.mjs`); the CommonJS and UMD builds are gone. The islands' import map points `preact`, `preact/hooks` and `preact/jsx-runtime` at those modules (ADR 0029); nothing needs a CommonJS wrapper.
- **No `replaceNode`:** `render()` lost its third argument. Each island is hydrated with `hydrate()` into its own wrapper element, which the server renders around it; an island never hydrates a part of a larger container.
- **Hydration:** a suspending boundary may now render zero or several DOM nodes. Islands are synchronous components with their props in the page (ADR 0029), so this changes nothing for them.
- **`style`:** Preact 11 no longer adds `px` to numeric style values in the browser, while `preact-render-to-string` still does, so the two would differ. The public site never sets `style` (CSP `style-src 'self'`, ADR 0029), so this cannot cause a hydration mismatch.
- **Theme authors:** `defaultProps` and `forwardRef` belong to `preact/compat`, which themes do not use; refs reach function components as a prop; the `JSX` namespace keeps only what TypeScript needs, and the attribute types are imported from `preact` (`import type { ButtonHTMLAttributes } from "preact"`). The guide for theme authors (task 2) says so.

### Consequences

- Theme authors write Preact components and compile them with Preact's JSX (`jsxImportSource: "preact"`).
- One runtime serves the server render and the islands; it ships to the browser only on pages with islands (ADR 0029).

## Amendment (2026-12-21, ADR 0058, Liquid themes step 1a)

- `@coreleaf/render` also depends on **`liquidjs`**, the theme engine of ADR 0058, at an exact version (10.31.0, within the release age policy; 10.31.1 was a day old). It depends on and imports only `@coreleaf/schema`, `preact` (with `preact-render-to-string`) and `liquidjs`; `scripts/check-boundaries.ts` checks it, and that the lockfile holds one copy of `liquidjs`.
- **The review of `liquidjs` 10.31.0:** MIT, one runtime dependency, `commander`, which only its command line (`bin/liquid.js`) uses: the library imports nothing but Node's `crypto`, `fs`, `path` and `stream`, and with the `templates` option it reads its files from that map (`MapFS`), never the disk. No `eval` nor `new Function`. Only its `raw` filter is flagged to skip the output's escaping. `commander` is installed with it but never imported by a package of the core: `scripts/check-boundaries.ts` refuses it.
- The rest of this ADR's decisions on templates are superseded for themes by ADR 0058, and amended with its step 1g.

## Amendment (2026-12-22, ADR 0058, Liquid themes step 1g)

- **Themes are no longer written in JSX.** `defineTheme`, `defineTemplate` and `defineLayout` are gone from `@coreleaf/plugin-kit`, with the module a theme's `entry` named: a theme is Liquid files ([ADR 0058](0058-liquid-templates-as-the-theme-format.md)), and `theme.json` refuses an `entry`.
- **What stays in JSX:** plugins' blocks render with Preact on the server and hydrate as islands in the browser, as this ADR decided; `defineIsland` stays in the kit for them. `@coreleaf/render` keeps Preact for those blocks and for the core's own nodes.
- Node's type stripping still runs the core's and the plugins' TypeScript without a build; a theme has nothing to build at all.
