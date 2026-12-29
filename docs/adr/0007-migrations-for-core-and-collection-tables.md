# 0007. Migrations for core and collection tables

- Status: Accepted
- Date: 2026-12-04
- Amended: 2026-12-04 (type change whitelist, dry run, removed select options, singleton tables)

## Context

The CMS has two kinds of tables:

- **Core tables** (entries, revisions, taxonomies, terms, media, users, settings…) are known at development time and change only with a new CMS release.
- **Collection and singleton tables** (ADR 0003) depend on definitions that can change at runtime. A collection created from the admin exists only in the database and in exported config, never in the source code.

drizzle-kit generates excellent migrations from a static TypeScript schema, but it is a development tool and cannot run inside the CMS for definitions created at runtime. A collection change must also be safe for a site owner who does not know SQL. Postgres limits identifiers to 63 bytes, so generated names need rules.

## Decision

### Core tables: drizzle-kit

- Core tables are defined with Drizzle in `@coreleaf/db`, one definition per dialect (ADR 0006).
- `drizzle-kit generate` produces SQL migrations during development, one folder per dialect: `packages/db/migrations/sqlite/` and `packages/db/migrations/postgres/`. They are committed and reviewed like code.
- At boot, before anything else, the server runs drizzle-orm's `migrate()` with the folder for its dialect. The journal table is `cms_core_migrations`.
- Core migrations only move forward. A release that needs to undo a change ships a new migration.

### Collection and singleton tables: CMS-generated DDL

- **Definition store:** the last applied definition of every collection and singleton is stored in the database, with a hash of its canonical JSON.
- **Apply flow:** applying a definition is one operation:
  1. Validate the new definition with `CollectionSchema` or `SingletonSchema`.
  2. Build a dialect-neutral **table description** from it (tables, columns, types, foreign keys, indexes), and another from the stored definition.
  3. **Diff** the two descriptions into a **plan**, an ordered list of operations.
  4. Classify every operation:
     - **Additive:** create table, add column, add index, create a child or join table, backfill a default.
     - **Destructive:** drop table, drop column, rename, change type, tighten a constraint.
  5. If the plan has destructive operations and the caller did not confirm them, stop and return the plan. Nothing is executed.
  6. If it does and they are confirmed, take a snapshot first (see below).
  7. Execute the plan in one transaction, under a migration lock: Postgres advisory lock, SQLite `BEGIN IMMEDIATE`. Both dialects support transactional DDL.
  8. Record the migration in `cms_schema_migrations`: target (collection or singleton slug), previous and new definition hashes, the plan as JSON, the snapshot reference, the user, and the date.
- **Renames:** definitions have no stable field IDs, so a rename looks like a drop plus an add. The caller passes an explicit rename map (`{ from, to }`) with the confirmation, and the plan turns that pair into a rename.
- **Dry run:** before asking for confirmation, the plan is previewed against the database. The preview lists, for every destructive operation, how many rows it affects, and for every conversion, the rows whose values cannot be converted. The transaction's rollback is a safety net, not the way to discover errors.
- **Type changes:** always destructive. In phase 1 only **widening** conversions are accepted, where no existing value can be lost:
  - `number` without decimals (integer or `decimals: 0`) → `number` with `decimals > 0`; `decimals` from fewer to more (2 → 4). A value can still overflow the 18 total digits; the dry run lists those rows and the plan cannot be applied until they are fixed.
  - `select`, `relation`, `media` and `term`: single → `multiple`. The existing value becomes the only item. For `relation`, `media` and `term` the column moves to the field's join table; for a top-level `select` too; for a `select` inside a group, the column becomes a JSON column.
  - `text` → `richText`: each value is wrapped in a document with one paragraph.
  - Changes of `text` length limits (`minLength`, `maxLength`) are not migrations: both dialects store `TEXT`.

  Everything else is refused, including every narrowing change (multiple → single, fewer decimals, `richText` → `text`, `text` → `number` or `select`). The way to do those is to add a new field, move the data with a script, and drop the old field.
  - Postgres uses `ALTER COLUMN … TYPE … USING`.
  - SQLite rebuilds the table: create the new table, copy the rows, drop the old one, rename the new one.
- **Removed `select` options:** an option's `value` is what is stored, and it is stable.
  - Changing only an option's `label` is not a migration.
  - Removing an option that no row uses is additive.
  - Removing an option that some rows use is destructive. The dry run counts the entries that use it. With the confirmation, the caller decides for each removed value: **reassign** it to an existing option (a `{ from, to }` map, like renames) or set it to **null**.
  - In a multiple `select`, the value is replaced in, or removed from, the list; no orphan value is left. Duplicates created by a reassignment are removed.
  - If the field is `required` and the values become null, the usual rule applies: published entries become incomplete.
  - Changing an option's `value` is a removal plus an addition, with a reassignment.
- **Downgrades:** there are no down migrations. Undoing a destructive change means restoring its snapshot.

### Nullable columns and `required`

- Every field column is nullable in the database. Primary keys, foreign keys to `cms_entries` and `position` columns are the only `NOT NULL` columns generated. Adding a field to a collection with existing rows is therefore always additive.
- `required` is enforced by the application, depending on the operation:
  - Saving a **draft** (or moving an entry to `review`) does not check `required`. Every other rule (types, lengths, options) still applies.
  - **Publishing** or **scheduling** checks `required`.
  - Editing an entry that is already `published` or `scheduled` checks `required` too, because it stays public.
- **Adding a required field** to a collection with published entries:
  - The entries stay published.
  - The admin marks them as **incomplete**. Incompleteness is computed by validating them with the publish rules; it is not stored.
  - The next edit of each entry must fill the field in, by the rule above.
