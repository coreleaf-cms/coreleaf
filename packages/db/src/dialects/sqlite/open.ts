import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-sqlite";
import { migrate } from "drizzle-orm/node-sqlite/migrator";
import { CORE_MIGRATIONS_TABLE } from "../../names.ts";

const MIGRATIONS = fileURLToPath(new URL("../../../migrations/sqlite", import.meta.url));

export type SqliteDrizzle = ReturnType<typeof drizzle>;

/**
 * Applies the migrations with foreign keys off, as SQLite's procedure for
 * schema changes asks: drizzle-kit rebuilds a table to change a constraint
 * (copy, `DROP TABLE`, rename), and its own `PRAGMA foreign_keys=OFF` does
 * nothing inside the migrator's transaction, so dropping a parent table would
 * run its `ON DELETE` actions on every child row. The keys are checked once
 * the migrations are in, and a violation stops the boot.
 */
export function migrateSqlite(
  client: DatabaseSync,
  db: SqliteDrizzle,
  migrationsFolder: string = MIGRATIONS,
): void {
  client.exec("PRAGMA foreign_keys = OFF");
  try {
    migrate(db, { migrationsFolder, migrationsTable: CORE_MIGRATIONS_TABLE });
    const broken = client.prepare("PRAGMA foreign_key_check").all();
    if (broken.length > 0) {
      throw new Error(
        `The migrations left ${broken.length} rows whose foreign key points nowhere: ${JSON.stringify(broken.slice(0, 5))}`,
      );
    }
  } finally {
    client.exec("PRAGMA foreign_keys = ON");
  }
}

/**
 * `synchronous` is FULL whatever SQLite's compile-time default: each commit
 * is synced to the disk, so a power cut never loses a committed write. In
 * WAL mode, NORMAL would sync only at checkpoints, and a cut could undo the
 * last commits.
 */
export const SQLITE_SYNCHRONOUS = "FULL";

export function openSqlite(file: string) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const client = new DatabaseSync(file);
  client.exec("PRAGMA foreign_keys = ON");
  client.exec("PRAGMA busy_timeout = 5000");
  if (file !== ":memory:") client.exec("PRAGMA journal_mode = WAL");
  client.exec(`PRAGMA synchronous = ${SQLITE_SYNCHRONOUS}`);
  const db = drizzle({ client });
  return {
    db,
    client,
    migrate: async (): Promise<void> => {
      migrateSqlite(client, db);
    },
    close: async (): Promise<void> => {
      client.close();
    },
  };
}
