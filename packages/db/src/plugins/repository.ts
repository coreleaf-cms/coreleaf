import { z } from "zod";
import { quote } from "../collections/ddl.ts";
import type { ColumnType, TableDescription } from "../collections/types.ts";
import { fromDatabaseValue, toDatabaseValue } from "../collections/values.ts";
import type { Database } from "../database.ts";
import { executorFor, executorOf, type Session } from "../session.ts";
import { describePluginTables, type PluginTables } from "./describe.ts";

/** A value of a plugin's column, as the plugin reads and writes it. */
export type PluginValue = z.infer<ReturnType<typeof z.json>>;
export type PluginRow = Record<string, PluginValue>;

/** Rows a select returns at most when no limit is given, and the highest limit. */
export const PLUGIN_SELECT_DEFAULT_LIMIT = 100;
export const PLUGIN_SELECT_MAX_LIMIT = 1000;

/**
 * How a select is ordered (ADR 0035): by the columns of the primary key or of
 * an index that follow the `where`'s, so the database reads the index.
 */
export interface PluginSelectOrder {
  readonly columns: readonly string[];
  readonly direction?: "asc" | "desc" | undefined;
}

export interface PluginSelectOptions {
  limit?: number | undefined;
  /** By default, the primary key, ascending. */
  order?: PluginSelectOrder | undefined;
  /**
   * The values of `order.columns` of the last row read: the next page starts
   * after it (keyset pagination). The order must hold every primary key column.
   */
  after?: PluginRow | undefined;
  session?: Session | undefined;
}

/**
 * The only way a plugin reaches its tables (ADR 0035): equality filters on
 * the columns of its primary key or of an index, orders and ranges on the
 * columns that follow in it, and values checked against its declaration. It
 * cannot name another plugin's tables or the core's.
 */
export interface PluginTableRepository {
  insert(table: string, row: PluginRow, session?: Session): Promise<void>;
  /**
   * `where` covers the leading columns of the primary key or of an index;
   * it may be empty when `order` starts one.
   */
  select(table: string, where: PluginRow, options?: PluginSelectOptions): Promise<PluginRow[]>;
  /** The rows `where` matches; an empty `where` counts the table. */
  count(table: string, where: PluginRow, session?: Session): Promise<number>;
  update(table: string, where: PluginRow, values: PluginRow, session?: Session): Promise<number>;
  /**
   * `below` deletes only rows whose one column, the next after `where`'s in
   * the primary key or an index, is lower than its value (a retention).
   */
  delete(
    table: string,
    where: PluginRow,
    options?: { below?: PluginRow | undefined; session?: Session | undefined },
  ): Promise<number>;
}

const DECIMAL = /^-?\d+(?:\.(\d+))?$/;

function valueSchema(type: ColumnType): z.ZodType {
  switch (type.kind) {
    case "id":
      return z.uuid();
    case "text":
      return z.string().max(1_000_000);
    case "integer":
      return z.int();
    case "float":
      return z.number().refine(Number.isFinite, { message: "Expected a finite number" });
    case "decimal":
      return z
        .union([z.string(), z.number()])
        .transform((value) => (typeof value === "number" ? value.toFixed(type.decimals) : value))
        .refine((value) => {
          const match = DECIMAL.exec(value);
          return match !== null && (match[1]?.length ?? 0) <= type.decimals;
        }, `Expected a decimal with at most ${type.decimals} decimal places`);
    case "boolean":
      return z.boolean();
    case "date":
      return z.iso.date();
    case "timestamp":
      return z.iso.datetime({ offset: true });
    case "json":
      return z.json();
  }
}

