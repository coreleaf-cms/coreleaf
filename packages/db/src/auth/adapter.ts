import type { BetterAuthOptions } from "better-auth";
import {
  type AdapterFactoryConfig,
  type AdapterFactoryCustomizeAdapterCreator,
  type CleanedWhere,
  createAdapterFactory,
  type DBAdapter,
} from "better-auth/adapters";
import type { Database } from "../database.ts";
import { type Executor, executorFor, executorOf, transaction } from "../session.ts";

/**
 * Better Auth's database adapter on top of the CMS executor (ADR 0014). It
 * goes through the same queue as every other statement on SQLite, so an auth
 * query never lands inside another writer's transaction, and Drizzle stays
 * inside `@coreleaf/db`.
 *
 * It is generic over Better Auth's schema: the table and column names are the
 * ones the auth options give (`modelName`, `fieldName`), so plugins with
 * tables of their own work the same way.
 */

type Value = unknown;
type FieldType = string | readonly string[] | undefined;

const quote = (identifier: string) => `"${identifier.replaceAll('"', '""')}"`;

/** JS → database. Dates are milliseconds on SQLite (as Drizzle stores them), ISO on Postgres. */
function toDatabase(executor: Executor, value: Value): Value {
  if (Array.isArray(value)) return value.map((v: Value) => toDatabase(executor, v));
  if (value instanceof Date)
    return executor.dialect === "sqlite" ? value.getTime() : value.toISOString();
  return value;
}

/** Database → JS, by the field's declared type. */
function fromDatabase(value: Value, type: FieldType): Value {
  if (value === null || value === undefined) return value;
  if (type === "date" && !(value instanceof Date)) {
    return new Date(
      typeof value === "string" && /^\d+$/.test(value) ? Number(value) : (value as never),
    );
  }
  if (type === "boolean" && typeof value !== "boolean")
    return value === 1 || value === "1" || value === true;
  if (type === "number" && typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isNaN(parsed) ? value : parsed;
  }
  if (typeof value === "bigint") return Number(value);
  return value;
}

/** Number of characters as both dialects count them (code points). */
const characters = (value: string) => [...value].length;

