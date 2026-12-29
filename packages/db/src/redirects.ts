import type { Database } from "./database.ts";
import { type Executor, executorOf } from "./session.ts";
import { uuidv7 } from "./uuid.ts";

/**
 * Plugins' redirect rules (ADR 0038), in `cms_redirects`. The core checks a
 * rule before it reaches this module; the unique index on source and match
 * keeps one owner per source.
 */

export type RedirectMatch = "exact" | "prefix";
export type RedirectStatus = 301 | 302;

export interface RedirectRule {
  source: string;
  match: RedirectMatch;
  destination: string;
  status: RedirectStatus;
}

export interface RedirectRecord extends RedirectRule {
  id: string;
  plugin: string;
  createdAt: Date;
  updatedAt: Date;
}

interface RedirectRow {
  id: string;
  plugin: string;
  source: string;
  match: string;
  destination: string;
  status: number | bigint;
  created_at: unknown;
  updated_at: unknown;
}

const COLUMNS = "id, plugin, source, match, destination, status, created_at, updated_at";

const date = (value: unknown): Date =>
  new Date(typeof value === "bigint" ? Number(value) : (value as number | string | Date));

const at = (dialect: Executor["dialect"], time: Date): unknown =>
  dialect === "sqlite" ? time.getTime() : time.toISOString();

const toRecord = (row: RedirectRow): RedirectRecord => ({
  id: String(row.id),
  plugin: row.plugin,
  source: row.source,
  match: row.match === "prefix" ? "prefix" : "exact",
  destination: row.destination,
  status: Number(row.status) === 302 ? 302 : 301,
  createdAt: date(row.created_at),
  updatedAt: date(row.updated_at),
});

/** Every rule, or a plugin's, by source. */
export async function listRedirects(
  database: Database,
  plugin?: string,
): Promise<RedirectRecord[]> {
  const ex = executorOf(database);
  const rows =
    plugin === undefined
      ? await ex.all<RedirectRow>(`SELECT ${COLUMNS} FROM cms_redirects ORDER BY source, match`)
      : await ex.all<RedirectRow>(
          `SELECT ${COLUMNS} FROM cms_redirects WHERE plugin = ? ORDER BY source, match`,
          [plugin],
        );
  return rows.map(toRecord);
}

/** The rule with a source and a match, of any plugin. */
export async function findRedirect(
  database: Database,
  source: string,
  match: RedirectMatch,
): Promise<RedirectRecord | null> {
  const [row] = await executorOf(database).all<RedirectRow>(
    `SELECT ${COLUMNS} FROM cms_redirects WHERE source = ? AND match = ?`,
    [source, match],
  );
  return row === undefined ? null : toRecord(row);
}

/** Adds a rule; `null` when another rule has its source and match. */
export async function insertRedirect(
  database: Database,
  plugin: string,
  rule: RedirectRule,
): Promise<RedirectRecord | null> {
  const ex = executorOf(database);
  const id = uuidv7();
  const now = new Date();
  const created = await ex.run(
    `INSERT INTO cms_redirects (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (source, match) DO NOTHING`,
    [
      id,
      plugin,
      rule.source,
      rule.match,
      rule.destination,
      rule.status,
      at(ex.dialect, now),
      at(ex.dialect, now),
    ],
  );
  if (created === 0) return null;
  return { id, plugin, ...rule, createdAt: now, updatedAt: now };
}

/** Changes a plugin's rule; `null` when it has none with that id. */
export async function updateRedirect(
  database: Database,
  plugin: string,
  id: string,
  rule: RedirectRule,
): Promise<RedirectRecord | null> {
  const ex = executorOf(database);
  const now = new Date();
  const changed = await ex.run(
    "UPDATE cms_redirects SET source = ?, match = ?, destination = ?, status = ?, updated_at = ? WHERE id = ? AND plugin = ?",
    [rule.source, rule.match, rule.destination, rule.status, at(ex.dialect, now), id, plugin],
  );
  if (changed === 0) return null;
  const [row] = await ex.all<RedirectRow>(`SELECT ${COLUMNS} FROM cms_redirects WHERE id = ?`, [
    id,
  ]);
  return row === undefined ? null : toRecord(row);
}

/** Removes a plugin's rule; whether it had it. */
export async function deleteRedirect(
  database: Database,
  plugin: string,
  id: string,
): Promise<boolean> {
  const removed = await executorOf(database).run(
    "DELETE FROM cms_redirects WHERE id = ? AND plugin = ?",
    [id, plugin],
  );
  return removed > 0;
}

/** Removes all of a plugin's rules, at uninstall. */
export async function deleteRedirects(database: Database, plugin: string): Promise<number> {
  return executorOf(database).run("DELETE FROM cms_redirects WHERE plugin = ?", [plugin]);
}

export async function countRedirects(database: Database, plugin: string): Promise<number> {
  const [row] = await executorOf(database).all<{ n: number | bigint }>(
    "SELECT count(*) AS n FROM cms_redirects WHERE plugin = ?",
    [plugin],
  );
  return Number(row?.n ?? 0);
}

/** Which of these paths a published page, archive or term holds now, in any locale. */
export async function livePaths(
  database: Database,
  paths: readonly string[],
): Promise<Set<string>> {
  const live = new Set<string>();
  const ex = executorOf(database);
  // In chunks: SQLite takes at most 32 766 parameters.
  for (let start = 0; start < paths.length; start += 500) {
    const chunk = paths.slice(start, start + 500);
    const rows = await ex.all<{ path: string }>(
      `SELECT DISTINCT path FROM cms_routes WHERE path IN (${chunk.map(() => "?").join(", ")})`,
      chunk,
    );
    for (const row of rows) live.add(row.path);
  }
  return live;
}
