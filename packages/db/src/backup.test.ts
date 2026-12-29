import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { copySqliteDatabase, coreMigrationsState, sqliteDatabaseBytes } from "./backup.ts";
import { createDatabase, type Database } from "./database.ts";
import { CORE_MIGRATIONS_TABLE } from "./names.ts";
import { executeTestStatement, openTestDatabase, testDialects } from "./testing.ts";

const folders: string[] = [];
const opened: Database[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((database) => database.close()));
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function sqliteFile(): { folder: string; database: Database } {
  const folder = mkdtempSync(join(tmpdir(), "cms-backup-"));
  folders.push(folder);
  const database = createDatabase({ dialect: "sqlite", file: join(folder, "cms.db") });
  opened.push(database);
  return { folder, database };
}

describe.each(testDialects())("coreMigrationsState on %s", (dialect) => {
  it("finds none pending once migrated, and the one a database lacks", async () => {
    const test = await openTestDatabase(dialect);
    try {
      const migrated = await coreMigrationsState(test.database);
      expect(migrated.pending).toEqual([]);
      expect(migrated.applied).toBeGreaterThan(20);
      // As a site of the previous version: its last migration not applied yet.
      await executeTestStatement(
        test.database,
        `DELETE FROM "${CORE_MIGRATIONS_TABLE}" WHERE name = '20261221184704_last_sign_in'`,
      );
      expect(await coreMigrationsState(test.database)).toEqual({
        applied: migrated.applied - 1,
        pending: ["20261221184704_last_sign_in"],
      });
    } finally {
      await test.dispose();
    }
  });
});

describe("coreMigrationsState on a new SQLite database", () => {
  it("has nothing applied and every migration pending", async () => {
    const { database } = sqliteFile();
    const state = await coreMigrationsState(database);
    expect(state.applied).toBe(0);
    expect(state.pending.length).toBeGreaterThan(20);
    expect(state.pending).toEqual([...state.pending].sort());
  });
});

describe("copySqliteDatabase", () => {
  it("copies a running database into a file only its owner reads", async () => {
    const { folder, database } = sqliteFile();
    await database.migrate();
    const file = join(folder, "copy.db");
    await copySqliteDatabase(database, file);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const copy = new DatabaseSync(file, { readOnly: true });
    try {
      const tables = copy
        .prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = ?")
        .get(CORE_MIGRATIONS_TABLE);
      expect(tables?.["n"]).toBe(1);
    } finally {
      copy.close();
    }
    expect(sqliteDatabaseBytes(database)).toBeGreaterThan(0);
  });

  it("never writes over a file, and leaves none when the copy fails", async () => {
    const { folder, database } = sqliteFile();
    await database.migrate();
    const taken = join(folder, "taken.db");
    writeFileSync(taken, "mine");
    await expect(copySqliteDatabase(database, taken)).rejects.toThrow(/EEXIST/);
    const unreachable = join(folder, "missing-folder", "copy.db");
    await expect(copySqliteDatabase(database, unreachable)).rejects.toThrow();
    await database.close();
    opened.splice(0);
    const afterClose = join(folder, "closed.db");
    await expect(copySqliteDatabase(database, afterClose)).rejects.toThrow();
    expect(() => statSync(afterClose)).toThrow(/ENOENT/);
  });
});
