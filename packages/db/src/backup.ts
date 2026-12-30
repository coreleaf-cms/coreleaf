import { closeSync, existsSync, openSync, readdirSync, rmSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { type Database, drizzleOf } from "./database.ts";
import { SQLITE_SYNCHRONOUS } from "./dialects/sqlite/open.ts";
import { CORE_MIGRATIONS_TABLE } from "./names.ts";

const MIGRATIONS = {
  sqlite: fileURLToPath(new URL("../migrations/sqlite", import.meta.url)),
  postgres: fileURLToPath(new URL("../migrations/postgres", import.meta.url)),
} as const;

/** The core migrations a database has applied, and those it has not yet (ADR 0056). */
export interface CoreMigrationsState {
  applied: number;
  /** Names of the migrations not applied yet, oldest first. */
  pending: string[];
}

/**
 * Reads which core migrations are pending, without applying any. A database
 * with no migrations table is new: every migration is pending and `applied`
 * is 0.
 */
export async function coreMigrationsState(database: Database): Promise<CoreMigrationsState> {
  const handle = drizzleOf(database);
  const all = readdirSync(MIGRATIONS[handle.dialect], { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  let names: string[];
  if (handle.dialect === "sqlite") {
    names = await handle.queue(() => {
      const table = handle.client
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(CORE_MIGRATIONS_TABLE);
      if (table === undefined) return [];
      return handle.client
        .prepare(`SELECT name FROM "${CORE_MIGRATIONS_TABLE}"`)
        .all()
        .map((row) => String(row["name"]));
    });
  } else {
    const [exists] = await handle.client<{ found: string | null }[]>`
      SELECT to_regclass(${CORE_MIGRATIONS_TABLE}) AS found`;
    names =
      exists?.found === null || exists === undefined
        ? []
        : (
            await handle.client.unsafe<{ name: string }[]>(
              `SELECT name FROM "${CORE_MIGRATIONS_TABLE}"`,
            )
          ).map((row) => row.name);
  }
  const applied = new Set(names);
  return { applied: applied.size, pending: all.filter((name) => !applied.has(name)) };
}

/** The file of a SQLite database; `null` for Postgres or in memory. */
export function sqliteFileOf(database: Database): string | null {
  const handle = drizzleOf(database);
  if (handle.dialect !== "sqlite" || handle.file === ":memory:") return null;
  return handle.file;
}

/** The bytes a SQLite database takes on disk, its write-ahead log included; 0 in memory. */
export function sqliteDatabaseBytes(database: Database): number {
  const handle = drizzleOf(database);
  if (handle.dialect !== "sqlite" || handle.file === ":memory:") return 0;
  return [handle.file, `${handle.file}-wal`]
    .filter((file) => existsSync(file))
    .reduce((total, file) => total + statSync(file).size, 0);
}

/**
 * A consistent copy of a SQLite database into `file`, while the site runs
 * (`VACUUM INTO`, ADR 0056). The file is created empty with mode 600 first,
 * since the copy holds personal data; a copy that fails leaves no file.
 * Postgres is copied with its own tools (`pg_dump`), never by the CMS.
 */
export async function copySqliteDatabase(database: Database, file: string): Promise<void> {
  const handle = drizzleOf(database);
  if (handle.dialect !== "sqlite") throw new Error("Only a SQLite database is copied by the CMS");
  closeSync(openSync(file, "wx", 0o600));
  try {
    await handle.queue(() => {
      handle.client.prepare("VACUUM INTO ?").run(file);
    });
  } catch (error) {
    rmSync(file, { force: true });
    throw error;
  }
}

/**
 * The worker's code, CommonJS since an `eval` worker is one. It opens its own
 * connection, waits up to 10 s for a writer, and copies with `VACUUM INTO`.
 */
const WORKER = `
const { workerData, parentPort } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(workerData.source, { readOnly: true });
try {
  db.exec("PRAGMA busy_timeout = 10000");
  db.prepare("VACUUM INTO ?").run(workerData.target);
  parentPort.postMessage({ ok: true });
} catch (error) {
  parentPort.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) });
} finally {
  db.close();
}
`;

/**
 * A consistent copy of a SQLite database file into `target`, made in a worker
 * thread with its own connection (ADR 0060): `VACUUM INTO` is synchronous, and
 * in the server's thread it would stop the site while it runs. The target is
 * created empty with mode 600 first; a copy that fails leaves no file.
 */
export async function copySqliteFileInWorker(source: string, target: string): Promise<void> {
  closeSync(openSync(target, "wx", 0o600));
  // VACUUM INTO refuses a file that is not empty; an empty one it fills, keeping its mode.
  try {
    await new Promise<void>((resolve, reject) => {
      const worker = new Worker(WORKER, { eval: true, workerData: { source, target } });
      let settled = false;
      worker.once("message", (message: { ok: boolean; message?: string }) => {
        settled = true;
        if (message.ok) resolve();
        else
          reject(
            new Error(`The database could not be copied: ${message.message ?? "unknown error"}`),
          );
      });
      worker.once("error", (error) => {
        settled = true;
        reject(error);
      });
      worker.once("exit", (code) => {
        if (!settled) reject(new Error(`The database copy stopped (exit code ${code})`));
      });
    });
  } catch (error) {
    rmSync(target, { force: true });
    throw error;
  }
}

/**
 * The storage keys of every file of a storage and their variants, and a bound
 * of their bytes (twice the originals'), read from a SQLite database file
 * (a backup's copy, ADR 0060) with a read-only connection.
 */
export function mediaKeysInSqliteFile(
  file: string,
  storage: string,
): { keys: string[]; bytes: number } {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = db
      .prepare(
        "SELECT storage_key, size, variants FROM cms_media WHERE storage = ? ORDER BY storage_key",
      )
      .all(storage) as { storage_key: string; size: number; variants: string | null }[];
    const keys: string[] = [];
    let bytes = 0;
    for (const row of rows) {
      keys.push(row.storage_key);
      bytes += Number(row.size) * 2;
      const stored: unknown = row.variants === null ? [] : JSON.parse(row.variants);
      // `{ recipe, items }`, or the bare list of older rows (ADR 0023, amended).
      const variants: unknown =
        typeof stored === "object" && stored !== null && !Array.isArray(stored)
          ? Reflect.get(stored, "items")
          : stored;
      if (!Array.isArray(variants)) continue;
      for (const variant of variants) {
        if (typeof variant === "object" && variant !== null && "key" in variant) {
          if (typeof variant.key === "string") keys.push(variant.key);
        }
      }
    }
    return { keys, bytes };
  } finally {
    db.close();
  }
}

const tableExists = (db: DatabaseSync, table: string) =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !==
  undefined;

const countOf = (db: DatabaseSync, sql: string): number =>
  Number((db.prepare(sql).get() as { n: number } | undefined)?.n ?? 0);

/**
 * What a SQLite database file already holds, for a restore that only writes
 * onto an empty site (ADR 0060): its users and the entries someone wrote. A
 * database without the tables yet (a new file) holds nothing.
 */
export function sqliteSiteContents(file: string): { users: number; authoredEntries: number } {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return {
      users: tableExists(db, "cms_users") ? countOf(db, "SELECT COUNT(*) AS n FROM cms_users") : 0,
      authoredEntries: tableExists(db, "cms_entries")
        ? countOf(db, "SELECT COUNT(*) AS n FROM cms_entries WHERE author IS NOT NULL")
        : 0,
    };
  } finally {
    db.close();
  }
}

/**
 * Whether another process holds a SQLite database open (ADR 0060). A server
 * keeps its connection open in WAL mode, and while it does, leaving WAL mode
 * fails with "database is locked", even when the server is idle; after a
 * crash it succeeds. It switches the file to rollback-journal mode: only for
 * a database about to be replaced.
 */
export function sqliteFileInUse(file: string, waitMs = 200): boolean {
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(waitMs))}`);
    db.prepare("PRAGMA journal_mode = DELETE").get();
    return false;
  } catch (error) {
    if (error instanceof Error && /locked|busy/i.test(error.message)) return true;
    throw error;
  } finally {
    db.close();
  }
}

export interface RestoredSqlitePreparation {
  /** The id of the key the restored site will use; `null` without one. */
  keyId: string | null;
  /** Deletes the values encrypted with another key, listed in `lostSecretsSetting`. */
  withoutKey: boolean;
  /** Names of the jobs of queued mail, dropped (`cms:mail`). */
  mailJob: string;
  /** Settings of the past that a restore resets: their keys start with one of these. */
  resetSettingPrefixes: readonly string[];
  /** Where the names of the secrets to write again are kept: not exported. */
  lostSecretsSetting: string;
}

const ENCRYPTED = /^v1:([^:]+):/;

/**
 * Prepares the database extracted from a backup before it is put in place
 * (ADR 0060), never the site's own: deletes the sessions and the queued mail,
 * resets the settings of the past and, without the key, deletes one by one
 * the values encrypted with another one. Plugins' secrets of plugins no
 * longer installed are deleted without being listed.
 */
export function prepareRestoredSqliteFile(
  file: string,
  options: RestoredSqlitePreparation,
): { sessions: number; mail: number; lostSecrets: string[]; unreadable: number } {
  const db = new DatabaseSync(file);
  try {
    // It becomes the site's database: synced as the site's own commits are.
    db.exec(`PRAGMA synchronous = ${SQLITE_SYNCHRONOUS}`);
    db.exec("BEGIN");
    const sessions = tableExists(db, "cms_sessions")
      ? Number(db.prepare("DELETE FROM cms_sessions").run().changes)
      : 0;
    const mail = tableExists(db, "cms_jobs")
      ? Number(db.prepare("DELETE FROM cms_jobs WHERE name = ?").run(options.mailJob).changes)
      : 0;
    for (const prefix of options.resetSettingPrefixes) {
      db.prepare("DELETE FROM cms_settings WHERE substr(key, 1, ?) = ?").run(prefix.length, prefix);
    }
    const lostSecrets: string[] = [];
    let unreadable = 0;
    if (options.withoutKey) {
      const installed = new Set(
        tableExists(db, "cms_plugins")
          ? (
              db.prepare("SELECT name FROM cms_plugins WHERE status <> 'uninstalled'").all() as {
                name: string;
              }[]
            ).map((row) => row.name)
          : [],
      );
      const rows = db.prepare("SELECT key, value FROM cms_settings").all() as {
        key: string;
        value: string;
      }[];
      for (const row of rows) {
        let value: unknown;
        try {
          value = JSON.parse(row.value);
        } catch {
          continue;
        }
        if (typeof value !== "object" || value === null || !("$encrypted" in value)) continue;
        const sealed = value.$encrypted;
        const keyId = typeof sealed === "string" ? ENCRYPTED.exec(sealed)?.[1] : undefined;
        if (keyId !== undefined && keyId === options.keyId) continue;
        db.prepare("DELETE FROM cms_settings WHERE key = ?").run(row.key);
        unreadable += 1;
        const plugin = row.key.startsWith("plugin.")
          ? row.key.slice("plugin.".length, row.key.lastIndexOf("."))
          : null;
        if (plugin === null || installed.has(plugin)) lostSecrets.push(row.key);
      }
      lostSecrets.sort();
      db.prepare(
        "INSERT INTO cms_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      ).run(options.lostSecretsSetting, JSON.stringify(lostSecrets), Date.now());
    }
    db.exec("COMMIT");
    return { sessions, mail, lostSecrets, unreadable };
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  } finally {
    db.close();
  }
}
