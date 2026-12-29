# 0035. Declarative plugin tables and their migrations

- Status: Accepted
- Date: 2026-12-13
- Amended: 2026-12-13 (the plan of task 1: references to the core, the table segment); 2026-12-14 (step 1c: the hashed segment, the changes migrated, the copies)

## Context

Some plugins store data that is not content: Commerce's orders, Backups' jobs, Forms' submissions, Bookings' appointments. Putting orders in the content model is WooCommerce's mistake (orders as posts with meta). WordPress lets plugins run any SQL, so their tables have no plan, no dry run and no rollback. CoreLeaf already plans and applies the tables of collections on SQLite and Postgres (ADRs 0006, 0007, 0017). Phase 4 gives plugins tables of their own, declared.

## Decision

- A plugin declares its tables in `plugin.json`: columns (the column types of generated tables), primary key, indexes and foreign keys to its own tables. **No raw SQL** in phase 4.
- The tables go through the same planner and DDL as collections, on SQLite and Postgres, with the same dry run read as plain lines and the same refusals of unsupported changes.
- Names are prefixed `cms_p_<segment>_`.
  - The segment is the package name in snake_case (`@acme/forms` → `acme_forms`), cut to 24 characters with a short hash when longer.
  - It is assigned when the plugin is **installed** and stored in a core table (package → segment). If another package already uses it (`@acme/forms` and `acme-forms` both give `acme_forms`), the short hash is added.
  - It is never recomputed: a plugin keeps its segment for good.
  - Two segments clash when they are equal **or when one followed by `_` starts the other**: `cms_p_acme_forms_x` would be both table `forms_x` of `acme` and table `x` of `acme_forms`.
  - The hashed form drops the `_` and appends six hex characters (`acmeforms3f2a1c`), so it cannot be read as another segment followed by a table name. The plugin's row in `cms_plugins` keeps it even after an uninstall.
- When the manifest is validated, before any code runs, `cms_p_<segment>_<table>` and every generated index and constraint name must fit in Postgres's 63 characters, counted with the longest possible segment. Otherwise the error names the name that is too long.
- **References to the core:** a plugin's columns may hold ids of entries, media or users as `uuid`, without a foreign key to core tables.
  - Cleanup hooks are best effort: they can fail, or be cut off by the circuit breaker. Every plugin must therefore tolerate dangling ids when reading, and treat them as "no longer exists".
  - The Forms plugin proves it with a test: delete the referenced entry, then list its submissions.
- A plugin reaches its tables only through a typed repository the core builds from the declaration: select by indexed columns, insert, update, delete, inside the core's transactions. It cannot name another plugin's tables or the core's; a test covers each path.
- **Migrations are versioned per plugin:** a change of the declared tables between versions is planned, shown and applied at activation.
  - A snapshot of the plugin's tables (ADR 0044) is taken before applying them.
  - The history is recorded in a core table: plugin, version, plan hash, applied at, by whom.
  - Migrated: adding and dropping tables, nullable columns, indexes, and `notNull` columns with a constant `default` (text, integer, float, decimal and boolean; both dialects fill the existing rows). Refused, with the field named: changing a column's type, `notNull` or default, a primary key or a foreign key, and adding a `notNull` column without a default to an existing table (a plugin adds a new column or table instead). A table to create that already exists stops the plan.
  - Dropping a table or a column is destructive, as for collections: the dry run counts the rows it removes, it needs a confirmation, and the copy holds the table first.
  - The copy is taken whenever a change touches existing tables: on SQLite into a file of its own (`snapshots/<time>-plugin-<segment>-<id>.db`), on Postgres into the `cms_snapshots` schema, inside the transaction of the change. The newest two copies of each plugin are kept, as its versions (ADR 0044); older ones are deleted. System lists them and an admin can delete one by hand. On Postgres the copies stay in the database (`cms_snapshots`), as those of collections.
- **Deactivating** does not touch data.
- **Uninstalling** offers "keep the data" (the default) or "delete it". Deleting shows a dry run (tables and row counts) and asks for confirmation. A copy of the plugin's tables is taken before they are dropped; reinstalling the plugin offers to restore the data from it while it is kept (task 4).
- **Rolling back** restores the snapshot taken before the migration (ADR 0044).

## Amendment (2026-12-20, phase 4 step 5d-2): orders, pages, counts and ranges

The forms plugin lists submissions newest first, in pages, counts them for its dry runs and deletes the old ones for its retention. The repository gains these, still on the declared keys, so the database reads an index:

- **`select(table, where, { order, after, limit })`:** `order.columns` are the columns of the primary key or of an index that follow the filter's in it, `asc` or `desc`; the default is the primary key, ascending. An empty `where` is allowed when the order starts a key. `after` holds the ordered columns' values of the last row read, and the next page starts after it (keyset pagination, compared as a row value); its order must hold every primary key column.
- **`count(table, where)`:** on a key's leading columns, or the whole table with an empty `where`.
- **`delete(table, where, { below })`:** `below` is one column, the next after the filter's in a key, and deletes only the rows whose value is lower (a retention).
- An order or a range on any other column is refused, naming the key it needs.

## Consequences

- Plugin data gets the guarantees of content tables: both dialects, typed access, plans and snapshots.
- A plugin that needs SQL the declaration cannot express (views, triggers, full-text indexes) waits for a later extension of the declaration, not raw SQL.
- Reports and joins across a plugin's tables and the core's go through the core's services, not SQL; heavy analytics stay out of phase 4.