function creator(executor: Executor): AdapterFactoryCustomizeAdapterCreator {
  const { dialect } = executor;
  return ({ getFieldName }) => {
    const column = (modelKey: string, field: string) =>
      quote(getFieldName({ model: modelKey, field }));

    /** One condition of a where clause, with its parameters. */
    function condition(modelKey: string, where: CleanedWhere, params: Value[]): string {
      const col = column(modelKey, where.field);
      const { value, operator } = where;
      const insensitive =
        where.mode === "insensitive" &&
        (typeof value === "string" ||
          (Array.isArray(value) && value.every((v: Value) => typeof v === "string")));
      const lhs = insensitive ? `lower(${col})` : col;
      const param = (v: Value) => {
        params.push(toDatabase(executor, v));
        return insensitive ? "lower(?)" : "?";
      };
      switch (operator) {
        case "eq":
          return value === null ? `${col} IS NULL` : `${lhs} = ${param(value)}`;
        case "ne":
          return value === null ? `${col} IS NOT NULL` : `${lhs} <> ${param(value)}`;
        case "lt":
          return `${col} < ${param(value)}`;
        case "lte":
          return `${col} <= ${param(value)}`;
        case "gt":
          return `${col} > ${param(value)}`;
        case "gte":
          return `${col} >= ${param(value)}`;
        case "in":
        case "not_in": {
          const list: Value[] = Array.isArray(value) ? value : [value];
          if (list.length === 0) return operator === "in" ? "1 = 0" : "1 = 1";
          const placeholders = list.map((v) => param(v)).join(", ");
          return `${lhs} ${operator === "in" ? "IN" : "NOT IN"} (${placeholders})`;
        }
        case "contains":
        case "starts_with":
        case "ends_with": {
          // Position functions instead of LIKE: no wildcard escaping, and SQLite's
          // LIKE would ignore case even in sensitive mode.
          const text = String(value);
          const n = characters(text);
          if (operator === "contains") {
            return dialect === "sqlite"
              ? `instr(${lhs}, ${param(text)}) > 0`
              : `strpos(${lhs}, ${param(text)}) > 0`;
          }
          if (operator === "starts_with") return `substr(${lhs}, 1, ${n}) = ${param(text)}`;
          return dialect === "sqlite"
            ? `substr(${lhs}, -${n}) = ${param(text)}`
            : `right(${lhs}, ${n}) = ${param(text)}`;
        }
        default:
          throw new Error(`Unsupported where operator: ${String(operator)}`);
      }
    }

    /** `AND` conditions, then the `OR` conditions as one group (as Better Auth's adapters do). */
    function whereClause(modelKey: string, where: CleanedWhere[] | undefined, params: Value[]) {
      if (where === undefined || where.length === 0) return "";
      const and = where
        .filter((w) => w.connector !== "OR")
        .map((w) => condition(modelKey, w, params));
      const or = where
        .filter((w) => w.connector === "OR")
        .map((w) => condition(modelKey, w, params));
      const parts = [...and];
      if (or.length > 0) parts.push(`(${or.join(" OR ")})`);
      return ` WHERE ${parts.join(" AND ")}`;
    }

    const assignments = (values: Record<string, Value>, params: Value[]) =>
      Object.entries(values)
        .filter(([, v]) => v !== undefined)
        .map(([key, v]) => {
          params.push(toDatabase(executor, v));
          return `${quote(key)} = ?`;
        });

    /** The selected columns, or every column. */
    const columns = (modelKey: string, select: string[] | undefined) =>
      select === undefined || select.length === 0
        ? "*"
        : select.map((field) => column(modelKey, field)).join(", ");

    /** Restricts a statement to the first row matching `where`. */
    function firstRow(model: string, modelKey: string, where: CleanedWhere[], params: Value[]) {
      const id = column(modelKey, "id");
      return `${id} IN (SELECT ${id} FROM ${quote(model)}${whereClause(modelKey, where, params)} LIMIT 1)`;
    }

    return {
      async create({ model, data }) {
        const entries = Object.entries(data).filter(([, v]) => v !== undefined);
        const params = entries.map(([, v]) => toDatabase(executor, v));
        const [row] = await executor.all<Record<string, Value>>(
          `INSERT INTO ${quote(model)} (${entries.map(([k]) => quote(k)).join(", ")}) VALUES (${entries.map(() => "?").join(", ")}) RETURNING *`,
          params,
        );
        return row as typeof data;
      },

      async findOne({ model, modelKey = model, where, select }) {
        const params: Value[] = [];
        const [row] = await executor.all<Record<string, Value>>(
          `SELECT ${columns(modelKey, select)} FROM ${quote(model)}${whereClause(modelKey, where, params)} LIMIT 1`,
          params,
        );
        return (row ?? null) as never;
      },

      async findMany({ model, modelKey = model, where, limit, offset, sortBy, select }) {
        const params: Value[] = [];
        let text = `SELECT ${columns(modelKey, select)} FROM ${quote(model)}${whereClause(modelKey, where, params)}`;
        const max = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : null;
        const skip = Math.max(0, Math.trunc(offset ?? 0));
        // Ties, and pages asked for without an order, fall back to the id:
        // otherwise a page could skip or repeat rows.
        const id = column(modelKey, "id");
        if (sortBy !== undefined) {
          const direction = sortBy.direction === "desc" ? "DESC" : "ASC";
          const field = column(modelKey, sortBy.field);
          text += ` ORDER BY ${field} ${direction}${field === id ? "" : `, ${id} ${direction}`}`;
        } else if (max !== null || skip > 0) {
          text += ` ORDER BY ${id}`;
        }
        if (max !== null) text += ` LIMIT ${max}`;
        else if (skip > 0) text += dialect === "sqlite" ? " LIMIT -1" : " LIMIT ALL";
        if (skip > 0) text += ` OFFSET ${skip}`;
        return (await executor.all<Record<string, Value>>(text, params)) as never[];
      },

      async count({ model, modelKey = model, where }) {
        const params: Value[] = [];
        const [row] = await executor.all<{ n: Value }>(
          `SELECT count(*) AS n FROM ${quote(model)}${whereClause(modelKey, where, params)}`,
          params,
        );
        return Number(row?.n ?? 0);
      },

      async update({ model, modelKey = model, where, update }) {
        if (where.length === 0) return null;
        const params: Value[] = [];
        const sets = assignments(update as Record<string, Value>, params);
        if (sets.length === 0) {
          const [row] = await executor.all<Record<string, Value>>(
            `SELECT * FROM ${quote(model)}${whereClause(modelKey, where, params)} LIMIT 1`,
            params,
          );
          return (row ?? null) as never;
        }
        const [row] = await executor.all<Record<string, Value>>(
          `UPDATE ${quote(model)} SET ${sets.join(", ")} WHERE ${firstRow(model, modelKey, where, params)} RETURNING *`,
          params,
        );
        return (row ?? null) as never;
      },

      async updateMany({ model, modelKey = model, where, update }) {
        const params: Value[] = [];
        const sets = assignments(update, params);
        if (sets.length === 0) return 0;
        return executor.run(
          `UPDATE ${quote(model)} SET ${sets.join(", ")}${whereClause(modelKey, where, params)}`,
          params,
        );
      },

      async delete({ model, modelKey = model, where }) {
        const params: Value[] = [];
        await executor.run(
          `DELETE FROM ${quote(model)}${whereClause(modelKey, where, params)}`,
          params,
        );
      },

      async deleteMany({ model, modelKey = model, where }) {
        const params: Value[] = [];
        return executor.run(
          `DELETE FROM ${quote(model)}${whereClause(modelKey, where, params)}`,
          params,
        );
      },

      async consumeOne({ model, modelKey = model, where }) {
        const params: Value[] = [];
        const [row] = await executor.all<Record<string, Value>>(
          `DELETE FROM ${quote(model)} WHERE ${firstRow(model, modelKey, where, params)} RETURNING *`,
          params,
        );
        return (row ?? null) as never;
      },

      async incrementOne({ model, modelKey = model, where, increment, set }) {
        const params: Value[] = [];
        const sets = assignments((set ?? {}) as Record<string, Value>, params);
        for (const [field, delta] of Object.entries(increment)) {
          sets.push(`${quote(field)} = ${quote(field)} + ?`);
          params.push(delta);
        }
        const [row] = await executor.all<Record<string, Value>>(
          `UPDATE ${quote(model)} SET ${sets.join(", ")} WHERE ${firstRow(model, modelKey, where, params)} RETURNING *`,
          params,
        );
        return (row ?? null) as never;
      },
    };
  };
}