- If the new field has a **default value**, the migration backfills it into the existing rows and no entry becomes incomplete. Backfilling is an additive operation.
- **Singletons** have no drafts, so their data is always validated with the publish rules. A required field added to a singleton later, without a default, leaves the singleton **invalid** until someone fills the field in:
  - The admin shows it as invalid.
  - The next save must include the field.
  - The singleton keeps serving its current data in the meantime. Rendering must tolerate the empty field: templates and blocks treat a missing value as empty and never fail because of it.

### Execution details (phase 1)

- **Order of a migration:** dry run; if the plan is destructive, confirmation and then the snapshot; then, in one transaction under the lock, a check that the stored definition hash is still the plan's starting point (otherwise the caller must plan again), every step, the history record and the definition store.
- **SQLite:** the migration runs synchronously on the connection, so no other query can interleave with its transaction.
  - Conversions only change values (both types are stored as `INTEGER` or `TEXT`).
  - Dropping a column rebuilds the table to its final description at the end of the plan (create, copy, drop, rename), because SQLite cannot drop a column that has a foreign key or an index. Foreign keys are switched off for the transaction, since `PRAGMA foreign_keys` cannot change inside one, and `PRAGMA foreign_key_check` must pass before the commit.
  - After a rename, indexes are recreated with their computed names. Primary and foreign key constraint names inside a renamed table keep their old hash until the table is rebuilt; SQLite never uses those names, so this is only cosmetic.
- **Postgres:** after a rename, primary keys, foreign keys and indexes are renamed to their computed names, so later migrations always find the names they expect.
- **`text` → `richText`** wraps each value in `{ "type": "doc", "version": 1, "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": … }] }] }`; an empty string becomes an empty paragraph. This relies on a `paragraph` node type, which the base blocks of `@coreleaf/editor` must provide.

### Snapshots before destructive changes

- **SQLite** has no schemas. Before migrating, `VACUUM INTO` writes a consistent copy of the whole database to a dated file: `<data dir>/snapshots/<UTC timestamp>-<migration id>.db`.
- **Postgres:** inside the migration's transaction, before the first destructive operation, each affected table is copied with `CREATE TABLE … AS TABLE …` into a `cms_snapshots` schema, named after the migration. `pg_dump` is not used, because it is an external tool that is not available from Node.
- **Retention:** the CMS keeps the last N snapshots and deletes older ones after a successful migration. N is configurable and defaults to 5. Deleting means removing the file on SQLite and dropping the tables on Postgres.
- The snapshot reference is stored in the migration record. In phase 1, restoring one is a documented manual procedure; an admin action to restore it can come with the rollback work of phase 4.

### Names

- **Core tables** use snake_case with a `cms_` prefix: `cms_entries`, `cms_revisions`, `cms_terms`, `cms_media`… Better Auth's tables are renamed the same way with its `modelName` option (`cms_users`, `cms_sessions`…).
- **Generated tables** turn the slug's hyphens into underscores. This cannot clash, because slugs cannot contain underscores.
  - Collection table: `cms_c_<slug>`.
  - Singleton table: `cms_s_<slug>`.
  - Child table of a multiple `group`, and join table of a multiple `select`, `relation`, `media` or `term` field: `cms_c_<slug>__<field>`.
  - Singletons have one row per locale: `cms_s_<slug>` has `locale` as its primary key. Their child and join tables are `cms_s_<slug>__<field>`, keyed by `locale` (FK, `ON DELETE CASCADE`) instead of `entry_id`.
- **Columns are snake_case.** Field names stay camelCase in the contract (`^[a-z][a-zA-Z0-9]*$`) and in TypeScript, and map to snake_case columns (`variantPrice` → `variant_price`) through Drizzle's `casing` option. No identifier needs quotes, so SQL written by hand, database tools and backups stay simple.
  - Subfields of a single `group` use `<field>__<subfield>`, both in snake_case.
  - Two fields of the same collection (or two subfields of the same group) must not produce the same column, and no field may produce a column of `cms_entries`.
- **Index and constraint names** are a short deterministic hash: `cms_ix_<hash>`, `cms_fk_<hash>`, `cms_uq_<hash>`. They never depend on the length of the names they cover.
- **Contract limits** make every generated identifier fit in 63 bytes. They are measured on the converted names, not on the originals, and are added to `@coreleaf/schema` in phase 1, task 2:
  - Collection, singleton and taxonomy slugs: at most 24 characters.
  - Field and subfield names: at most 30 characters once converted to snake_case.

## Consequences

- Collections created from the admin get real tables and real migrations, with the same safety rules as code-defined ones.
- Additive changes, which are the common case, apply without asking. A destructive change always shows its plan first and always leaves a snapshot, and snapshots do not pile up forever.
- `required` lives in the application, so drafts can be incomplete and new required fields never block a migration. The database does not reject an incomplete row written outside the CMS API, which is acceptable because nothing else writes to these tables.
- Two migration systems exist side by side. They never touch the same tables: drizzle-kit owns the `cms_*` core tables; the CMS owns `cms_c_*` and `cms_s_*`.
- The limits on slugs and field names are breaking changes to the 0.x contract, made now while nothing depends on it.

## Amendment (2026-12-21): a copy before core migrations

When a version starts with core migrations pending, a SQLite database is copied first and nothing is migrated without the copy ([ADR 0056](0056-a-copy-before-core-migrations.md)).

## Amendment (2026-12-22, ADR 0060): snapshots after a restore

A backup does not hold `snapshots/`, so a restored database may record a SQLite snapshot whose file is gone. Before offering a copy (a plugin's deleted data, or the tables an update changed), the CMS checks that its file exists (`snapshotAvailable`). A deleted data's copy without its file is still listed for the plugin, marked not available, and the admin says that a restored backup does not bring such copies back; restoring it is refused.
