import type { DatabaseSync } from "node:sqlite";
import type { Sql } from "postgres";
import { type DatabaseConfig, DatabaseConfigSchema } from "./config.ts";
import { openPostgres, type PostgresDrizzle } from "./dialects/postgres/open.ts";
import { openSqlite, type SqliteDrizzle } from "./dialects/sqlite/open.ts";

/**
 * An open database. Other packages only see the dialect and the lifecycle;
 * queries go through the repositories of `@coreleaf/db` (ADR 0006).
 */
export interface Database {
  readonly dialect: DatabaseConfig["dialect"];
  /** Applies pending core migrations (drizzle-kit, ADR 0007). Run at boot. */
  migrate(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Runs work on the SQLite connection one piece at a time. There is a single
 * connection, so without it an async transaction could interleave with other
 * queries of the same process.
 */
export type SerialQueue = <T>(work: () => Promise<T> | T) => Promise<T>;

function serialQueue(): SerialQueue {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T> | T): Promise<T> => {
    const result = tail.then(() => work());
    tail = result.catch(() => undefined);
    return result;
  };
}

/** The Drizzle instance and the driver client behind a `Database`. */
export type DrizzleHandle =
  | {
      dialect: "sqlite";
      db: SqliteDrizzle;
      client: DatabaseSync;
      file: string;
      queue: SerialQueue;
    }
  | { dialect: "postgres"; db: PostgresDrizzle; client: Sql };

const handles = new WeakMap<Database, DrizzleHandle>();

/** Internal to `@coreleaf/db`: the Drizzle instance behind a `Database`. */
export function drizzleOf(database: Database): DrizzleHandle {
  const handle = handles.get(database);
  if (handle === undefined) throw new Error("Not a database opened by @coreleaf/db");
  return handle;
}

export function createDatabase(config: DatabaseConfig): Database {
  const parsed = DatabaseConfigSchema.parse(config);
  if (parsed.dialect === "sqlite") {
    const opened = openSqlite(parsed.file);
    const database: Database = {
      dialect: "sqlite",
      migrate: opened.migrate,
      close: opened.close,
    };
    handles.set(database, {
      dialect: "sqlite",
      db: opened.db,
      client: opened.client,
      file: parsed.file,
      queue: serialQueue(),
    });
    return database;
  }
  const opened = openPostgres(parsed.url);
  const database: Database = {
    dialect: "postgres",
    migrate: opened.migrate,
    close: opened.close,
  };
  handles.set(database, { dialect: "postgres", db: opened.db, client: opened.client });
  return database;
}
