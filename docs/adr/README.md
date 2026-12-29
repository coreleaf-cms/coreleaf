# Architecture Decision Records

Each record follows the same format: **Context**, **Decision**, **Consequences**.

| ADR                                                                     | Title                                                          | Status   |
| ----------------------------------------------------------------------- | -------------------------------------------------------------- | -------- |
| [0001](0001-typescript-and-modular-monolith.md)                         | TypeScript and modular monolith                                | Accepted |
| [0002](0002-prosemirror-compatible-content-document.md)                 | Content document as ProseMirror-compatible JSON                | Accepted |
| [0003](0003-entries-table-plus-one-table-per-collection.md)             | Data model: `entries` table plus one table per collection      | Accepted |
| [0004](0004-plugins-with-declared-permissions-and-two-trust-levels.md)  | Plugins with declared permissions and two trust levels         | Accepted |
| [0005](0005-ssr-with-jsx-without-server-build.md)                       | SSR rendering with JSX and no build step on the server         | Accepted |
| [0006](0006-sqlite-and-postgres-from-the-start.md)                      | SQLite and Postgres from the start                             | Accepted |
| [0007](0007-migrations-for-core-and-collection-tables.md)               | Migrations for core and collection tables                      | Accepted |
| [0008](0008-typed-hooks-with-fault-isolation.md)                        | Typed hooks with fault isolation                               | Accepted |
| [0009](0009-roles-as-sets-of-capabilities.md)                           | Roles as sets of capabilities                                  | Accepted |
| [0010](0010-config-as-versionable-files.md)                             | Config as versionable files                                    | Accepted |
| [0011](0011-product-name-and-package-scope.md)                          | Product name and package scope                                 | Accepted |
| [0012](0012-entry-slugs-locales-and-statuses.md)                        | Entry slugs, locales and statuses                              | Accepted |
| [0013](0013-taxonomies-terms-and-singletons.md)                         | Taxonomies, terms and singletons                               | Accepted |
| [0014](0014-authentication-with-better-auth.md)                         | Authentication with Better Auth                                | Accepted |
| [0015](0015-media-storage-and-deletion.md)                              | Media storage and deletion                                     | Accepted |
| [0016](0016-routes-and-permalinks.md)                                   | Routes and permalinks                                          | Accepted |
| [0017](0017-http-api.md)                                                | HTTP API                                                       | Accepted |
| [0018](0018-admin-single-page-app.md)                                   | Admin single-page app                                          | Accepted |
| [0019](0019-admin-components-and-tokens.md)                             | Admin components and design tokens                             | Accepted |
| [0020](0020-admin-translations.md)                                      | Admin translations                                             | Accepted |
| [0021](0021-api-contract-in-the-sdk.md)                                 | API contract in the SDK                                        | Accepted |
| [0022](0022-editor-and-content-registry.md)                             | Editor and content registry                                    | Accepted |
| [0023](0023-media-processing-and-s3.md)                                 | Media processing and S3 storage                                | Accepted |
| [0024](0024-web-installer.md)                                           | Web installer                                                  | Accepted |
| [0025](0025-settings-and-encrypted-secrets.md)                          | Settings from the admin and encrypted secrets                  | Accepted |
| [0026](0026-theme-package-and-static-manifest.md)                       | Theme package and static manifest                              | Accepted |
| [0027](0027-public-render-pipeline.md)                                  | Public render pipeline                                         | Accepted |
| [0028](0028-page-cache.md)                                              | Page cache with tag invalidation                               | Accepted |
| [0029](0029-public-assets-islands-and-csp.md)                           | Public assets, islands and the public Content-Security-Policy  | Accepted |
| [0030](0030-theme-tokens.md)                                            | Theme tokens and their grammar                                 | Accepted |
| [0031](0031-menus.md)                                                   | Menus                                                          | Accepted |
| [0032](0032-url-email-location-fields-and-filters.md)                   | `url`, `email` and `location` fields, and filterable fields    | Accepted |
| [0033](0033-plugin-package-manifest-and-lifecycle.md)                   | Plugin package, static manifest and lifecycle                  | Accepted |
| [0034](0034-plugin-permissions-and-scoped-context.md)                   | Plugin permissions: a closed vocabulary and the scoped context | Accepted |
| [0035](0035-declarative-plugin-tables-and-migrations.md)                | Declarative plugin tables and their migrations                 | Accepted |
| [0036](0036-blocks-and-sections.md)                                     | Blocks and sections                                            | Accepted |
| [0037](0037-plugin-admin-code-without-a-server-build.md)                | Plugin admin code without a server build                       | Accepted |
| [0038](0038-plugin-extension-points.md)                                 | Plugin extension points                                        | Accepted |
| [0039](0039-plugin-settings-and-secrets.md)                             | Plugin settings and secrets                                    | Accepted |
| [0040](0040-network-safety-for-plugins.md)                              | Network safety for plugins                                     | Accepted |
| [0041](0041-scheduled-jobs.md)                                          | Scheduled jobs                                                 | Accepted |
| [0042](0042-visitor-dependent-page-cache.md)                            | Pages that depend on the visitor in the page cache             | Accepted |
| [0043](0043-internal-fields.md)                                         | Internal fields                                                | Accepted |
| [0044](0044-installing-updating-and-rolling-back-plugins-and-themes.md) | Installing, updating and rolling back plugins and themes       | Accepted |
| [0045](0045-bundled-plugins-and-upgrading-existing-sites.md)            | Bundled plugins and upgrading existing sites                   | Accepted |
| [0046](0046-definition-roles-instead-of-slugs.md)                       | Definition roles instead of slugs                              | Accepted |
| [0047](0047-url-patterns-that-follow-a-setting.md)                      | URL patterns that follow a setting                             | Accepted |
| [0048](0048-seo-by-shape.md)                                            | SEO by shape                                                   | Accepted |
| [0049](0049-plugin-blocks-that-widen-the-page-csp.md)                   | Plugin blocks that widen the page's CSP                        | Accepted |
| [0050](0050-developer-documentation-and-tooling-workspaces.md)          | Developer documentation and tooling workspaces                 | Accepted |
| [0051](0051-reads-across-collections.md)                                | Reads across collections                                       | Accepted |
| [0052](0052-a-users-last-sign-in.md)                                    | A user's last sign-in                                          | Accepted |
| [0053](0053-trusted-proxies-and-the-clients-address.md)                 | Trusted proxies and the client's address                       | Accepted |
| [0054](0054-https-from-the-base-url-and-the-health-check.md)            | HTTPS from the base URL, and the health check                  | Accepted |
| [0055](0055-structured-logs.md)                                         | Structured logs                                                | Accepted |
| [0056](0056-a-copy-before-core-migrations.md)                           | A copy before core migrations                                  | Accepted |
| [0057](0057-deployment-files-checked-in-ci.md)                          | Deployment files, checked in CI                                | Accepted |
| [0058](0058-liquid-templates-as-the-theme-format.md)                    | Liquid templates as the theme format                           | Accepted |
| [0059](0059-the-core-mail-service.md)                                   | The core's mail service                                        | Accepted |
| [0060](0060-backups-and-restore.md)                                     | Backups and restore                                            | Accepted |
| [0061](0061-distribution-the-sites-folder-and-a-release-archive.md)     | Distribution: the site's folder and a release archive          | Accepted |
| [0062](0062-packages-on-npm-and-reproducible-sites.md)                  | Packages on npm and reproducible sites                         | Accepted |
| [0063](0063-the-content-pack.md)                                        | The content pack                                               | Accepted |
| [0064](0064-a-sites-default-theme.md)                                   | A site's default theme                                         | Accepted |

New records use the next number and a kebab-case title: `NNNN-short-title.md`.
