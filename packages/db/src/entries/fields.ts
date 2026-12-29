import { quote } from "../collections/ddl.ts";
import type { ColumnDescription, TableDescription, TableSet } from "../collections/types.ts";
import { fromDatabaseValue, toDatabaseValue } from "../collections/values.ts";
import type { Executor } from "../session.ts";
import { uuidv7 } from "../uuid.ts";

/** Field values by field name; groups are nested objects, multiple values are arrays. */
export type FieldValues = Record<string, unknown>;

/**
 * Reads and writes the field values of a collection or singleton across its
 * main, join and child tables. The owner column identifies a row: `entry_id`
 * for collections, `locale` for singletons (ADR 0003). The main row itself is
 * created by the caller, which knows its other columns.
 */
export interface FieldStore {
  readonly main: TableDescription;
  readonly owner: string;
  /** The columns and parameters of the main row's values, for an INSERT. */
  mainInsert(
    ex: Executor,
    values: FieldValues,
  ): { columns: string[]; marks: string[]; params: unknown[] };
  /** Writes the rows of join and child tables of a new owner. */
  insertRows(ex: Executor, owner: string, values: FieldValues): Promise<void>;
  /** Changes the fields present in `values`; join and child rows are replaced. */
  update(ex: Executor, owner: string, values: FieldValues): Promise<void>;
  /** Loads the values of several owners with one query per table. */
  load(ex: Executor, owners: string[]): Promise<Map<string, FieldValues>>;
}

export function fieldStore(set: TableSet): FieldStore {
  const [main, ...others] = set.tables;
  if (main === undefined) throw new Error(`No main table for "${set.slug}"`);
  const owner = set.kind === "collection" ? "entry_id" : "locale";
  const valueColumns = main.columns.filter((c) => c.field.length > 0);

  async function insertRows(ex: Executor, id: string, values: FieldValues): Promise<void> {
    for (const table of others) await writeRows(ex, table, owner, id, values[fieldOf(table)]);
  }

  return {
    main,
    owner,
    mainInsert(ex, values) {
      return {
        columns: valueColumns.map((c) => quote(c.name)),
        marks: valueColumns.map((c) => placeholder(ex, c)),
        params: valueColumns.map((c) => columnValue(ex, c, valueAt(values, c.field))),
      };
    },
    insertRows,
    async update(ex, id, values) {
      const present = new Set(Object.keys(values));
      const columns = valueColumns.filter((c) => present.has(c.field[0] ?? ""));
      if (columns.length > 0) {
        await ex.run(
          `UPDATE ${quote(main.name)} SET ${columns.map((c) => `${quote(c.name)} = ${placeholder(ex, c)}`).join(", ")} WHERE ${quote(owner)} = ?`,
          [...columns.map((c) => columnValue(ex, c, valueAt(values, c.field))), id],
        );
      }
      for (const table of others) {
        const field = fieldOf(table);
        if (!present.has(field)) continue;
        await ex.run(`DELETE FROM ${quote(table.name)} WHERE ${quote(owner)} = ?`, [id]);
        await writeRows(ex, table, owner, id, values[field]);
      }
    },
    async load(ex, owners) {
      const values = new Map<string, FieldValues>(owners.map((id) => [id, {}]));
      if (owners.length === 0) return values;
      const marks = owners.map(() => "?").join(", ");
      const mainRows = await ex.all<Record<string, unknown>>(
        `SELECT ${[quote(owner), ...valueColumns.map((c) => readColumn(c))].join(", ")} FROM ${quote(main.name)} WHERE ${quote(owner)} IN (${marks})`,
        owners,
      );
      for (const row of mainRows) {
        const target = values.get(String(row[owner]));
        if (target === undefined) continue;
        for (const column of valueColumns) {
          setValue(
            target,
            column.field,
            fromDatabaseValue(ex.dialect, column.type, row[column.name]),
          );
        }
      }
      for (const table of others) {
        const rows = await ex.all<Record<string, unknown>>(
          `SELECT ${table.columns.map((c) => readColumn(c)).join(", ")} FROM ${quote(table.name)} WHERE ${quote(owner)} IN (${marks}) ORDER BY ${quote(owner)}, position`,
          owners,
        );
        for (const target of values.values()) target[fieldOf(table)] = [];
        for (const row of rows) {
          const list = values.get(String(row[owner]))?.[fieldOf(table)];
          if (Array.isArray(list)) list.push(readRow(ex, table, row));
        }
      }
      for (const target of values.values()) {
        for (const path of set.locations) emptyLocation(target, path);
      }
      return values;
    },
  };
}

