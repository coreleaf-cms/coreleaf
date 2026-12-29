import type { Database } from "./database.ts";
import { type Executor, executorFor, executorOf, transaction } from "./session.ts";
import { uuidv7 } from "./uuid.ts";

/**
 * The queue of plugins' scheduled jobs (ADR 0041), in `cms_jobs`. A runner
 * takes due jobs with a lease in one serialized transaction, so several
 * processes share the queue; a job whose lease expired is taken again.
 */

export type JobStatus = "pending" | "dead";

export interface JobRecord {
  id: string;
  plugin: string;
  name: string;
  key: string | null;
  payload: unknown;
  status: JobStatus;
  runAt: Date;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  /** Milliseconds between runs of a recurring job; `null` for a one-off job. */
  everyMs: number | null;
  leaseOwner: string | null;
  leaseExpiresAt: Date | null;
  createdAt: Date;
}

interface JobRow {
  id: string;
  plugin: string;
  name: string;
  key: string | null;
  payload: unknown;
  status: string;
  run_at: unknown;
  attempts: number | bigint;
  max_attempts: number | bigint;
  last_error: string | null;
  every_ms: number | bigint | null;
  lease_owner: string | null;
  lease_expires_at: unknown;
  created_at: unknown;
}

const COLUMNS =
  "id, plugin, name, key, payload, status, run_at, attempts, max_attempts, last_error, every_ms, lease_owner, lease_expires_at, created_at";

type Dialect = Executor["dialect"];

const date = (value: unknown): Date =>
  new Date(typeof value === "bigint" ? Number(value) : (value as number | string | Date));

/** A time as a parameter: milliseconds on SQLite, an ISO string on Postgres. */
const at = (dialect: Dialect, time: Date): unknown =>
  dialect === "sqlite" ? time.getTime() : time.toISOString();

const jsonParam = (dialect: Dialect) => (dialect === "postgres" ? "cast(? AS text)::jsonb" : "?");

function toJob(dialect: Dialect, row: JobRow): JobRecord {
  return {
    id: row.id,
    plugin: row.plugin,
    name: row.name,
    key: row.key,
    payload:
      dialect === "sqlite" && typeof row.payload === "string"
        ? JSON.parse(row.payload)
        : row.payload,
    status: row.status as JobStatus,
    runAt: date(row.run_at),
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    lastError: row.last_error,
    everyMs: row.every_ms === null ? null : Number(row.every_ms),
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at === null ? null : date(row.lease_expires_at),
    createdAt: date(row.created_at),
  };
}

export interface NewJob {
  plugin: string;
  name: string;
  /** One job per plugin, name and key: enqueueing it again changes nothing. */
  key: string | null;
  payload: unknown;
  runAt: Date;
  maxAttempts: number;
  everyMs: number | null;
}

/** Adds a job; with a key that is already queued, returns that job instead. */
export async function enqueueJob(
  database: Database,
  job: NewJob,
): Promise<{ id: string; created: boolean }> {
  const ex = executorOf(database);
  const id = uuidv7();
  const now = new Date();
  const created = await ex.run(
    `INSERT INTO cms_jobs (id, plugin, name, key, payload, status, run_at, attempts, max_attempts, every_ms, created_at, updated_at)
     VALUES (?, ?, ?, ?, ${jsonParam(ex.dialect)}, 'pending', ?, 0, ?, ?, ?, ?)
     ON CONFLICT (plugin, name, key) DO NOTHING`,
    [
      id,
      job.plugin,
      job.name,
      job.key,
      JSON.stringify(job.payload ?? null),
      at(ex.dialect, job.runAt),
      job.maxAttempts,
      job.everyMs,
      at(ex.dialect, now),
      at(ex.dialect, now),
    ],
  );
  if (created > 0) return { id, created: true };
  const [existing] = await ex.all<{ id: string }>(
    "SELECT id FROM cms_jobs WHERE plugin = ? AND name = ? AND key = ?",
    [job.plugin, job.name, job.key],
  );
  return { id: existing?.id ?? id, created: false };
}

export interface ClaimOptions {
  /** Only these plugins' jobs: the running ones. */
  plugins: readonly string[];
  owner: string;
  limit: number;
  leaseMs: number;
  now: Date;
}

