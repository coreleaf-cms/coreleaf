import type { ColumnDescription, ColumnType, TableDescription } from "./types.ts";

/**
 * SQL shared by both dialects. Every identifier matches `[a-z0-9_]+`, so it
 * is quoted only to be safe with reserved words.
 */

export const quote = (identifier: string): string => {
  if (!/^[a-z][a-z0-9_]*$/.test(identifier)) throw new Error(`Unsafe identifier: ${identifier}`);
  return `"${identifier}"`;
};

const list = (identifiers: string[]) => identifiers.map(quote).join(", ");

/** The SQL literal of a column's default, in one dialect. */
export type LiteralOf = (type: ColumnType, value: string | number | boolean) => string;

/** A text literal: quotes doubled. Defaults are checked to hold no NUL. */
export const textLiteral = (value: string): string => `'${value.replaceAll("'", "''")}'`;

export function columnDefinition(
  column: ColumnDescription,
  typeOf: (type: ColumnType) => string,
  literalOf?: LiteralOf,
): string {
  let fallback = "";
  if (column.default !== undefined) {
    if (literalOf === undefined) throw new Error(`No literal for the default of ${column.name}`);
    fallback = ` DEFAULT ${literalOf(column.type, column.default)}`;
  }
  return `${quote(column.name)} ${typeOf(column.type)}${fallback}${column.notNull ? " NOT NULL" : ""}`;
}

export function createTable(
  table: TableDescription,
  typeOf: (type: ColumnType) => string,
  literalOf?: LiteralOf,
): string {
  const lines = [
    ...table.columns.map((c) => columnDefinition(c, typeOf, literalOf)),
    `CONSTRAINT ${quote(table.primaryKey.name)} PRIMARY KEY (${list(table.primaryKey.columns)})`,
    ...table.foreignKeys.map(
      (fk) =>
        `CONSTRAINT ${quote(fk.name)} FOREIGN KEY (${list(fk.columns)}) REFERENCES ${quote(fk.table)} (${list(fk.foreignColumns)}) ON DELETE ${fk.onDelete.toUpperCase()}`,
    ),
  ];
  return `CREATE TABLE ${quote(table.name)} (\n  ${lines.join(",\n  ")}\n)`;
}

export function createIndexes(table: TableDescription): string[] {
  return table.indexes.map(
    (index) =>
      `CREATE ${index.unique ? "UNIQUE " : ""}INDEX ${quote(index.name)} ON ${quote(table.name)} (${list(index.columns)})`,
  );
}
