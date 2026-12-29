/**
 * Dialect-neutral description of the tables that store a collection or a
 * singleton (ADR 0003, ADR 0007). The DDL emitters of each dialect and the
 * migration diff work on this shape, never on the field definitions directly.
 */

export type ColumnType =
  | { kind: "id" }
  | { kind: "text" }
  | { kind: "json" }
  | { kind: "integer" }
  | { kind: "float" }
  | { kind: "decimal"; decimals: number }
  | { kind: "boolean" }
  | { kind: "date" }
  | { kind: "timestamp" };

export type OnDelete = "cascade" | "set null" | "restrict";

export interface ForeignKeyDescription {
  name: string;
  columns: string[];
  table: string;
  foreignColumns: string[];
  onDelete: OnDelete;
}

export interface IndexDescription {
  name: string;
  columns: string[];
  unique: boolean;
}

export interface ColumnDescription {
  name: string;
  type: ColumnType;
  notNull: boolean;
  /** Path of the field (and subfield) the column stores; empty for structural columns. */
  field: string[];
  /** A constant the database fills in (plugin tables, ADR 0035), as the API writes it. */
  default?: string | number | boolean | undefined;
}

/**
 * - `main`: one row per entry (`cms_c_*`) or per locale (`cms_s_*`).
 * - `join`: the values of a multiple field, one row per value.
 * - `child`: the items of a multiple `group`, one row per item.
 */
export type TableRole = "main" | "join" | "child";

export interface TableDescription {
  name: string;
  role: TableRole;
  /** Path of the field the table stores; empty for the main table. */
  field: string[];
  columns: ColumnDescription[];
  primaryKey: { name: string; columns: string[] };
  foreignKeys: ForeignKeyDescription[];
  indexes: IndexDescription[];
}

export interface TableSet {
  kind: "collection" | "singleton";
  slug: string;
  /** The main table first, then join and child tables in field order. */
  tables: TableDescription[];
  /**
   * The paths of `location` values (`["venue"]`, `["branch", "place"]`):
   * three columns each, read back as `null` when all three are empty.
   */
  locations: string[][];
}
