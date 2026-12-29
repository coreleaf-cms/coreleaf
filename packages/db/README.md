# @coreleaf/db

Data layer on Drizzle ORM (1.0.0-rc.6, pinned; see ADR 0006). It is the only package that imports Drizzle or a database driver.

- `createDatabase(config)` opens SQLite (`node:sqlite`, a file or `:memory:`) or Postgres (`postgres`). `parseDatabaseUrl()` accepts `sqlite:<path>` and `postgres://…`.
- `database.migrate()` applies the core migrations; the journal table is `cms_core_migrations`.
- `uuidv7()` generates the IDs of every table.
- `sessionOf(database)` and `transaction(database, work)` give an opaque `Session` for the repositories. On SQLite every query goes through one queue per connection and transactions start with `BEGIN IMMEDIATE`, so async work never interleaves on the single connection.
- `singletonRepository(describeSingleton(s))` reads and saves a singleton's row per locale. Collections and singletons share the same field storage (`entry_id` or `locale` owns the join and child rows).
- Terms: `insertTerm`, `updateTerm`, `getTerm`, `listTerms`, `deleteTerm` (children move to the parent), `termUsage` (the dry run of a delete), `setEntryTerms` (replaces one taxonomy's terms on an entry, in order), and taxonomy helpers (`countTerms`, `flattenTerms`, `deleteTaxonomyTerms`, `writeTaxonomyDefinition`). The slug history covers entries and terms (ADR 0013).
- `entriesRepository(describeCollection(c))` inserts, updates, reads and lists the entries of a collection across `cms_entries` and the collection's own tables; values cross as API values (decimals as strings). Helpers for slugs (`slugsLike`, `recordSlugChange`, `slugHistory`), references (`missingReferences`, `entryParent`), revisions, settings and stored definitions (`listDefinitions`).
- `@coreleaf/db/testing`: `testDialects()` and `openTestDatabase(dialect)` for suites that run against both dialects. Postgres runs when `CMS_TEST_DATABASE_URL` is set; each test database is created and dropped.

## Core tables

Defined once per dialect in `src/dialects/{sqlite,postgres}/schema.ts`; a parity test keeps them aligned.

## Migrations

After changing a schema, generate the migrations of both dialects and commit them:

```sh
pnpm --filter @coreleaf/db db:generate
```

CI fails when the schemas change without a migration.
