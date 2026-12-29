# 0060. Backups and restore

- Status: Accepted
- Date: 2026-12-22
- Amends: [0007](0007-migrations-for-core-and-collection-tables.md), [0039](0039-plugin-settings-and-secrets.md)

## Context

A site holds more than its database: the plugins and themes uploaded from the admin, the media files, and a `cms.config.ts` that may exist only on its server. Its secrets are encrypted with a key kept outside the database. A copy of the database file is not a backup of the site, and a copy someone has to remember to make is not a backup either. The CMS already copies a SQLite database consistently while it runs (`VACUUM INTO`, ADR 0056).

## Decision

### The archive

- **A `.tar.gz` the CMS writes itself**, on `node:zlib`, with no new dependency: POSIX ustar headers, and a pax header for a long or non-ASCII path. Any `tar` opens it: an owner can read their backup without the CMS.
- **Only regular files and folders**, with mode 644 or 755 and the archive's date. Links and anything else are skipped.
- **`manifest.json` is the first entry:** format and its version, the core's version, the dialect, the plugins with their versions, the theme, the storage's id and whether the bucket's files are included, the encryption key's id, and the names of the environment variables `cms.config.ts` refers to (never their values). A restore refuses an incompatible archive after reading one entry.
- **`checksums.json` is the last entry:** the SHA-256 of every file and of the manifest, and the media files that were deleted while the backup was made. An archive without it is truncated. The checksums detect damage, not tampering: an archive holds plugins' code, so a site restores only its own backups.
- **What it holds:**
  - the database (`database/cms.db`), copied with `VACUUM INTO` in a worker thread with its own connection: the statement is synchronous, and in the server's thread it would stop the site;
  - every uploaded version of the plugins and themes (`<CMS_DATA_DIR>/plugins` and `themes`);
  - the local storage's files (`CMS_UPLOADS_DIR`), always, whatever the storage in use;
  - the bucket's files only when asked (`--include-bucket-media`, `includeBucketMedia`): a bucket is usually larger than the site, and has its own copies;
  - `cms.config.ts`, for reference, and the exported config, for a person to read.
- **What it never holds:** the encryption key, `backups/`, `snapshots/` and `tmp/`.
- **Written safely:** under a temporary name in the target's folder, created with mode 600 (it holds users, password hashes and form submissions), and renamed once complete. It never writes over a file. The free space is checked first, as before migrating. The database is copied before the files: a file uploaded meanwhile is extra, never missing. A backup fails when the package of a plugin or theme in use is gone, since a restore would start without it.
- **The encryption key is named, never copied:** the manifest records the same `keyId` the encrypted values carry (the first bytes of the key's SHA-256), which tells a restore whether its key is the right one without the archive holding it.
- **SQLite only.** On Postgres the commands refuse and point to `pg_dump`. A full backup of a Postgres site is future work.

### Snapshots after a restore (amends ADR 0007)

A destructive migration's SQLite snapshot is a file in `snapshots/`, which a backup does not hold. A restored database may record snapshots whose file is gone: the CMS checks the file before offering one, and the admin shows the copy as not available instead of offering a restore that cannot work.

### Restore

- **`cms restore <archive>`, with the server stopped, onto an empty site only:** no users, no entries, no media and no uploaded packages. It checks the format, the dialect, that the archive's core is not newer than the running one, and every checksum before writing anything.
- **A stopped server is checked through SQLite's lock:** with an empty site, `PRAGMA journal_mode = DELETE` fails while a server holds the database open in WAL mode, and succeeds after a crash. The check runs again just before the database is put in place.
- **It extracts into the target's file system, the database last:** a restore that fails midway never leaves a site that looks complete. The archive is read with the rules of a package zip: regular files and folders only, no absolute path, no `..`, only known folders, with limits.
- **Without the right key it stops** and says where to put the key. With `--without-key` it removes, one by one, the values encrypted with another key (they stay in the archive, which a restore with the key reads), creates a new key file with mode 600 unless one is configured, and lists the secrets to write again in System. A secret a plugin generates (`"generated": true`, amending ADR 0039) is made again by that plugin, and System says so, since a new webhook secret no longer matches what its receivers hold.
- **A restore does not repeat the past:** it deletes the sessions, drops the queued mail, and resets the scheduled backups' state.
- **The secrets to write again** are kept by name, never by value, in an internal record that is neither exported nor imported. System computes their notices when read: a secret someone types is asked for until it has a value again; a generated one says a new value was made, or will be made when its plugin is activated, until a person dismisses it. Secrets of plugins no longer installed, and secrets given by `{ "$env" }`, are never listed.
- **The server never creates a key at boot.** On a site that lost its key, a new one would hide the loss; only the installer and a restore without the key create one.
- **The rest of the archive:** the backup's `cms.config.ts` is written next to the site's as `cms.config.restored.ts`, never used, with the names of the environment variables it reads. Bucket files in the archive are written to the configured bucket only where an object is missing, and a failure there is a warning, not an error. Run as root, the restore gives every file it writes to the data folder's owner.

### Scheduled backups

- **`backups` in `cms.config.ts`:** how often, how many to keep (at least 1), and an S3-compatible storage of its own: a private bucket with its own credentials, never the media's bucket, which is served to the public.
- **A timer in the server**, not a job: the job queue requires a plugin. Jobs without a plugin are reconsidered with scheduled publishing. A lease keeps the timer and the admin's "Back up now" from overlapping; a failure retries with a growing wait.
- **Each site has an instance id**, part of its backups' path; a restore makes a new one. Retention deletes only its own instance's backups, by exact name, and only after the new one is uploaded complete.
- **The storage driver gains an optional `size(key)`** (a `HEAD` on S3, a `stat` on local files): the upload is complete when the bucket holds exactly the archive's bytes. Drivers have no listing, so retention works from the list of backups the site uploaded, kept with the backups' state; a key of another instance found in it is dropped from the list, never deleted.
- **One upload of at most 5 GB**, what one PUT takes on S3 and R2. A bigger archive fails with what to do: leave the media bucket out of it, or use `cms backup`.
- **The archive is made in the data folder's `tmp/`**, copied by the worker of `cms backup`, uploaded, then removed. The first look waits a few minutes after a start; a failure is tried again after 5 minutes, then 10, 20…, never later than the interval. The state (last attempt, last success, last error and size) is internal, and a restore resets it with the lease.
- **A failure is a site notice**, shown in System and on the dashboard until a backup succeeds. With Postgres, `backups` lets the site start, but no backup is made: `cms config check` gives a problem and System a notice.
- **Settings › Backups** shows the last good backup, the next, its size and the schedule read-only, with Back up now, and says that the backup does not include the encryption key.

## Consequences

- An owner can take a copy of everything and read it with any `tar`; restoring it needs the key, kept elsewhere.
- A backup of a large site is as large as its files: a single upload is limited to the provider's maximum (5 GB on R2), and a multipart upload is future work.
- Copies of destructive migrations do not survive a restore; the admin says so.
- Postgres sites keep using their own tools.
