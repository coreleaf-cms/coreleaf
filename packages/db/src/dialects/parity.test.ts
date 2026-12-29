import { getTableName } from "drizzle-orm";
import { getTableConfig as pgTableConfig } from "drizzle-orm/pg-core";
import { getTableConfig as sqliteTableConfig } from "drizzle-orm/sqlite-core";
import { describe, expect, it } from "vitest";
import * as pg from "./postgres/schema.ts";
import * as sqlite from "./sqlite/schema.ts";

/** A dialect-neutral shape of a table, for comparing both definitions (ADR 0006). */
type Config = ReturnType<typeof sqliteTableConfig> | ReturnType<typeof pgTableConfig>;

function describeTable(config: Config) {
  return {
    name: config.name,
    columns: config.columns
      .map((c) => ({ name: c.name, notNull: c.notNull, primary: c.primary, unique: c.isUnique }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    primaryKeys: config.primaryKeys.map((pk) => pk.columns.map((c) => c.name)),
    indexes: config.indexes
      .map((i) => ({
        name: i.config.name,
        unique: i.config.unique,
        partial: i.config.where !== undefined,
        columns: i.config.columns.map((c) => ("name" in c ? c.name : "<expression>")),
      }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name))),
    foreignKeys: config.foreignKeys
      .map((fk) => {
        const ref = fk.reference();
        return {
          columns: ref.columns.map((c) => c.name),
          foreignTable: getTableName(ref.foreignTable),
          foreignColumns: ref.foreignColumns.map((c) => c.name),
          onDelete: fk.onDelete,
        };
      })
      .sort((a, b) => a.columns.join().localeCompare(b.columns.join())),
    checks: config.checks.map((c) => c.name).sort(),
  };
}

const sqliteTables = new Map(Object.entries(sqlite));
const pgTables = new Map(Object.entries(pg));

describe("core tables parity", () => {
  it("defines the same tables in both dialects", () => {
    expect([...pgTables.keys()].sort()).toEqual([...sqliteTables.keys()].sort());
  });

  for (const [key, table] of sqliteTables) {
    it(`defines ${key} the same way in both dialects`, () => {
      const other = pgTables.get(key);
      expect(other).toBeDefined();
      if (other === undefined) return;
      expect(describeTable(pgTableConfig(other))).toEqual(describeTable(sqliteTableConfig(table)));
    });
  }

  it("prefixes every core table with cms_", () => {
    for (const table of sqliteTables.values()) {
      expect(sqliteTableConfig(table).name).toMatch(/^cms_[a-z_]+$/);
    }
  });
});
