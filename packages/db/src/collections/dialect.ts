import type { Database } from "../database.ts";
import { postgresCreateTable } from "../dialects/postgres/ddl.ts";
import { sqliteCreateTable } from "../dialects/sqlite/ddl.ts";
import type { TableSet } from "./types.ts";

/** The statements that create every table of a set, in dependency order. */
export function createTableSetStatements(dialect: Database["dialect"], set: TableSet): string[] {
  const create = dialect === "sqlite" ? sqliteCreateTable : postgresCreateTable;
  return set.tables.flatMap(create);
}
