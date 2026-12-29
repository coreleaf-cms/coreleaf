import { mkdirSync, readdirSync, rmSync, statfsSync } from "node:fs";
import { join } from "node:path";
import {
  copySqliteDatabase,
  coreMigrationsState,
  type Database,
  readSetting,
  sessionOf,
  sqliteDatabaseBytes,
  writeSetting,
} from "@coreleaf/db";
import { z } from "zod";

/** Not a setting: the CMS version that last ran on this database, never exported (ADR 0056). */
export const CORE_VERSION_SETTING = "internal.coreVersion";
/** Not a setting: the last copy made before migrating, for System (ADR 0056). */
export const MIGRATION_COPY_SETTING = "internal.migrationCopy";
/** How many copies made before migrating are kept: the three most recent. */
export const MIGRATION_COPIES_KEPT = 3;
/** Free space asked for beyond the database's size: a tenth of it, and at least 16 MiB. */
const MARGIN_MIN_BYTES = 16 * 1024 * 1024;

export const MigrationCopySchema = z.strictObject({
  file: z.string(),
  at: z.iso.datetime(),
  from: z.string(),
  to: z.string(),
  migrations: z.array(z.string()),
});
export type MigrationCopy = z.infer<typeof MigrationCopySchema>;

export interface BeforeMigratingOptions {
  database: Database;
  /** The site's data folder; the copies go to its `backups/`. */
  dataDir: string;
  /** The version starting now. */
  coreVersion: string;
  logger: { info(message: string): void; warn(message: string): void };
  now?: (() => Date) | undefined;
  /** Free bytes of a folder; for tests. */
  freeBytes?: ((folder: string) => number) | undefined;
}

/** The folder of copies inside the data folder; the full backup leaves it out (task 2). */
export const backupsFolderOf = (dataDir: string): string => join(dataDir, "backups");

const defaultFreeBytes = (folder: string): number => {
  const stats = statfsSync(folder);
  return Number(stats.bavail) * Number(stats.bsize);
};

/** A file name's safe form of a version: `0.4.0`, or `unknown`. */
const versionPart = (version: string): string => version.replaceAll(/[^\w.-]/g, "_").slice(0, 40);

/**
 * Copies a SQLite database before core migrations run on it (ADR 0056), and
 * returns the copy, or null when there is nothing to copy: no migration
 * pending, a new database, or Postgres, whose copies are its own tools'. A
 * copy that cannot be made, or no room for it, stops the start: nothing is
 * migrated without a copy.
 */
export async function copyBeforeMigrating(
  options: BeforeMigratingOptions,
): Promise<MigrationCopy | null> {
  const { database, logger } = options;
  const state = await coreMigrationsState(database);
  if (state.pending.length === 0 || state.applied === 0) return null;
  if (database.dialect === "postgres") {
    logger.warn(
      `${state.pending.length} core migrations are pending, and the CMS does not copy a Postgres database: back it up with pg_dump before updating.`,
    );
    return null;
  }
  const folder = backupsFolderOf(options.dataDir);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const size = sqliteDatabaseBytes(database);
  const needed = size + Math.max(Math.ceil(size / 10), MARGIN_MIN_BYTES);
  const free = (options.freeBytes ?? defaultFreeBytes)(folder);
  if (free < needed) {
    throw new Error(
      `Not enough free space to copy the database before migrating: ${needed} bytes needed in ${folder}, ${free} free. Nothing was migrated. Free some space and start again.`,
    );
  }
  const session = sessionOf(database);
  const stored = await readSetting(session, CORE_VERSION_SETTING).catch(() => undefined);
  const from = typeof stored === "string" ? stored : "unknown";
  const at = (options.now ?? (() => new Date()))();
  const stamp = at
    .toISOString()
    .replaceAll(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
  const file = join(
    folder,
    `pre-migration-${stamp}-${versionPart(from)}-to-${versionPart(options.coreVersion)}.db`,
  );
  try {
    await copySqliteDatabase(database, file);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not copy the database before migrating (${reason}). Nothing was migrated; the site keeps its previous data.`,
      { cause: error },
    );
  }
  pruneCopies(folder);
  logger.warn(
    `Copied the database to ${file} before applying ${state.pending.length} core migrations (${from} to ${options.coreVersion}). To go back, stop the server, put this file in place of the database and start the previous version.`,
  );
  return { file, at: at.toISOString(), from, to: options.coreVersion, migrations: state.pending };
}

/** Keeps the most recent copies made before migrating; their names sort by date. */
function pruneCopies(folder: string): void {
  const copies = readdirSync(folder)
    .filter((name) => /^pre-migration-\d{8}T\d{6}Z-.+\.db$/.test(name))
    .sort()
    .reverse();
  for (const name of copies.slice(MIGRATION_COPIES_KEPT))
    rmSync(join(folder, name), { force: true });
}

/** Records, once migrated, the version now running and the copy made, if any. */
export async function recordMigrated(
  database: Database,
  coreVersion: string,
  copy: MigrationCopy | null,
): Promise<void> {
  const session = sessionOf(database);
  await writeSetting(session, CORE_VERSION_SETTING, coreVersion);
  if (copy !== null) await writeSetting(session, MIGRATION_COPY_SETTING, copy);
}

/** The last copy made before migrating, as System shows it, or null. */
export async function readMigrationCopy(database: Database): Promise<MigrationCopy | null> {
  const parsed = MigrationCopySchema.safeParse(
    await readSetting(sessionOf(database), MIGRATION_COPY_SETTING),
  );
  return parsed.success ? parsed.data : null;
}
