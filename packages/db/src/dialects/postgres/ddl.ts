import { DECIMAL_PRECISION } from "@coreleaf/schema";
import {
  columnDefinition,
  createIndexes,
  createTable,
  type LiteralOf,
  textLiteral,
} from "../../collections/ddl.ts";
import type { ColumnType, TableDescription } from "../../collections/types.ts";

/** Postgres column types (ADR 0006). */
export function postgresType(type: ColumnType): string {
  switch (type.kind) {
    case "id":
      return "uuid";
    case "text":
      return "text";
    case "json":
      return "jsonb";
    case "integer":
      return "bigint";
    case "float":
      return "double precision";
    case "decimal":
      return `numeric(${DECIMAL_PRECISION}, ${type.decimals})`;
    case "boolean":
      return "boolean";
    case "date":
      return "date";
    case "timestamp":
      return "timestamptz";
  }
}

/** Postgres literals of defaults. A decimal's text is checked by its schema. */
export const postgresLiteral: LiteralOf = (type, value) => {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (type.kind === "decimal") return `${textLiteral(String(value))}::numeric`;
  return typeof value === "number" ? String(value) : textLiteral(value);
};

export function postgresCreateTable(table: TableDescription): string[] {
  return [createTable(table, postgresType, postgresLiteral), ...createIndexes(table)];
}

export const postgresColumn = (column: TableDescription["columns"][number]) =>
  columnDefinition(column, postgresType, postgresLiteral);
