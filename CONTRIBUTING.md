# Contributing to CoreLeaf

CoreLeaf is an alpha: its design still moves. Before a large change, open an issue to talk about it first.

[AGENTS.md](AGENTS.md) adds how to work on the repository, where things are and its conventions, for people and coding agents alike.

## Working on the monorepo

You need Node (the version in `.nvmrc`) and pnpm (the version in `packageManager`; `corepack enable` sets it up).

```sh
pnpm install
cp sites/dev/.env.example sites/dev/.env   # set CMS_AUTH_SECRET and the first admin
pnpm dev                                   # http://localhost:3000/admin/
```

`pnpm dev` runs the server, the admin on Vite and the base theme in watch mode, and serves the site in `sites/dev`. Other local sites go in `sites/<name>/`, ignored by git: `CMS_SITE_DIR=sites/<name> pnpm dev` serves one.

| Command                 | What it does                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------- |
| `pnpm lint`             | Lint and format check (Biome)                                                       |
| `pnpm format`           | Apply formatting and safe fixes                                                     |
| `pnpm typecheck`        | Type-check every package                                                            |
| `pnpm test`             | Run every test suite (Vitest)                                                       |
| `pnpm test:ci`          | The same, with 30 s a test instead of 5, as CI runs it on a loaded runner           |
| `pnpm build`            | Build every package to `dist/`                                                      |
| `pnpm docs`             | The documentation (`apps/docs`)                                                     |
| `pnpm changeset`        | Record a change for the next release                                                |
| `pnpm version-packages` | For a release: bump every package, and the bundled plugins' `plugin.json` with them |

Some suites need a server and are skipped without one: `CMS_TEST_DATABASE_URL=postgres://…` runs the database tests on Postgres too, and `docker compose -f docker-compose.s3.yml up -d` starts an S3-compatible server for the S3 storage suite.

## The rules a change follows

- **Small steps:** every change ends with lint, typecheck and tests green.
- **Commits** follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat`, `fix`, `chore`, `docs`, `test`, `refactor`). A change to a published package carries a changeset (`pnpm changeset`).
- **Strict TypeScript:** `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`; no `any` (use `unknown` and validate with Zod). Only erasable syntax: no `enum`, `namespace` or parameter properties.
- **The schema is the source of truth:** types are inferred from Zod (`z.infer`), never written twice.
- **Contracts first:** a public contract has tests before another package uses it. Packages import each other only through their `exports`.
- **No new dependency** without an issue that explains why.
- **Decisions are ADRs:** a change to the architecture comes with an ADR in `docs/adr` (context, decision, consequences) and updates `docs/architecture.md`.
- **Documentation in the same change:** a change updates the guides in `apps/docs` it affects. The reference is generated (`pnpm --filter @coreleaf/docs reference`), never edited by hand.
- **English** in code, comments, error messages, tests and documentation.
- The name CoreLeaf appears only in documentation, the `@coreleaf/` scope and `PRODUCT_NAME`; tables, variables, headers and API paths use `cms`.

## License

By contributing, you agree that your contribution is licensed under the [Apache License 2.0](LICENSE), or under [MIT-0](starters/LICENSE) for files in `starters/`.
