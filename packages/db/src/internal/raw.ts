import { type SQL, sql } from "drizzle-orm";
import { type Database, drizzleOf } from "../database.ts";

/** Runs a statement on either dialect. Internal to `@coreleaf/db`. */
export async function execute(database: Database, statement: SQL | string): Promise<void> {
  const query = typeof statement === "string" ? sql.raw(statement) : statement;
  const handle = drizzleOf(database);
  if (handle.dialect === "sqlite") await handle.queue(() => handle.db.run(query));
  else await handle.db.execute(query);
}

/** Runs a query on either dialect and returns its rows as objects. Internal to `@coreleaf/db`. */
export async function select<Row>(database: Database, statement: SQL | string): Promise<Row[]> {
  const query = typeof statement === "string" ? sql.raw(statement) : statement;
  const handle = drizzleOf(database);
  const rows =
    handle.dialect === "sqlite"
      ? await handle.queue(() => handle.db.all(query))
      : [...(await handle.db.execute(query, "objects"))];
  return rows as Row[];
}