export interface AuthAdapterOptions {
  /** Better Auth's adapter debug logs. */
  debugLogs?: boolean | undefined;
}

/** The Better Auth `database` option for a CMS database. */
export function authAdapter(
  database: Database,
  adapterOptions: AuthAdapterOptions = {},
): (options: BetterAuthOptions) => DBAdapter<BetterAuthOptions> {
  let current: BetterAuthOptions = {};
  const config: AdapterFactoryConfig = {
    adapterId: "cms",
    adapterName: "CMS adapter",
    debugLogs: adapterOptions.debugLogs ?? false,
    supportsDates: true,
    supportsBooleans: true,
    supportsJSON: false,
    supportsArrays: false,
    supportsNumericIds: false,
    supportsUUIDs: false,
    customTransformInput: ({ data }) => data,
    customTransformOutput: ({ data, fieldAttributes }) => fromDatabase(data, fieldAttributes.type),
    transaction: (callback) =>
      transaction(database, (session) =>
        callback(
          createAdapterFactory({
            config: { ...config, transaction: false },
            adapter: creator(executorFor(session)),
          })(current),
        ),
      ),
  };
  const factory = createAdapterFactory({ config, adapter: creator(executorOf(database)) });
  return (options) => {
    current = options;
    return factory(options);
  };
}
