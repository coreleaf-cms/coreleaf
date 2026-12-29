import { type Database, drizzleOf } from "./database.ts";

/** How long `pingDatabase` waits by default: two seconds. */
export const PING_TIMEOUT_MS = 2000;

/**
 * Whether the database answers a `SELECT 1` within `timeoutMs` (ADR 0054):
 * true or false, never an error. SQLite's query runs on its queue, after the
 * work ahead of it; a stalled Postgres connection counts as no answer.
 */
export async function pingDatabase(
  database: Database,
  timeoutMs: number = PING_TIMEOUT_MS,
): Promise<boolean> {
  const handle = drizzleOf(database);
  const query =
    handle.dialect === "sqlite"
      ? handle.queue(() => handle.client.prepare("SELECT 1 AS ok").get())
      : handle.client`SELECT 1 AS ok`;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  try {
    return await Promise.race([query.then(() => true as const), timeout]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
