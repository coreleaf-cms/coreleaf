# 0010. Config as versionable files

- Status: Accepted
- Date: 2026-12-04
- Amended: 2026-12-07 (an import is planned, then applied: `planHash`, `plan_changed`)

## Context

In WordPress, configuration lives in the database next to content: options, custom post types registered by plugins, and settings, often as serialized PHP. Moving configuration from staging to production means copying the database or redoing it by hand, and there is no history of who changed what.

The architecture requires that config and schemas are exported to files, so they can move between environments through git. Collections can be defined in code or created from the admin, so both sources must coexist.

## Decision

### Two sources

- **Code:** `cms.config.ts` at the site root. It exports the config built with `defineConfig`: collections, singletons and taxonomies defined with `defineCollection`, `defineSingleton` and friends. Node 24 runs it directly with type stripping, so it needs no build step.
- **Admin:** collections, singletons and taxonomies created at runtime, and settings. They are stored in the database and exported as JSON to the `config/` folder at the site root. The folder can be changed with `CMS_CONFIG_DIR`.
- **Conflicts:** code-defined items are read-only in the admin. A slug defined both in code and in `config/` is a boot error that names both places.

### File format

- **Layout:** one file per item, so a change touches one file:
  - `config/collections/<slug>.json`
  - `config/singletons/<slug>.json`
  - `config/taxonomies/<slug>.json`
  - `config/settings.json`
- **Content:** every file has a `formatVersion` (starting at `1`) and the item, validated by its `@coreleaf/schema` contract.
- **Stable output:** exporting the same config twice produces identical bytes:
  - Keys follow the order of the contract's schema, so `slug`, `labels`, `fields`… read naturally. Free-form records are sorted alphabetically.
  - Arrays keep their order, because the order of fields matters.
  - Default values that are not set are written explicitly, so a change in a default never changes the meaning of an old file.
  - Formatting is two-space indentation, `\n` line endings and a final newline.
- **Secrets:** a setting that needs a secret (API keys, credentials) is never exported with its value. It is exported as a reference to an environment variable, `{ "$env": "SMTP_PASSWORD" }`, and the CMS reads the variable at runtime. A missing variable is reported at boot, not when the setting is first used.

### Export and import

- **Export** is an explicit action (API, and a CLI command later), not a write on every admin change. It writes every runtime-created item and the settings, and nothing defined in code. Content is never exported.
- **Drift detection:** every export and import stores a hash of the config it wrote or read. The CMS compares it with a hash of the current config in the database, and reports drift when they differ: the API exposes the state from phase 1, and the admin shows it from phase 2.
- **Import** has three steps:
  1. Read every file and validate it with Zod. A single invalid file stops the import before anything changes.
  2. Compute the migration plan of each item (ADR 0007).
  3. Apply everything. Destructive changes need the same explicit confirmation as in the admin.
- **Missing items:** an item that exists in the database but not in `config/` is kept by default. Deleting such items needs an explicit prune option and confirmation, because deleting a collection deletes its content.
- Export and import require the `config:manage` capability (ADR 0009).

### Implementation decisions (phase 1, task 12)

