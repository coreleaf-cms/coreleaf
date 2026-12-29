# AGENTS.md

For anyone working on this repository, a person or a coding agent. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: its commands and rules apply here. This file adds how to work, where things are and the conventions that are easy to miss.

This is the guide for the CoreLeaf repository. A site created with `create-coreleaf` gets its own `AGENTS.md`, about that site.

## How to work

- **Read before changing:** [`docs/architecture.md`](docs/architecture.md), the ADRs of the area ([`docs/adr/README.md`](docs/adr/README.md) lists them) and the tests of the package you touch.
- **Agree on the plan first.** Beyond a small fix, propose a short plan in the issue and wait for agreement before writing code. When something is ambiguous, ask: do not invent requirements.
- **One issue, small commits.** Each commit leaves lint, typecheck and tests green.
- **Check without Turbo's cache** before pushing, since a cached result can hide a failure: `pnpm lint && pnpm turbo typecheck test build --force`.
- **The admin's end-to-end tests** run against its build: `pnpm --filter @coreleaf/admin build`, then `pnpm --filter @coreleaf/admin test:e2e`.
- **Everything here is public:** commits, issues, ADRs, fixtures and screenshots. No names of clients or private projects, no real people's data, no local paths, no secrets. Fixtures and captures use invented content.

## Where things are

- `apps/server`: boots the CMS (Hono) and its CLI, `cms`.
- `apps/admin`: the admin, a single-page app (React, Vite, TanStack).
- `apps/docs`: the developer documentation (Astro Starlight).
- `packages/schema`: the Zod contracts (documents, collections, manifests).
- `packages/core`: the engine without HTTP (collections, entries, hooks, plugins).
- `packages/db`: Drizzle, the base schema and the migrations.
- `packages/admin-ui`: the admin's components, design tokens and translations, shared with plugins.
- `packages/editor`: Tiptap and the base blocks.
- `packages/render`: server rendering, the template hierarchy and the page cache.
- `packages/plugin-kit`: `definePlugin`, `defineCollection`, `defineBlock`.
- `packages/sdk`: the typed client and the HTTP API's contract.
- `packages/create-coreleaf`: `pnpm create coreleaf`, a new site's folder.
- `packages/tsconfig`: the shared TypeScript configs.
- `themes/base`: the default theme. `plugins/`: the bundled plugins. `starters/`: the starters a new site is created from.
- `fixtures/`: themes, plugins and content the tests and the guides use.
- `scripts/`: the repository's own tools (packing, publishing, checks), each with its tests.
- `docs/adr`: the architecture decision records.

## Conventions

- **Packages** are ESM under the `@coreleaf/` scope, with explicit `exports`. Each entry has a `development` condition (`src/index.ts`) and a `default` one (`dist/index.js`). A package imports another only through its `exports`, never its internals.
- **Node runs TypeScript directly in development**, so only erasable syntax is allowed: no `enum`, `namespace` or parameter properties. Relative imports carry the `.ts` extension, rewritten to `.js` on build.
- **Tests live next to the code** (`src/**/*.test.ts`). A public contract has its tests before another package uses it.
- **ADRs** are `docs/adr/NNNN-kebab-case-title.md`, with context, decision and consequences. A later change to a decision is a dated amendment in the same ADR.
- **The docs' reference is generated** (`pnpm --filter @coreleaf/docs reference`), never edited by hand. A guide's code samples come from real files through `<Excerpt>`, never pasted into Markdown.
- **Dependencies:** pnpm holds back versions published too recently. If it adds a package to `minimumReleaseAgeExclude`, do not commit that: pin an older version instead. A new dependency needs an issue that explains why.
- **Versions:** a change to a published package carries a changeset. A release runs `pnpm version-packages`, which also bumps the bundled plugins' `plugin.json`.