/**
 * Takes up to `limit` due jobs of the given plugins, oldest first, setting
 * their lease. Serialized across processes: `BEGIN IMMEDIATE` on SQLite, an
 * advisory lock on Postgres.
 */
export async function claimJobs(database: Database, options: ClaimOptions): Promise<JobRecord[]> {
  if (options.plugins.length === 0 || options.limit <= 0) return [];
  return transaction(database, async (session) => {
    const ex = executorFor(session);
    if (ex.dialect === "postgres") {
      await ex.all("SELECT pg_advisory_xact_lock(hashtext(?))", ["cms_jobs"]);
    }
    const now = at(ex.dialect, options.now);
    const marks = options.plugins.map(() => "?").join(", ");
    const rows = await ex.all<JobRow>(
      `SELECT ${COLUMNS} FROM cms_jobs
       WHERE status = 'pending' AND run_at <= ? AND (lease_expires_at IS NULL OR lease_expires_at <= ?)
         AND plugin IN (${marks})
       ORDER BY run_at, id LIMIT ?`,
      [now, now, ...options.plugins, options.limit],
    );
    if (rows.length === 0) return [];
    const expires = new Date(options.now.getTime() + options.leaseMs);
    await ex.run(
      `UPDATE cms_jobs SET lease_owner = ?, lease_expires_at = ?, updated_at = ?
       WHERE id IN (${rows.map(() => "?").join(", ")})`,
      [options.owner, at(ex.dialect, expires), now, ...rows.map((row) => row.id)],
    );
    return rows.map((row) => ({
      ...toJob(ex.dialect, row),
      leaseOwner: options.owner,
      leaseExpiresAt: expires,
    }));
  });
}

/**
 * A job ran: a one-off job is deleted, a recurring one waits for its next
 * run. Only while `owner` holds its lease: a job taken again by another
 * process after its lease expired is that process's now.
 */
export async function completeJob(
  database: Database,
  job: Pick<JobRecord, "id" | "everyMs">,
  owner: string,
  now: Date,
): Promise<boolean> {
  const ex = executorOf(database);
  if (job.everyMs === null) {
    return (
      (await ex.run("DELETE FROM cms_jobs WHERE id = ? AND lease_owner = ?", [job.id, owner])) > 0
    );
  }
  const next = new Date(now.getTime() + job.everyMs);
  return (
    (await ex.run(
      `UPDATE cms_jobs SET run_at = ?, attempts = 0, last_error = NULL, lease_owner = NULL,
       lease_expires_at = NULL, updated_at = ? WHERE id = ? AND lease_owner = ?`,
      [at(ex.dialect, next), at(ex.dialect, now), job.id, owner],
    )) > 0
  );
}

export interface JobFailure {
  attempts: number;
  error: string;
  /** When to try again; `null` when it was the last attempt: the job is `dead`. */
  retryAt: Date | null;
  /**
   * A timed-out attempt keeps its lease until it expires: its code may still
   * be running, so no runner takes the job before then (ADR 0041).
   */
  keepLease: boolean;
  now: Date;
}

/** Records a failed attempt, while `owner` holds the job's lease. */
export async function failJob(
  database: Database,
  id: string,
  owner: string,
  failure: JobFailure,
): Promise<boolean> {
  const ex = executorOf(database);
  const lease = failure.keepLease ? "" : ", lease_owner = NULL, lease_expires_at = NULL";
  const schedule = failure.retryAt === null ? "status = 'dead'" : "status = 'pending', run_at = ?";
  return (
    (await ex.run(
      `UPDATE cms_jobs SET ${schedule}, attempts = ?, last_error = ?, updated_at = ?${lease}
       WHERE id = ? AND lease_owner = ?`,
      [
        ...(failure.retryAt === null ? [] : [at(ex.dialect, failure.retryAt)]),
        failure.attempts,
        failure.error,
        at(ex.dialect, failure.now),
        id,
        owner,
      ],
    )) > 0
  );
}

