# 0029. Public assets, islands and the public Content-Security-Policy

- Status: Accepted
- Date: 2026-12-07
- Amended: 2026-12-07 (the plan of task 1 and the plan of task 2), 2026-12-09 (task 6: islands)

## Context

The public site ships no JavaScript by default; blocks that declare it are islands hydrated with Preact, and a block's CSS and JS are included only where it appears (architecture). The server builds nothing (ADR 0005), so themes bring their files already built. These files and the pages that load them need a Content-Security-Policy as strict as the admin's (ADR 0018), without nonces, which a cached page cannot carry.

## Decision

### Where files are served

Under the reserved prefix `assets`; no new reserved prefix.

- `/assets/theme/<name>/<hash>/<path>`: the active theme's files. Only files listed in `theme.json` (ADR 0026) are served, as `/media/*` serves only media rows. `<hash>` comes from the **content** of the theme's files, computed when the theme is activated, not from its version: reinstalling the same version with other files changes the URL.
- `/assets/core/<hash>/<file>`: the core's own files, the islands' loader and the `preact` runtime modules (`preact`, `preact/hooks`, `preact/jsx-runtime`), served once for every island.
- `/assets/site/tokens.<hash>.css`: the tokens as CSS custom properties (ADR 0030), regenerated when the tokens or the active theme change.
- Every file: `Cache-Control: public, max-age=31536000, immutable`, its MIME type from its extension (the allowlist of ADR 0026: `css`, `js`, `mjs`, `woff2`, `woff`, `png`, `jpg`, `webp`, `avif`, `svg`), and `X-Content-Type-Options: nosniff`. Anything else answers 404.
- Theme files are served from a map in memory, from hash and path to file, built when the theme is activated. A URL is never turned into a file system path.
- An SVG opened directly on the site's origin can run scripts, so SVG files are served with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`, as `/media/` does.

### Per-block assets

`theme.json` names the blocks (node types, later sections) and islands each style or script belongs to. The page includes a file only when something that uses it is on the page; the theme's global stylesheet is always included.

### Islands

- A block or a theme component declares itself an island, with a Zod schema of its props. It renders on the server like any component.
- Island bundles are ES modules that keep `preact` external with the bare specifier (`import { h } from "preact"`). A page with islands carries an import map that maps `preact` and its subpaths to `/assets/core/<hash>/…`, so every island shares one runtime.
- ~~The props travel in `<script type="application/json">` … validated by the loader against the island's schema.~~ Replaced on 2026-12-09: the props are checked on the server and travel in the container's `data-cms-props` attribute (see the amendment of task 6).
- A page without islands has no `<script>` element at all.

### The public CSP

Sent with every public page, cached or not:

```
default-src 'none';
script-src 'self' 'sha256-<import map>';   (or 'none' on a page without islands)
style-src 'self';
img-src 'self' <media origin>;
font-src 'self';
connect-src 'self';
frame-src <embed origins of EMBED_PROVIDERS>;
form-action 'self';
base-uri 'none';
object-src 'none';
frame-ancestors 'self'
```

- The import map is the only inline script; its SHA-256 goes into `script-src`. No nonces (a cached page cannot carry one) and never `'unsafe-inline'`.
- `style-src 'self'`: no `<style>` elements and no `style` attributes. Tokens reach the page as an external stylesheet. The render and the base theme never set `style`; a test checks their output.
- `<media origin>` is the origin of the storage's public base URL when media live there (ADR 0023), which may be a CDN rather than the S3 endpoint; nothing more than `'self'` otherwise.
- `frame-src` lists only the embed origins of `EMBED_PROVIDERS` (`https://www.youtube-nocookie.com`, `https://player.vimeo.com`), built from that constant, the same source as the admin's CSP; never written by hand.
- The public site's Playwright tests fail on any CSP violation, like the admin's smoke test. A negative control proves the detector works: a test sets a `style` attribute from the page and expects the detector to report it.

### Security headers

Every answer of the public pipeline, the 404 and the 500 included, also carries:

- `X-Content-Type-Options: nosniff`;
- `Referrer-Policy: strict-origin-when-cross-origin`;
- `X-Frame-Options: SAMEORIGIN`, in step with `frame-ancestors 'self'`;
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`.

## Amendment (2026-12-20, phase 4 step 5d-4): a plugin island without the kit

The forms plugin's island (`forms-form`) is the first that renders markup the core defines (the honeypot field of ADR 0040). Importing `HoneypotField` from `@coreleaf/plugin-kit` brought the kit, and Zod with it, into the browser's bundle: 162 KB instead of 6.

- **A plugin's browser code imports no `@coreleaf/plugin-kit`:** only preact and its own files; types with `import type`. What it shares with the server code (names, the form's view) lives in modules with no other imports (`names.ts`, `view.ts`, `answer.ts`).
- **Markup the core defines is drawn again by the plugin when its island needs it,** and a test compares the two renders (`honeypot.ts` against `HoneypotField`), so a change in the core fails the plugin's tests instead of the page.
- **An island marks its root once hydrated (`data-enhanced`),** as the base theme's menu does: a style or a test can tell a form the island sends from a plain one. A form submitted before that is a plain form and works the same.

## Consequences

- A theme cannot inject inline scripts or styles: whatever it needs ships as a listed, hashed file.
- Pages stay cacheable with a strict CSP, because nothing in them changes per request.
- Third-party scripts (analytics, chat widgets) cannot be added by a theme; a plugin permission that widens the CSP is a phase 4 question.
- Content hashes make immutable caching safe across reinstalls of the same version.

## Amendment (2026-12-07, phase 3 step 2c): how the files are served

- The theme's files are read into memory when it is activated, after checking again that each real path stays in the package (a symlink placed after discovery is refused), and they weigh at most 50 MB in all. Every file is measured before any is read, and the refusal says the real size and the limit. Only the theme being activated counts: the other available themes are listed from their manifests and never read into memory. The hash is the first 16 hexadecimal digits of a SHA-256 over every file's path, size and content. The URL keeps the package name, scope included: `/assets/theme/@acme/theme-dusk/<hash>/styles/site.css`.
- A page links the tokens' stylesheet first, then the theme's global styles: its `.css` assets without `uses`. Block styles and island scripts wait for the blocks that use them.
- The tokens' stylesheet is built when a page needs it, from the active theme and the stored overrides, and kept by URL. The last 16 are kept, so a page cached with an earlier URL still finds its stylesheet.
- `HEAD` answers like `GET` without the body. A missing file answers 404 with `no-store` and `nosniff`. Only the active theme's files are served: after a switch, the previous theme's URLs answer 404.

## Amendment (2026-12-09, phase 3 task 6): islands

### Props are checked on the server

The plan checked props in the browser. Zod in the browser is about 1.4 MB of modules, and the island's component file must stay small and free of server code, so the check moves to the render:

- `defineIsland({ name, props, component })` lives in the theme's module (server code), which imports the component. The component file, which the browser loads, imports only `preact`, `preact/hooks`, `preact/jsx-runtime` and relative files that are also assets. Nothing analyses those imports at activation: a component that imports anything else fails to load, does not hydrate, and the page keeps the server's HTML. `cms theme check` checks them statically (phase 4).
- While rendering, the island's props are checked against its schema, serialized to JSON, measured, and parsed back; the component renders with what the browser will get. Props that fail the schema or do not survive JSON (`island_props_invalid`), or whose JSON weighs more than 32 KB before escaping (`island_props_too_large`), render the component's HTML without a container, are recorded as page notices (`<template>:<island>`, shown in Settings → System) and logged as warnings.

### The props format: an attribute, not a script

Preact escapes the text of a `<script>` element as HTML text (`"` becomes `&quot;`), which `JSON.parse` cannot read, and writing it raw would need `dangerouslySetInnerHTML`. The props go instead in an attribute of the container:

```html
<div data-cms-island="menu-toggle" data-cms-props="{&quot;label&quot;:&quot;Menu&quot;}">…the server's HTML…</div>
```

Preact escapes the attribute; the browser decodes it; the loader reads it with `getAttribute` and `JSON.parse`. No `dangerouslySetInnerHTML`, no lint exception. Tests: props with `"`, `'`, `<`, `>`, `&`, `</script>`, `"><img src=x onerror=…>`, U+2028/U+2029, an emoji and accents inject no element or attribute, decode to an identical object, and, read by the browser's own parser (Playwright), are held only by `data-cms-props`.

### The import map and the loader

- The import map is the only inline script. The core writes its text itself (`importMapText`: JSON with `<`, `>` and `&` written as `\u003c`, `\u003e`, `\u0026`), and `renderPage` refuses any import map text that holds those characters. It maps `preact`, `preact/hooks`, `preact/jsx-runtime` to `/assets/core/<hash>/…` and `cms-island/<name>` to the theme's hashed file. It depends only on the active theme, so its SHA-256 changes only with the theme.
- Browsers do not support external import maps, so the map stays inline, hashed in `script-src`.
- `/assets/core/<hash>/` serves Preact's ES module files as its distribution ships them (minified; `hooks.mjs` and `jsx-runtime.mjs` import `preact` by its bare name, tested) and the loader. `preact/compat` is not served. `<hash>` is over their names and contents.
- The loader (`apps/server/client/islands.js`) is hand-written JavaScript with `// @ts-check` and JSDoc, typechecked, never compiled. It imports `cms-island/<name>` for each container and hydrates it; any failure logs a warning and leaves the server's HTML.
- A page with islands carries `<link rel="modulepreload">` for `preact`, `preact/hooks`, the loader and each island present on it, then the loader as `<script type="module">`.

