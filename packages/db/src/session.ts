import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { Sql, TransactionSql } from "postgres";
import { type Database, drizzleOf } from "./database.ts";

/**
 * Raw statements with `?` placeholders on either dialect. Internal to
 * `@coreleaf/db`: other packages use the repositories.
 */
export interface Executor {
  readonly dialect: Database["dialect"];
  all<Row>(text: string, params?: unknown[]): Promise<Row[]>;
  /** Returns the number of changed rows. */
  run(text: string, params?: unknown[]): Promise<number>;
}

declare const sessionBrand: unique symbol;

/**
 * A connection or a transaction, passed to the repositories of `@coreleaf/db`.
 * Opaque outside the package: other packages cannot run SQL with it.
 */
export interface Session {
  readonly [sessionBrand]: true;
  readonly dialect: Database["dialect"];
}

/** Internal: the executor behind a session. */
export function executorFor(session: Session): Executor {
  return session as unknown as Executor;
}

const asSession = (executor: Executor): Session => executor as unknown as Session;

/** A session that runs each statement on its own (auto-commit). */
export function sessionOf(database: Database): Session {
  return asSession(executorOf(database));
}

/** Runs each statement on its own (auto-commit). */
export function executorOf(database: Database): Executor {
  const handle = drizzleOf(database);
  if (handle.dialect === "sqlite") {
    const direct = sqliteExecutor(handle.client);
    return {
      dialect: "sqlite",
      all: (text, params) => handle.queue(() => direct.all(text, params)),
      run: (text, params) => handle.queue(() => direct.run(text, params)),
    };
  }
  return postgresExecutor(handle.client);
}

/**
 * Runs `work` in one transaction. On SQLite it holds the connection's queue
 * and starts with `BEGIN IMMEDIATE`, so writers never interleave.
 */
export async function transaction<T>(
  database: Database,
  work: (session: Session) => Promise<T>,
): Promise<T> {
  const handle = drizzleOf(database);
  if (handle.dialect === "postgres") {
    return (await handle.client.begin((tx) => work(asSession(postgresExecutor(tx))))) as T;
  }
  return handle.queue(async () => {
    handle.client.exec("BEGIN IMMEDIATE");
    try {
      const result = await work(asSession(sqliteExecutor(handle.client)));
      handle.client.exec("COMMIT");
      return result;
    } catch (error) {
      handle.client.exec("ROLLBACK");
      throw error;
    }
  });
}

function sqliteValue(value: unknown): SQLInputValue {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  return value as SQLInputValue;
}

function sqliteExecutor(client: DatabaseSync): Executor {
  return {
    dialect: "sqlite",
    all: async <Row>(text: string, params: unknown[] = []) =>
      client.prepare(text).all(...params.map(sqliteValue)) as Row[],
    run: async (text: string, params: unknown[] = []) =>
      Number(client.prepare(text).run(...params.map(sqliteValue)).changes),
  };
}

/** `?` placeholders to `$1`, `$2`… */
export function numbered(text: string): string {
  let n = 0;
  return text.replaceAll("?", () => {
    n += 1;
    return `$${n}`;
  });
}

function postgresExecutor(client: Sql | TransactionSql): Executor {
  const params = (values: unknown[]) => values.map((v) => (v === undefined ? null : v)) as never[];
  return {
    dialect: "postgres",
    all: async <Row>(text: string, values: unknown[] = []) =>
      [...(await client.unsafe(numbered(text), params(values)))] as Row[],
    run: async (text: string, values: unknown[] = []) =>
      (await client.unsafe(numbered(text), params(values))).count,
  };
}