/** Every job, for System: dead ones first, then by when they run. */
export async function listJobs(database: Database, limit = 200): Promise<JobRecord[]> {
  const ex = executorOf(database);
  const rows = await ex.all<JobRow>(
    `SELECT ${COLUMNS} FROM cms_jobs ORDER BY CASE status WHEN 'dead' THEN 0 ELSE 1 END, run_at, id LIMIT ?`,
    [limit],
  );
  return rows.map((row) => toJob(ex.dialect, row));
}

/** One job, or `null`. */
export async function getJob(database: Database, id: string): Promise<JobRecord | null> {
  const ex = executorOf(database);
  const [row] = await ex.all<JobRow>(`SELECT ${COLUMNS} FROM cms_jobs WHERE id = ?`, [id]);
  return row === undefined ? null : toJob(ex.dialect, row);
}

/** A dead job runs again now, with its attempts counted from zero. */
export async function retryJob(database: Database, id: string, now: Date): Promise<boolean> {
  const ex = executorOf(database);
  return (
    (await ex.run(
      `UPDATE cms_jobs SET status = 'pending', attempts = 0, run_at = ?, lease_owner = NULL,
       lease_expires_at = NULL, updated_at = ? WHERE id = ? AND status = 'dead'`,
      [at(ex.dialect, now), at(ex.dialect, now), id],
    )) > 0
  );
}

/** The jobs of a name, any plugin's, oldest first: the core's mail jobs, for their purge (ADR 0059). */
export async function listJobsNamed(
  database: Database,
  name: string,
  limit = 1000,
): Promise<JobRecord[]> {
  const ex = executorOf(database);
  const rows = await ex.all<JobRow>(
    `SELECT ${COLUMNS} FROM cms_jobs WHERE name = ? ORDER BY created_at, id LIMIT ?`,
    [name, limit],
  );
  return rows.map((row) => toJob(ex.dialect, row));
}

/** Deletes jobs by id, whatever their state; a running one too. */
export async function deleteJobsById(database: Database, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const ex = executorOf(database);
  return ex.run(`DELETE FROM cms_jobs WHERE id IN (${ids.map(() => "?").join(", ")})`, [...ids]);
}

/** How many jobs a plugin has, for the dry run of deleting its data. */
export async function countJobs(database: Database, plugin: string): Promise<number> {
  const ex = executorOf(database);
  const [row] = await ex.all<{ n: number | bigint }>(
    "SELECT count(*) AS n FROM cms_jobs WHERE plugin = ?",
    [plugin],
  );
  return Number(row?.n ?? 0);
}

/** Deletes a plugin's jobs; with `names`, only its recurring jobs not among them. */
export async function deleteJobs(
  database: Database,
  plugin: string,
  keepRecurring?: readonly string[],
): Promise<number> {
  const ex = executorOf(database);
  if (keepRecurring === undefined) {
    return ex.run("DELETE FROM cms_jobs WHERE plugin = ?", [plugin]);
  }
  const keep =
    keepRecurring.length === 0
      ? ""
      : ` AND name NOT IN (${keepRecurring.map(() => "?").join(", ")})`;
  return ex.run(`DELETE FROM cms_jobs WHERE plugin = ? AND every_ms IS NOT NULL${keep}`, [
    plugin,
    ...keepRecurring,
  ]);
}

/**
 * Keeps a recurring job queued with its interval: created the first time,
 * its interval updated when the plugin changed it.
 */
export async function scheduleRecurringJob(
  database: Database,
  job: { plugin: string; name: string; everyMs: number; maxAttempts: number; now: Date },
): Promise<void> {
  const { created } = await enqueueJob(database, {
    plugin: job.plugin,
    name: job.name,
    key: RECURRING_KEY,
    payload: null,
    runAt: new Date(job.now.getTime() + job.everyMs),
    maxAttempts: job.maxAttempts,
    everyMs: job.everyMs,
  });
  if (created) return;
  const ex = executorOf(database);
  await ex.run(
    "UPDATE cms_jobs SET every_ms = ?, max_attempts = ? WHERE plugin = ? AND name = ? AND key = ?",
    [job.everyMs, job.maxAttempts, job.plugin, job.name, RECURRING_KEY],
  );
}

/** The key of a recurring job's row: one per plugin and name. */
export const RECURRING_KEY = "recurring";
