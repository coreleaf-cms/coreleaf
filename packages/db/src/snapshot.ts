import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SnapshotReference } from "./collections/apply.ts";
import { quote } from "./collections/ddl.ts";
import { type Database, drizzleOf } from "./database.ts";
import { uuidv7 } from "./uuid.ts";

const SNAPSHOT_SCHEMA = "cms_snapshots";

export interface DatabaseSnapshotOptions {
  /** SQLite: folder for the file. Default: `snapshots/` next to the database file. */
  directory?: string | undefined;
  /** Part of the file or table names, such as `import`. */
  label: string;
}

/**
 * A copy of every CMS table, as a restore point before work that spans
 * several migrations, such as a config import (ADR 0010). SQLite writes the
 * whole database with `VACUUM INTO`; Postgres copies every `cms_` table into
 * the `cms_snapshots` schema, inside one repeatable-read transaction so the
 * copies are consistent with each other.
 */
export async function snapshotDatabase(
  database: Database,
  options: DatabaseSnapshotOptions,
): Promise<SnapshotReference> {
  const handle = drizzleOf(database);
  const id = uuidv7();
  if (handle.dialect === "sqlite") {
    const directory =
      options.directory ??
      (handle.file === ":memory:" ? undefined : join(dirname(handle.file), "snapshots"));
    if (directory === undefined) {
      throw new Error("An in-memory database needs a snapshot directory");
    }
    mkdirSync(directory, { recursive: true });
    const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
    const file = join(directory, `${stamp}-${options.label}-${id}.db`);
    await handle.queue(async () => {
      handle.client.prepare("VACUUM INTO ?").run(file);
    });
    return { dialect: "sqlite", file };
  }
  const prefix = `${options.label.slice(0, 8)}${id.replaceAll("-", "").slice(-12)}`;
  const tables: { table: string; copy: string }[] = [];
  await handle.client.begin("isolation level repeatable read", async (tx) => {
    const rows = await tx.unsafe<{ name: string }[]>(
      "SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() AND tablename LIKE 'cms\\_%' ORDER BY tablename",
    );
    await tx.unsafe(`CREATE SCHEMA IF NOT EXISTS ${quote(SNAPSHOT_SCHEMA)}`);
    for (const [i, { name }] of rows.entries()) {
      const copy = `${prefix}_${i}`;
      await tx.unsafe(
        `CREATE TABLE ${quote(SNAPSHOT_SCHEMA)}.${quote(copy)} AS TABLE ${quote(name)}`,
      );
      tables.push({ table: name, copy });
    }
  });
  return { dialect: "postgres", schema: SNAPSHOT_SCHEMA, tables };
}
