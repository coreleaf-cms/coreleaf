# 0056. A copy before core migrations

- Status: Accepted
- Date: 2026-12-21
- Amends: [0007](0007-migrations-for-core-and-collection-tables.md)

## Context

The architecture asks for a snapshot before every core update. A new version applies its pending core migrations when it starts; until now nothing copied the database first, so an update that went wrong left no way back but the site's own backups, if it had any.

## Decision

- **When a version starts with core migrations pending, the SQLite database is copied first,** with `VACUUM INTO` (a consistent copy of a running database), into `<data folder>/backups/`. The folder is created with mode 700 and the file with mode 600, empty, before the copy is written into it: it holds personal data.
- **Nothing is migrated without a copy.** Free space is checked first (the database's size, its write-ahead log included, plus a tenth of it and at least 16 MiB); if there is not enough, or the copy fails, the start stops with a message that says so and that nothing was migrated. A copy that fails leaves no file.
- **Nothing is copied when nothing would change:** no migration pending, or a new database.
- **The name says when and between which versions:** `pre-migration-<UTC date and time>-<from>-to-<to>.db`. The version that last ran on a database is kept in it (`internal.coreVersion`, never exported, written after the migrations); a database from before this record says `unknown`.
- **The three most recent copies are kept;** older ones are deleted after a new copy is made.
- **The log and System say where:** a warning with the file and how to go back (stop the server, put the copy in place of the database, start the previous version), and System's "Copy before the last update" with its date, versions, number of migrations and file (`migrationCopy` in the system status, an addition).
- **Postgres is not copied by the CMS:** the log warns that migrations are pending and that the database should be backed up with `pg_dump`.
- **The full backup leaves `backups/` out,** so copies are not copied.

## Consequences

- An update needs free space for one more copy of the database; a site short of it learns before anything changes.
- Going back is a file replaced by hand, with the server stopped, and the previous version started; a restore command comes with the backups.
- Content written after the update is not in the copy: going back loses it.