- **File shape:** `{ "formatVersion": 1, "collection": { … } }`, and likewise `singleton`, `taxonomy` and `settings`. Validating the item with its contract writes its keys in schema order and its defaults explicitly; the contracts of definitions have no free-form records today. The keys of `settings` are sorted.
- **Settings registry:** every setting is declared in `@coreleaf/core` with its Zod schema and an optional default; plugins add theirs from phase 4. Only declared settings are exported or imported, so internal keys of `cms_settings` (such as the last export or import) never leave the database.
- **Settings set in `cms.config.ts`** are locked: read-only in the admin (phase 2), and neither exported nor imported, like code definitions.
- **Secrets:** a secret setting declares `secret: { required, env }`. Phase 1 stores and exports only the `{ "$env": "NAME" }` reference, never a value; a setting without a reference is exported with the suggested name and a notice. A missing variable of a `required` secret stops the boot; an optional one is a warning at boot, is shown as unavailable by the status, and the code that uses it fails with `SecretUnavailableError`, so a missing newsletter key does not take the whole site down.
- **Drift:** the hash covers the paths and bytes of every exported file. The last export or import (action, hash, time) is stored in `cms_settings` under an internal key. A site that was never exported or imported reports drift.
- **Export** builds the files in memory and writes them to a temporary folder, then swaps it in with a rename, so a failure never leaves `config/` half-written. Files for items that no longer exist are deleted, but only files with a known `formatVersion` inside the three item folders; anything else is kept and reported.
- **Import:**
  - References are checked against the complete registry as it will be after the import (the two passes of ADR 0013), so circular references between collections (A → B → A, or a collection that references itself) import in one go. Items are applied in a fixed order: taxonomies, singletons, collections.
  - Every item is planned before anything changes; destructive steps without confirmation stop the import with the whole plan.
  - Each migration has its own transaction (DDL and SQLite snapshots), so the import is not atomic across items. Before the first item is applied, a full snapshot is taken, a restore point for the whole import: `VACUUM INTO` on SQLite; on Postgres, a copy of every `cms_` table into the `cms_snapshots` schema, in one repeatable-read transaction. Copying every table rather than only the ones the import touches is simpler and cannot miss one (removing a collection deletes from `cms_entries`, which cascades to revisions, routes and terms). Import snapshots are not pruned automatically; the failure message says where the snapshot is.
  - The import is idempotent: run again after a failure, the items already applied are "unchanged" and the rest continue. Retrying is the documented recovery.
  - A lock prevents two imports at the same time, and definition changes from the API while an import runs: a queue inside the process, and a lease in `cms_settings` (with an expiry, so a crashed process frees it) across processes such as the CLI. An import does not wait for the lock; a change from the API waits up to 10 seconds, then is refused with a conflict.
  - `renamedFrom` in a file confirms its own rename, as in code (ADR 0016).
- **API:** `GET /api/config/status`, `POST /api/config/export` and `POST /api/config/import` (`?dryRun`, `?confirm`, `?prune`), all with `config:manage`. An import that needs confirmation is a 409 with the plan in `details`; one that failed half-way is a 500 `import_failed` with what was applied and where the snapshot is.
- **CLI:** `cms config export|import|status`. `import` shows the plan and asks for confirmation (`--yes` skips it, for scripts and CI); `status` exits with a non-zero code on drift, so CI can check it. The CLI is a separate process: a running server keeps the definitions it loaded, so it must be restarted after a CLI import (the CLI says so). The schema lock keeps the two from changing definitions at the same time, and a running server that changes a definition the CLI changed is refused by the stored hash check (ADR 0007).
- **Boot:** a slug that is both in code and in `CMS_CONFIG_DIR` stops the boot, naming the code file and the config file.

## Consequences

- A site's structure can be reviewed in pull requests and moved from staging to production with git, while content stays in the database.
- The admin never generates TypeScript, which would be fragile and hard to merge. Developers who prefer code keep `cms.config.ts`.
- Making export explicit means the files can lag behind the database; drift detection makes that visible instead of silent. Automatic export can be added later as an option.
- Writing defaults explicitly makes files longer but keeps their meaning stable across CMS versions.

## Amendment (2026-12-07, phase 2 task 10)

### Context

The admin shows an import's plan and asks to confirm it. Between the review and the apply, another admin can change a definition or a setting, or content can change the counts; confirming a plan that is no longer the one applied is the risk phase 1 closed for definition changes (ADR 0017 amendment).

### Decision

- `POST /api/config/import?dryRun=true` answers the plan with its `planHash`: a hash of every item (steps, counts and stored hashes, without the sample values that fail), the setting changes and whether runtime definitions without a file are pruned.
- Applying requires `?expectedPlanHash=`. Under the schema lock, the import plans again; when the hash differs, nothing changes and the answer is 409 `plan_changed` with the new plan in `details`. Of two applies with the same hash, one applies and the other gets `plan_changed`.
- `cms config import` applies the plan it showed, with its hash; if the site changed meanwhile, nothing is applied and it asks to run again.

### Consequences

- Every client of the import plans first; an apply without a hash is a 400.
- The registry's import has a `decide` step, after planning and before applying, under the lock; the config service hashes its plan there.

## Amendment (2026-12-23, ADR 0061): the site's folder

- `cms.config.ts` and the config folder live in the site's folder, `CMS_SITE_DIR` (the current directory by default), and their relative paths start from it, as do the relative paths written in `cms.config.ts`, wherever `CMS_CONFIG_FILE` points.
- `cms.config.ts` needs no `node_modules`: it imports `defineConfig` from the server's own copy of `@coreleaf/plugin-kit`.
