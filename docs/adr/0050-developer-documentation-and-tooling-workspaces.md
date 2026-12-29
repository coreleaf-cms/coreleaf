# 0050. Developer documentation and tooling workspaces

- Status: Accepted
- Date: 2026-12-21
- Amends: [0022](0022-editor-and-content-registry.md)

## Context

The owner wants documentation in the style of WordPress's handbooks (decided 2026-12-20): guides for users, themes and plugins, a reference generated from the code, and the architecture. For now it is a local reference for the owner to read and correct; it is published for third parties once the repository is opened (decided 2026-12-21).

Built in the monorepo, the docs' toolchain (Astro and Starlight) brings dependencies the CMS never ships, among them `es-module-lexer` 3. `scripts/check-boundaries.ts` refused any second version of a package whose single copy matters: `es-module-lexer` is the parser `cms check` reads third parties' files with, pinned and audited at 2.3.2 (phase 4 step 2e). What that rule protects is the copy the core loads, not the lockfile as a whole.

## Decision

- **`apps/docs`**, a private workspace built with Astro and Starlight (`astro` 7.5.2, `@astrojs/starlight` 0.43.3), English first, Spanish later with Starlight's i18n. Sections: users, the theme handbook, the plugin handbook, reference, architecture; the architecture links to `architecture.md` and the ADRs in the repository instead of copying them. It is never served by the CMS; `pnpm docs` runs it locally (published on GitHub Pages since 2026-12-29, see the amendment).
- **Its build fails on a broken internal link** (`apps/docs/scripts/check-links.ts`, no dependency): every `href="/…"` of the built pages must name a built file. It is kept out of the root's `pnpm build` and Changesets; CI builds it in a step of its own.
- **Tooling workspaces**, declared by name in `TOOLING_WORKSPACES` of `scripts/check-boundaries.ts`: today only `apps/docs`. The single-copy rules (`preact`, `prosemirror-model`, `es-module-lexer`, `yauzl`, `leaflet`) count the versions that the other workspaces reach in the lockfile, through workspace links and transitive dependencies; what only a tooling workspace reaches is left out. Adding a workspace to that list is a decision of its own.
- **Nothing that ships depends on a tooling workspace**, directly or through another workspace: `check-boundaries` refuses it.
- **The audited lexer is checked where it is used:** a test of `@coreleaf/core` resolves `es-module-lexer` from the core (as `require` and as the import of `package-check.ts`) and requires exactly 2.3.2, whatever else the lockfile holds.
- **An override for Starlight's `@astrojs/mdx`** (8.1.6) in `pnpm-workspace.yaml`, reached only by `apps/docs`, until Starlight moves to `@astrojs/markdown-satteri` 0.5 (withastro/starlight#4487).

## Amendment (2026-12-21, step D-2): the generated reference

- `apps/docs/scripts/reference.ts` writes the reference: permissions, hooks, settings, CLI, API routes and manifests, as Markdown pages, and `plugin.schema.json` and `theme.schema.json` in `public/schemas`. Values come from public exports (`PERMISSIONS`, `PluginPermissionsSchema`, `HOOK_TIMING`, `BUILT_IN_SETTINGS`, `API_ROUTES`, the manifests' schemas); descriptions from the doc comments beside them, read from the source; the CLI's usage from running it. A link to an ADR is found by its number, so a missing one fails.
- `pnpm lint` runs it with `--check`: a page that differs from what the sources say fails, with the command that writes it again. Biome leaves the generated files alone.
- The JSON Schemas are Zod's (`z.toJSONSchema`, input side, what cannot be said in JSON Schema left open): an editor checks a manifest as it is written, `cli check` runs every check. Both manifests accept `$schema`, which the CMS ignores, so a file can point at them.
- Each permission has a doc comment in `PluginPermissionsSchema` saying what it allows: the source of the reference's words, close to the admin's.

## Amendment (2026-12-21, step D-3): samples read from the repository

- A guide shows code with `<Excerpt>` (`apps/docs/src/components/Excerpt.astro`): a file of the repository read when the docs are built, all of it, a `// #region <name>` of it, or some top-level keys of a JSON file. A missing file, region or key fails the build, so a guide never shows code that is not built and tested.
- The first guide, "Your first plugin", is built on `fixtures/plugin-guestbook`, whose source carries the regions it shows. The docs' build and tests take the fixture as an input in Turbo.

## Amendment (2026-12-29): published on GitHub Pages

The repository is open, so the docs are published for third parties, as decided: on GitHub Pages, at `https://coreleaf-cms.github.io/coreleaf/`.

- **A base path, `/coreleaf`,** set in `astro.config.ts` from `DOCS_SITE` and `DOCS_BASE` (`apps/docs/src/lib/links.ts`). Astro puts it in front of its own pages and assets, not in front of the links written in the content. Rewriting those at build time would take a Markdown plugin, and Astro 7's Markdown processor needs a package of its own for one. So each link in the content carries the base (`/coreleaf/sites/start-here/`), and the generated reference writes it from `DOCS_BASE`.
- **The link check knows the base:** a site path without it leaves the docs and fails the build, as a path to nothing built does. It now checks `src` as well as `href`, and has its tests (`links.test.ts`).
- **`.github/workflows/docs.yml`** builds the docs on every push to `main` (the guides read files from across the repository) and by hand, never on a pull request, and publishes them with `actions/deploy-pages`. Only its deploy job may write to Pages.
- **Links to the docs point to the published pages:** the README, a new site's `AGENTS.md` and the reference parts it carries. The "Edit page" link still points to the source in the repository.
- **A domain of its own** later changes `DOCS_SITE` and `DOCS_BASE`, and the links in the content with them; the link check finds any that did not.

## Consequences

- The documentation lives next to the code it describes, and its generated reference (next step) can read the sources directly.
- A tool for people can use what it needs without loosening the guarantees of what ships, and the exclusion is visible in one list rather than implied by a folder.
- The lockfile holds two `es-module-lexer` versions; the core's test, not the lockfile, guarantees which one `cms check` runs. Moving the core to `es-module-lexer` 3 is future work, with its own audit.
- `@coreleaf/schema`'s own test of `prosemirror-model` (ADR 0022) still counts every version in the lockfile, tooling included: stricter than the rule, and kept as a second guard.
- The docs' build adds about a minute to the CI job that runs it.
