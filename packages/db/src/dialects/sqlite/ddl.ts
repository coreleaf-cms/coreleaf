import {
  columnDefinition,
  createIndexes,
  createTable,
  type LiteralOf,
  textLiteral,
} from "../../collections/ddl.ts";
import type { ColumnType, TableDescription } from "../../collections/types.ts";
import { scaleDecimal } from "../../collections/values.ts";

/** SQLite column types (ADR 0006). */
export function sqliteType(type: ColumnType): string {
  switch (type.kind) {
    case "id":
    case "text":
    case "json":
    case "date":
      return "TEXT";
    case "integer":
    case "decimal":
    case "boolean":
    case "timestamp":
      return "INTEGER";
    case "float":
      return "REAL";
  }
}

/** SQLite literals of defaults: decimals scaled, booleans as 1 and 0 (ADR 0006). */
export const sqliteLiteral: LiteralOf = (type, value) => {
  if (typeof value === "boolean") return value ? "1" : "0";
  if (type.kind === "decimal") return scaleDecimal(String(value), type.decimals).toString();
  return typeof value === "number" ? String(value) : textLiteral(value);
};

export function sqliteCreateTable(table: TableDescription): string[] {
  return [createTable(table, sqliteType, sqliteLiteral), ...createIndexes(table)];
}

export const sqliteColumn = (column: TableDescription["columns"][number]) =>
  columnDefinition(column, sqliteType, sqliteLiteral);