### Assets by use

- `renderPage` renders the body first, recording the islands and the rich text node types it used, then writes the head with only the assets they need: global stylesheets, the block stylesheets of the node types present, the island stylesheets and scripts of the islands present.
- A script with `uses.blocks` is refused in `theme.json`: a script runs only as an island. Every island of the module has exactly one script in `theme.json`, and every island script names one of the module's islands; otherwise the theme is refused.

### The CSP of a page with islands

The page's policy (`script-src 'self' 'sha256-<import map>'`) is set by the pipeline on that answer, and stored with the cached page, so a page served from the cache keeps its own. A page without islands has no `<script>` and `script-src 'none'`.

### The recommended pattern: enhance, do not replace

An island **enhances an element that already works without JavaScript**; it does not replace it. The base theme's first version rendered the menu open with a hidden button and folded it on hydration: on a phone that shifted the content (CLS about 0.13 in two loads of three, above the 0.1 of Core Web Vitals), and an island that failed to load would have left the menu folded and unusable. The base theme now renders, on small screens, a native `<details>` folded from the first paint, usable from the keyboard without JavaScript, and the island hydrates the same markup and only adds behaviour (Escape closes it and returns the focus to its summary; a click outside or on a link closes it). Wide screens show a plain `<nav>`; one of the two is always `display: none`, so assistive technology never finds two. Measured in Playwright on a phone with network and CPU throttling: CLS 0.0000 in three loads of three. Tests also cover the menu without JavaScript and with the island's script blocked.

### Consequences

- An island's props are only as trustworthy as the server's render: the browser does not check them again.
- Islands in plugin blocks (phase 4) and a bundler for themes are out of scope; themes bring their files built.

## Amendment (2026-12-16, phase 4 step 5c-1): origins of plugin blocks

The question left open above ("a plugin permission that widens the CSP") is answered by ADR 0049: a plugin block with `render:csp` may add origins to `img-src` and `connect-src`, taken from its plugin's settings, only on the pages that render it. Nothing else of the policy changes: no script, style or frame origin, and the site's default policy is untouched.

## Amendment (2026-12-16, phase 4 step 5c-2): islands that load when seen

- `defineIsland` (and `islandComponent`) take **`load: "now" | "visible"`**, `"now"` by default. A `"visible"` island's container carries `data-cms-load="visible"`; the loader watches it with an `IntersectionObserver` (200 px ahead) and imports and hydrates it when it comes near the screen. Without `IntersectionObserver` it loads at once. Until then the server's HTML shows.
- Its script stays in the import map (and so in the policy's hash) but gets no `<link rel="modulepreload">` when every container of that island on the page waits to be seen (`PageUse.deferred`): a heavy island far down the page costs nothing until it is reached.

## Amendment (2026-12-22, Liquid themes step 1e): a Liquid theme's islands are mounted

A Liquid theme has no server code and brings no Preact component (ADR 0058), so its islands are a second kind:

- **A template renders the island with the core's block, `{% island "menu", label: menu.name %}…{% endisland %}`.** Its body is the server's HTML and must work without JavaScript; the island only improves it, as the pattern above already asks. The name is a quoted literal that `theme.json` `islands` declares, and every prop is declared there too: both are checked when the template is parsed, so `cms check` refuses an unknown island or prop.
- **The props are checked on the server** against the island's declaration (`islandPropsSchema` in `@coreleaf/schema`: string with its length, number, boolean, URL, and lists and objects of those). An object prop sends only its declared fields; a URL is a path of the site or an `http(s)` address. Props that fail, or weigh more than 32 KB as JSON, render the body without the container, as a plugin's island does: the page keeps working. System counts one notice per template, island and prop (count, last path, last time), the log writes the first occurrence only, and neither carries the value that failed; the admin's preview shows a note beside the island (ADR 0058, amended).
- **The container carries `data-cms-mount`.** The loader imports the island's script (`cms-island/<name>`, its `theme.json` `script`) and calls its default export with the element and the decoded props. It respects `load: "visible"`. A plugin's island, without the attribute, is still a Preact component the loader hydrates.
- **Preact only where something hydrates.** The loader imports `preact` dynamically, for a plugin's island, and a page preloads Preact and its hooks only when one of its islands is not mounted (`PageUse.mounted`). A page whose islands are all its theme's loads the loader and the island scripts, nothing else.
- **A Liquid theme's island scripts import only relative files listed in `theme.json` `assets`:** no `preact`, no package, no absolute path. `cms check` refuses any other import, with its line.
