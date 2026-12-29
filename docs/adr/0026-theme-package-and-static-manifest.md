# 0026. Theme package and static manifest

- Status: Accepted
- Date: 2026-12-07
- Amended: 2026-12-07 (the owner's review of the task 0 decisions, the plan of task 1 and the plan of task 2)
- Amended by: [0064](0064-a-sites-default-theme.md) (2026-12-28: `defaultTheme`, the default of `theme.active`)

## Context

ADR 0005 makes themes precompiled packages, installed without a build on the server. Phase 3 renders the public site with them. A theme is code that runs in the server's process, like a trusted plugin (ADR 0004), so two questions come first:

- How the admin lists the available themes and shows their templates, menu locations and tokens without running any of their code. Phase 4 uploads themes as zips, and must validate one before running it.
- How a broken theme affects the site: a theme that fails to load, or a template that throws for one entry.

`ThemeManifestSchema` exists since phase 0 (`@coreleaf/schema`), as the plugin manifest plus `tokens`; nothing uses it yet.

## Decision

### The package

A theme is an ESM package with three parts:

1. **`theme.json`**, at the root of the package: the static manifest. It is the only file read to list, validate and describe a theme.
2. **The entry module** named in `theme.json`, built by the author (`tsc` with Preact's JSX, ADR 0005): `export default defineTheme({ templates, namedTemplates, renders, islands })` from `@coreleaf/plugin-kit`.
3. **Assets**: compiled CSS, island bundles and self-hosted fonts, every file listed in `theme.json` (ADR 0029).

Its `package.json` declares `preact` as a `peerDependency` and `"type": "module"`: a theme is an ES module package, because Preact 11 ships only ES modules (ADR 0005). The theme validator (task 2) refuses at boot a package without `"type": "module"`, with a message that says so, and the site uses the base theme.

### `theme.json`

Validated by `ThemeManifestSchema` in `@coreleaf/schema`, extended from the phase 0 contract:

- The theme's `name` and `version` come from its `package.json`. `theme.json` may repeat them; when it does and they differ, the theme is refused at boot with a message naming the field.
- `engines.cms` (a semver range of the core) and `entry` (a relative path inside the package), as for plugins.
- `tokens`: the defaults, with the grammar of ADR 0030; `fonts`: the families the theme offers (ADR 0030).
- `menuLocations`: `{ <name>: { label } }`, for example `header` and `footer` (ADR 0031).
- `namedTemplates`: per collection slug, `{ <name>: { label } }`, so the entry form can offer them without running code.
- `tokenLabels`: per token group, `{ <token>: { label } }`, what the Tokens form calls a token; only declared tokens, and a token without one shows its name (amendment of 2026-12-09).
- `assets`: every file the core may serve, by path relative to the package and, for block styles and islands, what uses it (ADR 0029). Its kind and MIME type come from its extension, from a closed list: `css`, `js`, `mjs`, `woff2`, `woff`, `png`, `jpg`, `webp`, `avif`, `svg`; any other is refused when the manifest is validated.
- `entry` and every path of `assets` and `fonts` are relative paths inside the package: `./` then segments that never start with `.`, so no `..`, no hidden file, no absolute path, no backslash. When a theme is discovered, each path's real path (symlinks resolved) must stay under the package's real root; otherwise the theme is refused, naming the path.

`theme.json` must be in the `files` of the theme's `package.json`: a theme published without it is not listed as available, and Settings → System says why.

The contract changes of `ThemeManifestSchema` and `ThemeTokensSchema` (ADR 0030) are a breaking change of `@coreleaf/schema`, a minor version in 0.x, released with its changeset.

A template, named template, render override or island the module defines that `theme.json` does not declare is refused at activation, naming it. The module never adds to what the manifest declares.

### Discovery and activation

- The available themes are the base theme (`@coreleaf/theme-base`, shipped with the core) and those listed in `cms.config.ts`, `themes: [...]`, as package names resolved from the site's directory or as paths. `node_modules` is never scanned.
- Listing a theme reads and validates its `theme.json` and checks its `package.json`'s `preact` peer range against the core's `preact`; it never imports the module. A package name is looked for in `node_modules/<name>` of the site's folder (that of `cms.config.ts`) and its parents, as Node resolves packages; a path is taken from the site's folder. The CMS's version that `engines.cms` is checked against is `@coreleaf/core`'s (`CMS_VERSION`).
- The active theme is the setting `theme.active` (a package name), with the lock model of ADR 0025: set in `cms.config.ts` (`settings: { "theme.active": … }`), the admin shows it read-only with "Defined in cms.config.ts". There is no separate top-level `theme` key. Changing it requires `theme:manage` (ADR 0030), is logged, and clears the page cache (ADR 0028).
- Only the active theme's module is imported, at boot and when the setting changes. The import has a timeout of about 10 seconds: a module whose top-level `await` never ends does not block the boot; the site uses the base theme and says so.
- What the module defines and the manifest declares must be **the same**: a named template or a menu location the module has and `theme.json` lacks, or the other way round, refuses the theme, naming it.
- ES modules cannot be unloaded. Switching to another theme imports its module; a theme already imported and then updated on disk needs a restart to load the new code. Settings → System says "Restart required" when the version on disk is not the one loaded.
- A change of `theme.active` is logged with who changed it, from which theme and to which. It goes through the setting's effect (ADR 0025): the admin is refused, on the field, a theme that cannot be used; a config import stores it anyway, and the site uses the base theme with a notice. The switch happens after the value is stored.
- The theme notices (a listed theme refused, the active one replaced by the base theme, no theme at all) are site notices of the source `themes`, recomputed at boot and on each switch.

### Failures

- A theme whose `theme.json` is invalid, whose `preact` peer range does not include the core's, whose `engines.cms` does not include the core's version, or whose module fails to import, takes too long to import, or does not match its manifest: the site uses the base theme. The reason, naming the field or the error, is logged and shown in Settings → System and on the dashboard. The setting keeps its value, so fixing the theme and restarting brings it back.
- When the base theme cannot be loaded either (a bug of the release), the public site answers a minimal 503 page of the core, with `Retry-After`, `Cache-Control: no-store` and the public CSP, and Settings → System and the dashboard show an alert. In production the 503 gives no details. In development (a missing build of the base theme is the usual cause) the boot log and the 503 say why and how to build it; `pnpm dev` builds the base theme first.
- A template that throws while rendering: the visitor gets a minimal 500 page that belongs to the core, not the theme; the error, with its stack, goes to the server log. Settings → System lists the template, the path and the message trimmed to 300 characters, without the stack, keeping only the latest 50 such errors. The visitor never sees a stack. The 500 answers `Cache-Control: no-store` and is never cached (ADR 0028). Other pages keep serving. Rendering is synchronous (ADR 0005), so the error is caught around the render call.

## Consequences

- The admin lists themes, named templates and menu locations, and validates token overrides, without running theme code; the zip upload of phase 4 validates `theme.json` the same way before anything runs.
- A theme cannot reach the database or services: templates receive data (ADR 0027), and render overrides receive a node.
- Authors keep `theme.json` in step with their module; the activation check tells them what is missing.
- A theme still runs in-process: a template can block the event loop or read the file system. That is the trusted level of ADR 0004; the sandbox is phase 7.
- The ban on `dangerouslySetInnerHTML` (the lint rule and `scripts/check-boundaries.ts`) protects only the render and the themes of this repository. A third-party theme does not go through our lint: what it renders is the risk of trusted code running in the process (ADR 0004), dealt with in phase 4 together with theme and plugin installation.

## Amendment: Appearance (2026-12-08, phase 3 step 2e)

- `theme:manage` opens **Appearance** in the admin: Theme and Tokens; Menus arrive with task 3.
- `GET /api/appearance/themes` lists the discovered themes with their named templates, menu locations and problem, whether `theme.active` is locked, and "Restart required".
- `POST /api/appearance/themes/activate` changes `theme.active` through the settings service (ADR 0025).
  - **Without `confirm`** it changes nothing, and says which entries chose a named template the new theme does not offer. These are counted by collection and template in one grouped query. The summary is informative, since activating destroys nothing, so there is no plan hash.
  - **With `confirm`** it activates. A theme whose module stopped loading since it was listed is refused by the effect before anything is stored: an error, never half an activation.
- `GET` and `PUT /api/appearance/tokens` read and replace the active theme's overrides (ADR 0030). The read returns each token with its default and override, the fonts, and the overrides the theme ignores.

## Amendment: labels for the admin in its language (2026-12-09, phase 3 task 4)

### Context

The labels of `theme.json` are text in one language. A non-technical user sees the admin in their own language, and the base theme's "Header", "Footer" or "Full width" stay in English.

### Decision

- **One label schema** (`ThemeLabelSchema`) for everything the manifest shows in the admin: named templates, menu locations, fonts and tokens (`tokenLabels`). It is `{ label, translations? }`.
  - `translations` maps a locale to its text.
  - Its keys are checked as BCP 47 tags and stored in their canonical form (`es-mx` becomes `es-MX`). An invalid key, or one written twice, is an error of the manifest that names the field.
  - It is additive: a manifest without `translations` keeps working.
- **The admin picks the label**, not the server.
  - The routes of Appearance, menu locations and named templates return `label` and `translations` as the manifest says (`ThemeLabelViewSchema` of `@coreleaf/sdk`).
  - The admin resolves them with `themeLabel` of `@coreleaf/admin-ui`: the admin's exact locale (`es-MX`), then its base language (`es`), then `label`.
  - It shares `matchLocale` with `resolveAdminLocale`, the resolution of the admin's catalogs. A change of the admin's language never depends on the server.
- **Scope: these are labels for the ADMIN only.** They are not a translation of the public site, nor of a theme's own text (the base theme's "Blog" or "Page not found"). Those stay internal to each theme, and a translation mechanism for themes stays future work of phase 6.

### Consequences

- The base theme gives every label in English and Spanish: "Full width" / "Ancho completo", "Header" / "Cabecera", "Footer" / "Pie", its fonts and every token. A test checks each token has a label, and each label a Spanish translation.
- `ThemeLabelSchema` gains a field and `ThemeManifestSchema` gains `tokenLabels`: a minor version of `@coreleaf/schema` in 0.x. The SDK's label views gain `translations`, and tokens gain `label`.

## Amendment (2026-12-22, ADR 0058, Liquid themes step 1g)

### A theme without `package.json`

A Liquid theme runs no code, so a `package.json` brings it nothing but its name and version. A theme in a folder listed in `cms.config.ts`, or uploaded as a zip, needs only `theme.json` and its files:

- Without `package.json`, `theme.json` must give `name` and `version`; discovery refuses the theme otherwise, naming the field.
- With one, its `name` and `version` are used, as before, and its `files` list says what the theme ships: `cms check` looks only at those.
- A theme named by its package (`themes: ["@acme/theme-dusk"]`), resolved in the site's `node_modules`, still needs its `package.json`.
- The rules on `"type": "module"` and the peer range of Preact are gone for themes: nothing of a theme is imported.

### Changes in development

In development (`pnpm dev`, not `production`), the server watches the folders of the themes `cms.config.ts` lists, never an uploaded one. A change to any of their files (a template, a stylesheet, a translation, `theme.json`) reloads the active theme after a short pause: it is discovered, checked and compiled again; if it compiles and its files' hash changed, it replaces the theme in use and the page cache is emptied. If it does not compile, the last version stays in use and the log says which file and which line failed. In production nothing is watched: the compiled theme is kept by the hash of its files, and a theme changes only with a new version.

### Consequences

- `ActiveTheme` carries the compiled Liquid theme and its queries, never a module; loading a theme is synchronous and runs nothing.
- `restartRequired` is always false for themes, and `restart_recommended` is no longer raised for a theme's update: no previous version stays in memory.

## Amendment (2026-12-22, ADR 0058, Liquid themes step 2)

`theme.json` gains `settings`, `settingLabels` and `settingDescriptions`: what a site's admin changes without touching a template, read as `settings.<name>` (ADR 0058, amended). Like the rest of the manifest, they are checked without running anything, at discovery and on upload; Appearance gains a "Theme settings" section, shown when the active theme declares some.

## Amendment (2026-12-28, ADR 0064)

`theme.active` defaults to `defaultTheme` in `cms.config.ts`, or to the base theme without it. A chosen theme that is no longer on the site gives way to `defaultTheme`; one that does not load still falls back to the base theme. See [ADR 0064](0064-a-sites-default-theme.md).
