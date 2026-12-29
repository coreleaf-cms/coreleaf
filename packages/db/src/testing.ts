import { DatabaseSync } from "node:sqlite";
import postgres from "postgres";
import { createDatabase, type Database } from "./database.ts";
import { execute } from "./internal/raw.ts";
import { executorOf } from "./session.ts";
import { uuidv7 } from "./uuid.ts";

/**
 * Test helpers shared by the suites of `@coreleaf/db` and `@coreleaf/core` (ADR 0006).
 * SQLite always runs, in memory. Postgres runs when `CMS_TEST_DATABASE_URL`
 * is set; every opened database is a fresh Postgres database, dropped on dispose.
 */

export type TestDialect = Database["dialect"];

export interface TestDatabase {
  database: Database;
  dispose(): Promise<void>;
}

const postgresUrl = (): string | undefined => {
  const { CMS_TEST_DATABASE_URL: url } = process.env;
  return url === undefined || url === "" ? undefined : url;
};

/** The dialects to run against in this environment. */
export function testDialects(): TestDialect[] {
  return postgresUrl() === undefined ? ["sqlite"] : ["sqlite", "postgres"];
}

/**
 * The URL of a new, empty database of the dialect (`CMS_DATABASE_URL` form),
 * for tests that boot a whole server. SQLite needs a folder for its file;
 * a Postgres database is created, and dropped on dispose.
 */
export async function createTestDatabaseUrl(
  dialect: TestDialect,
  folder: string,
): Promise<{ url: string; dispose(): Promise<void> }> {
  if (dialect === "sqlite") {
    return { url: `sqlite:${folder}/cms-${uuidv7()}.db`, dispose: async () => {} };
  }
  const baseUrl = postgresUrl();
  if (baseUrl === undefined) throw new Error("CMS_TEST_DATABASE_URL is not set");
  const name = `cms_test_${uuidv7().replaceAll("-", "")}`;
  const admin = postgres(baseUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database "${name}"`);
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    dispose: async () => {
      await admin.unsafe(`drop database if exists "${name}" with (force)`);
      await admin.end();
    },
  };
}

/** Opens an empty database of the given dialect and applies the core migrations. */
export async function openTestDatabase(dialect: TestDialect): Promise<TestDatabase> {
  if (dialect === "sqlite") {
    const database = createDatabase({ dialect: "sqlite", file: ":memory:" });
    await database.migrate();
    return { database, dispose: () => database.close() };
  }
  const created = await createTestDatabaseUrl(dialect, "");
  const database = createDatabase({ dialect: "postgres", url: created.url });
  try {
    await database.migrate();
  } catch (error) {
    await database.close();
    await created.dispose();
    throw error;
  }
  return {
    database,
    dispose: async () => {
      await database.close();
      await created.dispose();
    },
  };
}

export async function insertTestSession(database: Database, userId: string): Promise<void> {
  const ex = executorOf(database);
  const at = (date: Date) => (ex.dialect === "sqlite" ? date.getTime() : date.toISOString());
  const now = new Date();
  await ex.run(
    "INSERT INTO cms_sessions (id, user_id, token, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    [uuidv7(), userId, uuidv7(), at(new Date(now.getTime() + 3_600_000)), at(now), at(now)],
  );
}

export async function countTestSessions(database: Database, userId: string): Promise<number> {
  const [row] = await executorOf(database).all<{ n: unknown }>(
    "SELECT count(*) AS n FROM cms_sessions WHERE user_id = ?",
    [userId],
  );
  return Number(row?.n ?? 0);
}

/** The stored hash of the user's email and password account. */
export async function credentialHashOf(database: Database, userId: string): Promise<string | null> {
  const [row] = await executorOf(database).all<{ password: string | null }>(
    "SELECT password FROM cms_accounts WHERE user_id = ? AND provider_id = 'credential'",
    [userId],
  );
  return row?.password ?? null;
}

/** Runs a raw statement, for tests that need a broken or unusual database. */
export async function executeTestStatement(database: Database, statement: string): Promise<void> {
  await execute(database, statement);
}

/** Rows of a raw query, for tests that compare the stored state. */
export async function selectTestRows(
  database: Database,
  statement: string,
): Promise<Record<string, unknown>[]> {
  return executorOf(database).all<Record<string, unknown>>(statement, []);
}

/**
 * The SQL of every SQLite statement `work` prepares, in order: for tests that
 * count what a page costs. One run at a time; Postgres statements are not seen.
 */
export async function sqliteStatementsOf<T>(
  work: () => Promise<T>,
): Promise<{ result: T; statements: string[] }> {
  const original = DatabaseSync.prototype.prepare;
  const statements: string[] = [];
  DatabaseSync.prototype.prepare = function (
    this: DatabaseSync,
    ...args: Parameters<DatabaseSync["prepare"]>
  ) {
    statements.push(String(args[0]));
    return original.apply(this, args);
  };
  try {
    return { result: await work(), statements };
  } finally {
    DatabaseSync.prototype.prepare = original;
  }
}