/** Rows of a join or child table for one owner. */
async function writeRows(
  ex: Executor,
  table: TableDescription,
  owner: string,
  id: string,
  value: unknown,
): Promise<void> {
  if (!Array.isArray(value)) return;
  const own = table.columns.filter((c) => c.name !== owner);
  for (const [position, item] of value.entries()) {
    const row = own.map((column) => {
      if (column.name === "position") return position;
      if (column.name === "id" && table.role === "child") return uuidv7();
      if (table.role === "join") return columnValue(ex, column, item);
      return columnValue(ex, column, valueAt(item as FieldValues, column.field.slice(1)));
    });
    await ex.run(
      `INSERT INTO ${quote(table.name)} (${[owner, ...own.map((c) => c.name)].map(quote).join(", ")}) VALUES (${["?", ...own.map((c) => placeholder(ex, c))].join(", ")})`,
      [id, ...row],
    );
  }
}

function readRow(ex: Executor, table: TableDescription, row: Record<string, unknown>): unknown {
  if (table.role === "join") {
    const column = table.columns.find((c) => c.field.length > 0);
    return column === undefined
      ? null
      : fromDatabaseValue(ex.dialect, column.type, row[column.name]);
  }
  const item: Record<string, unknown> = {};
  for (const column of table.columns) {
    if (column.field.length > 1) {
      setValue(
        item,
        column.field.slice(1),
        fromDatabaseValue(ex.dialect, column.type, row[column.name]),
      );
    }
  }
  return item;
}

const fieldOf = (table: TableDescription): string => table.field[0] ?? "";

/** Decimals are read as text: scaled SQLite decimals can exceed `Number.MAX_SAFE_INTEGER`. */
function readColumn(column: ColumnDescription): string {
  const name = quote(column.name);
  return column.type.kind === "decimal" ? `CAST(${name} AS text) AS ${name}` : name;
}

/** JSON parameters are cast from text on Postgres: a jsonb parameter would be encoded again. */
function placeholder(ex: Executor, column: ColumnDescription): string {
  return ex.dialect === "postgres" && column.type.kind === "json" ? "CAST(? AS text)::jsonb" : "?";
}

function columnValue(ex: Executor, column: ColumnDescription, value: unknown): unknown {
  return toDatabaseValue(ex.dialect, column.type, value);
}

function valueAt(values: FieldValues, path: string[]): unknown {
  let current: unknown = values;
  for (const key of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function setValue(values: FieldValues, path: string[], value: unknown): void {
  const [first, ...rest] = path;
  if (first === undefined) return;
  if (rest.length === 0) {
    values[first] = value;
    return;
  }
  const inner = (values[first] ?? {}) as FieldValues;
  setValue(inner, rest, value);
  values[first] = inner;
}

/**
 * A `location` whose three columns are empty is `null`. Its path may go
 * through a multiple group: then each item is looked at.
 */
function emptyLocation(values: unknown, path: readonly string[]): void {
  const [first, ...rest] = path;
  if (first === undefined || values === null || typeof values !== "object") return;
  const record = values as FieldValues;
  const value = record[first];
  if (rest.length > 0) {
    for (const item of Array.isArray(value) ? value : [value]) emptyLocation(item, rest);
    return;
  }
  if (value === null || typeof value !== "object") return;
  const place = value as FieldValues;
  if (place["lat"] == null && place["lng"] == null && place["address"] == null)
    record[first] = null;
}
