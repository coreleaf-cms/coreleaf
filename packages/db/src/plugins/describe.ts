import {
  type PluginColumnSchema,
  type PluginTable,
  type PluginTableInput,
  PluginTableSchema,
  pluginTableName,
} from "@coreleaf/schema/manifests";
import type { z } from "zod";
import { constraintName } from "../collections/names.ts";
import type { ColumnType, TableDescription } from "../collections/types.ts";

/** A plugin's declared tables, by name, as `plugin.json` declares them. */
export type PluginTables = Record<string, PluginTable>;

type PluginColumn = z.output<typeof PluginColumnSchema>;

/** Parses a declaration: defaults filled, checked as `plugin.json` is. */
export function parsePluginTables(tables: Record<string, PluginTableInput>): PluginTables {
  return Object.fromEntries(
    Object.entries(tables).map(([name, table]) => [name, PluginTableSchema.parse(table)]),
  );
}

/** The column type of generated tables that stores a plugin column. */
export function pluginColumnType(column: PluginColumn): ColumnType {
  switch (column.type) {
    case "uuid":
      return { kind: "id" };
    case "decimal":
      return { kind: "decimal", decimals: column.decimals };
    default:
      return { kind: column.type };
  }
}

/**
 * The tables of a plugin's declaration (ADR 0035), in the shape the DDL and
 * the planner of collections use. Names: `cms_p_<segment>_<table>`; indexes
 * and constraints get the hashed names of generated tables.
 */
export function describePluginTables(segment: string, tables: PluginTables): TableDescription[] {
  return Object.entries(tables).map(([name, table]) => {
    const full = pluginTableName(segment, name);
    return {
      name: full,
      role: "main",
      field: [],
      columns: Object.entries(table.columns).map(([column, declared]) => ({
        name: column,
        type: pluginColumnType(declared),
        notNull: declared.notNull,
        field: [column],
        ...("default" in declared && declared.default !== undefined
          ? { default: declared.default }
          : {}),
      })),
      primaryKey: {
        name: constraintName("pk", full),
        columns: [...table.primaryKey],
      },
      foreignKeys: table.foreignKeys.map((key) => ({
        name: constraintName("fk", full, ...key.columns),
        columns: [...key.columns],
        table: pluginTableName(segment, key.references.table),
        foreignColumns: [...key.references.columns],
        onDelete: key.onDelete,
      })),
      indexes: table.indexes.map((index) => ({
        name: constraintName(index.unique ? "uq" : "ix", full, ...index.columns),
        columns: [...index.columns],
        unique: index.unique,
      })),
    };
  });
}