/** The repository of a plugin's tables, built from its declaration and its segment. */
export function pluginTableRepository(
  database: Database,
  plugin: { name: string; segment: string; tables: PluginTables },
): PluginTableRepository {
  const tables = new Map(
    describePluginTables(plugin.segment, plugin.tables).map((table, i) => [
      Object.keys(plugin.tables)[i] as string,
      table,
    ]),
  );
  const tableOf = (name: string): TableDescription => {
    const table = Object.hasOwn(plugin.tables, name) ? tables.get(name) : undefined;
    if (table === undefined) throw new Error(`No table "${name}" in the plugin "${plugin.name}"`);
    return table;
  };
  const executor = (session?: Session) =>
    session === undefined ? executorOf(database) : executorFor(session);

  /** Checks and converts values; `required` asks for every notNull column. */
  const values = (table: TableDescription, row: PluginRow, required: boolean) => {
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      throw new Error("Expected an object of column values");
    }
    const converted: [string, unknown, ColumnType][] = [];
    for (const [name, value] of Object.entries(row)) {
      const column = table.columns.find((c) => c.name === name);
      if (column === undefined) throw new Error(`No column "${name}" in "${table.name}"`);
      if (value === null) {
        if (column.notNull) throw new Error(`"${name}" cannot be null`);
        converted.push([name, null, column.type]);
        continue;
      }
      const parsed = valueSchema(column.type).safeParse(value);
      if (!parsed.success) {
        throw new Error(`Invalid value for "${name}": ${parsed.error.issues[0]?.message ?? ""}`);
      }
      converted.push([
        name,
        toDatabaseValue(database.dialect, column.type, parsed.data),
        column.type,
      ]);
    }
    if (required) {
      for (const column of table.columns) {
        if (column.notNull && column.default === undefined && !Object.hasOwn(row, column.name)) {
          throw new Error(`"${column.name}" is required`);
        }
      }
    }
    return converted;
  };

  const placeholder = (type: ColumnType) =>
    database.dialect === "postgres" && type.kind === "json" ? "cast(? AS text)::jsonb" : "?";

  /** The keys (primary key, indexes) whose leading columns are exactly `columns`, in any order. */
  const keysLedBy = (table: TableDescription, columns: readonly string[]) => {
    const sorted = [...columns].sort();
    return [table.primaryKey.columns, ...table.indexes.map((index) => index.columns)].filter(
      (key) =>
        key.length >= sorted.length &&
        [...key.slice(0, sorted.length)].sort().every((c, i) => c === sorted[i]),
    );
  };

  /**
   * The `where` as SQL. `then` lists the columns that must follow it in the
   * same key (an order, a range); an empty `where` is allowed only with them.
   */
  const filter = (table: TableDescription, where: PluginRow, then: readonly string[] = []) => {
    const conditions = values(table, where, false);
    const columns = conditions.map(([name]) => name);
    const allowed =
      (columns.length > 0 || then.length > 0) &&
      keysLedBy(table, columns).some((key) =>
        then.every((column, i) => key[columns.length + i] === column),
      );
    if (!allowed) {
      throw new Error(
        then.length === 0
          ? `Filter "${table.name}" on the leading columns of its primary key or of an index`
          : `Order or range "${table.name}" on the columns that follow the filter's in its primary key or an index: ${then.join(", ")}`,
      );
    }
    if (conditions.some(([, value]) => value === null))
      throw new Error("A filter value cannot be null");
    return {
      sql:
        conditions.length === 0
          ? "1 = 1"
          : conditions
              .map(([name, , type]) => `${quote(name)} = ${placeholder(type)}`)
              .join(" AND "),
      params: conditions.map(([, value]) => value),
    };
  };

  /** The values of some columns, checked and converted, in their order. */
  const columnValues = (table: TableDescription, columns: readonly string[], row: PluginRow) => {
    const keys = Object.keys(row);
    if (keys.length !== columns.length || !columns.every((column) => Object.hasOwn(row, column))) {
      throw new Error(`Give exactly the values of ${columns.join(", ")}`);
    }
    const converted = values(table, row, false);
    return columns.map((column) => {
      const found = converted.find(([name]) => name === column);
      if (found === undefined || found[1] === null) throw new Error(`"${column}" cannot be null`);
      return found;
    });
  };

  const readRow = (table: TableDescription, row: Record<string, unknown>): PluginRow =>
    Object.fromEntries(
      table.columns.map((column) => [
        column.name,
        fromDatabaseValue(database.dialect, column.type, row[column.name]) as PluginValue,
      ]),
    );

  return {
    async insert(name, row, session) {
      const table = tableOf(name);
      const columns = values(table, row, true);
      await executor(session).run(
        `INSERT INTO ${quote(table.name)} (${columns.map(([c]) => quote(c)).join(", ")}) VALUES (${columns.map(([, , type]) => placeholder(type)).join(", ")})`,
        columns.map(([, value]) => value),
      );
    },
    async select(name, where, options = {}) {
      const table = tableOf(name);
      const ordered = options.order?.columns ?? [];
      const condition = filter(table, where, ordered);
      const limit = options.limit ?? PLUGIN_SELECT_DEFAULT_LIMIT;
      if (!Number.isInteger(limit) || limit < 1 || limit > PLUGIN_SELECT_MAX_LIMIT) {
        throw new Error(`The limit is between 1 and ${PLUGIN_SELECT_MAX_LIMIT}`);
      }
      const direction = options.order?.direction === "desc" ? "DESC" : "ASC";
      const by = ordered.length > 0 ? ordered : table.primaryKey.columns;
      let sql = condition.sql;
      const params = [...condition.params];
      if (options.after !== undefined) {
        if (!table.primaryKey.columns.every((column) => by.includes(column))) {
          throw new Error(
            `Paging "${table.name}" needs an order that holds its primary key: ${table.primaryKey.columns.join(", ")}`,
          );
        }
        const after = columnValues(table, by, options.after);
        // A row value: the next rows in the order, by every column at once.
        sql += ` AND (${by.map(quote).join(", ")}) ${direction === "DESC" ? "<" : ">"} (${after.map(([, , type]) => placeholder(type)).join(", ")})`;
        params.push(...after.map(([, value]) => value));
      }
      const order = by.map((column) => `${quote(column)} ${direction}`).join(", ");
      const rows = await executor(options.session).all<Record<string, unknown>>(
        `SELECT ${table.columns.map((c) => quote(c.name)).join(", ")} FROM ${quote(table.name)} WHERE ${sql} ORDER BY ${order} LIMIT ${limit}`,
        params,
      );
      return rows.map((row) => readRow(table, row));
    },
    async count(name, where, session) {
      const table = tableOf(name);
      const condition =
        Object.keys(where).length === 0 ? { sql: "1 = 1", params: [] } : filter(table, where);
      const [row] = await executor(session).all<{ count: number | string }>(
        `SELECT count(*) AS count FROM ${quote(table.name)} WHERE ${condition.sql}`,
        condition.params,
      );
      return Number(row?.count ?? 0);
    },
    async update(name, where, changes, session) {
      const table = tableOf(name);
      const condition = filter(table, where);
      const set = values(table, changes, false);
      if (set.length === 0) return 0;
      return executor(session).run(
        `UPDATE ${quote(table.name)} SET ${set.map(([c, , type]) => `${quote(c)} = ${placeholder(type)}`).join(", ")} WHERE ${condition.sql}`,
        [...set.map(([, value]) => value), ...condition.params],
      );
    },
    async delete(name, where, options = {}) {
      const table = tableOf(name);
      const { below, session } = options;
      const range = below === undefined ? [] : Object.keys(below);
      if (range.length > 1) throw new Error("A range is on one column");
      const condition = filter(table, where, range);
      let sql = condition.sql;
      const params = [...condition.params];
      if (below !== undefined) {
        const [[column, value, type]] = columnValues(table, range, below) as [
          [string, unknown, ColumnType],
        ];
        sql += ` AND ${quote(column)} < ${placeholder(type)}`;
        params.push(value);
      }
      return executor(session).run(`DELETE FROM ${quote(table.name)} WHERE ${sql}`, params);
    },
  };
}
