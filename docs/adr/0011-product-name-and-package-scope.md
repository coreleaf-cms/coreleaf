# 0011. Product name and package scope

- Status: Accepted
- Date: 2026-12-04

## Context

The project started with "Coreleaf" as a provisional working name. Packages used the neutral `@cms/` scope so the name could change without renaming code, and a project rule limited the name to the README, the docs and `PRODUCT_NAME`. The plan asked for a final decision before phase 5 (real production).

## Decision

- The product name is **Coreleaf**, final.
- The GitHub organization is `coreleaf-cms`. The npm scope is `@coreleaf`.
- Every package moves from `@cms/*` to `@coreleaf/*`: package names, imports, `extends` of the shared tsconfig, the Biome import rule, CI, the contributor instructions and the docs.
- `PRODUCT_NAME` in `@coreleaf/schema` stays the only place where the name appears in code.
- **Technical identifiers stay neutral** and do not change: tables (`cms_*`), environment variables (`CMS_*`), `cms.config.ts`, the `config/` files, headers, API paths and code identifiers. The root workspace package stays `cms`.
- Packages stay `"private": true`. Nothing is published to npm yet; v0 remains Changesets versions plus git tags.

## Consequences

- The package names now match the npm scope the project will publish under, so publishing later needs no rename.
- Neutral technical identifiers mean a future rebrand would again only touch package names, the README, the docs and `PRODUCT_NAME`; no database, environment or config migration.
- History keeps the old scope: commits before this ADR, the release notes of `@coreleaf/schema` 0.1.0 (released as `@cms/schema`) and the git tag `@cms/schema@0.1.0`. The original design document is historical and keeps `@cms/`.
- The repository moved to the organization on 2026-12-04 and was renamed: `coreleaf-cms/coreleaf` (GitHub redirects the old URL). It stays private until phase 1 is closed and tested; then it becomes public.

## Amendment (2026-12-21): written CoreLeaf

The owner's logo writes the name with two capitals, "CoreLeaf"; the owner chose that form. The README, the documentation and `PRODUCT_NAME` use it from now on. Nothing else changes: the package scope stays `@coreleaf/` (npm names are lowercase), the repository stays `coreleaf-cms/coreleaf`, and technical identifiers stay `cms`. The records written before this date keep "Coreleaf".
