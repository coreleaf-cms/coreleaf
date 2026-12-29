import { randomUUID } from "node:crypto";
import {
  claimJobs,
  completeJob,
  type Database,
  deleteJobs,
  enqueueJob,
  failJob,
  type JobRecord,
  scheduleRecurringJob,
} from "@coreleaf/db";
import type { PluginContext, PluginDefinition, PluginJob, PluginJobs } from "@coreleaf/plugin-kit";
import { ValidationError } from "./errors.ts";

/** The prefix of the core's job names (ADR 0059): a plugin can neither declare nor queue them. */
export const CORE_JOB_PREFIX = "cms:";
/** A job's payload, as JSON: at most this many bytes (ADR 0041). */
export const JOB_PAYLOAD_MAX_BYTES = 64 * 1024;
/** Attempts before a job is dead, unless it says otherwise. */
export const DEFAULT_JOB_ATTEMPTS = 5;
/** The first retry's delay; each next one doubles, up to `JOB_BACKOFF_MAX_MS`. */
export const JOB_BACKOFF_MS = 30_000;
export const JOB_BACKOFF_MAX_MS = 60 * 60 * 1000;
/** How long one attempt may take before it counts as failed. */
export const JOB_TIMEOUT_MS = 60_000;
/** Jobs one process runs at once. */
export const JOB_CONCURRENCY = 4;
/** How often a runner looks for due jobs. */
export const JOB_POLL_MS = 5_000;
/** A job's last error, as System shows it: one line, without the stack. */
const ERROR_LIMIT = 300;

/** When a failed attempt is tried again: 30 s, 1 min, 2 min… up to an hour. */
export function jobBackoff(attempt: number): number {
  return Math.min(JOB_BACKOFF_MS * 2 ** Math.max(0, attempt - 1), JOB_BACKOFF_MAX_MS);
}

function plainError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const line = text.replaceAll(/\s+/g, " ").trim() || "It failed without a message";
  return line.length > ERROR_LIMIT ? `${line.slice(0, ERROR_LIMIT - 1)}…` : line;
}

/** A plugin's jobs for its context (ADR 0041): one-off jobs it declares, checked before they are queued. */
export function createPluginJobs(options: {
  database: Database;
  plugin: string;
  definitions: PluginDefinition["jobs"];
  now?: () => Date;
}): PluginJobs {
  const now = options.now ?? (() => new Date());
  return {
    async enqueue(name, payload = null, enqueue = {}) {
      if (name.startsWith(CORE_JOB_PREFIX)) {
        throw ValidationError.at(
          ["name"],
          `"${name}" is a job of the core: a plugin cannot queue it`,
        );
      }
      const job = options.definitions?.[name];
      if (job === undefined) {
        throw ValidationError.at(
          ["name"],
          `The plugin "${options.plugin}" declares no job "${name}"`,
        );
      }
      if (job.every !== undefined) {
        throw ValidationError.at(["name"], `"${name}" is a recurring job: the core queues it`);
      }
      let text: string | undefined;
      try {
        text = JSON.stringify(payload);
      } catch {
        text = undefined;
      }
      if (text === undefined) {
        throw ValidationError.at(["payload"], "A job's payload must be JSON");
      }
      if (Buffer.byteLength(text) > JOB_PAYLOAD_MAX_BYTES) {
        throw ValidationError.at(
          ["payload"],
          `A job's payload is at most ${JOB_PAYLOAD_MAX_BYTES / 1024} KB as JSON`,
        );
      }
      if (enqueue.key !== undefined && (enqueue.key.length === 0 || enqueue.key.length > 200)) {
        throw ValidationError.at(["key"], "A job's key has 1 to 200 characters");
      }
      return enqueueJob(options.database, {
        plugin: options.plugin,
        name,
        key: enqueue.key ?? null,
        payload: JSON.parse(text),
        runAt: enqueue.runAt ?? now(),
        maxAttempts: job.maxAttempts ?? DEFAULT_JOB_ATTEMPTS,
        everyMs: null,
      });
    },
  };
}

/**
 * Queues a plugin's recurring jobs at its activation, and drops those it no
 * longer declares. Their one-off jobs stay, waiting for a handler.
 */
export async function syncRecurringJobs(
  database: Database,
  plugin: string,
  definitions: PluginDefinition["jobs"],
  now: Date = new Date(),
): Promise<void> {
  const recurring = Object.entries(definitions ?? {}).filter(([, job]) => job.every !== undefined);
  for (const [name, job] of recurring) {
    await scheduleRecurringJob(database, {
      plugin,
      name,
      everyMs: job.every ?? 0,
      maxAttempts: job.maxAttempts ?? DEFAULT_JOB_ATTEMPTS,
      now,
    });
  }
  await deleteJobs(
    database,
    plugin,
    recurring.map(([name]) => name),
  );
}

/** A running plugin's jobs and the context they run with. */
export interface RunningPluginJobs {
  name: string;
  jobs: Readonly<Record<string, PluginJob>>;
  context: PluginContext;
}

/** A job of the core (`cms:` names), run for any running plugin that queued it (ADR 0059). */
export type CoreJobHandler = (job: JobRecord, signal: AbortSignal) => Promise<void>;

export interface JobRunnerOptions {
  database: Database;
  /** The core's jobs by name: the mail's, which a plugin queues through its context. */
  core?: Readonly<Record<string, CoreJobHandler>>;
  /** The running plugins' jobs, read at each look: a deactivated plugin's jobs wait. */
  plugins: () => readonly RunningPluginJobs[];
  /** This process, as the owner of the leases it takes. */
  owner?: string;
  concurrency?: number;
  timeoutMs?: number;
  /** Longer than the timeout, so a timed-out attempt's code most likely ended before another runner takes it. */
  leaseMs?: number;
  pollMs?: number;
  now?: () => Date;
  log?: (level: "info" | "warn" | "error", message: string) => void;
}

export interface JobRunner {
  /** Looks for due jobs every `pollMs`. */
  start(): void;
  /** Stops looking, and waits for the attempts that run. */
  stop(): Promise<void>;
  /** Takes the due jobs it has room for and starts them; resolves once they are taken. */
  tick(): Promise<number>;
  /** Waits for every attempt that runs. */
  drain(): Promise<void>;
}

/**
 * The runner of plugins' jobs (ADR 0041), in the process. It takes due jobs
 * of running plugins with a lease, at most `concurrency` at once, and runs
 * each attempt with a timeout and an `AbortSignal`. A failed attempt is
 * retried with backoff; after the last one the job is dead. A timed-out
 * attempt cannot be stopped: it counts as failed and keeps its lease until
 * it expires, so no runner takes the job while its code may still run.
 */
export function createJobRunner(options: JobRunnerOptions): JobRunner {
  const owner = options.owner ?? `runner-${randomUUID()}`;
  const concurrency = options.concurrency ?? JOB_CONCURRENCY;
  const timeoutMs = options.timeoutMs ?? JOB_TIMEOUT_MS;
  const leaseMs = options.leaseMs ?? timeoutMs * 2;
  const pollMs = options.pollMs ?? JOB_POLL_MS;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => {});
  const inFlight = new Set<Promise<void>>();
  let timer: NodeJS.Timeout | undefined;
  let stopped = true;
  let looking: Promise<number> | null = null;

  async function attempt(job: JobRecord, plugin: RunningPluginJobs | undefined): Promise<void> {
    // A `cms:` name is the core's: never a plugin's handler of that name.
    const core = job.name.startsWith(CORE_JOB_PREFIX) ? options.core?.[job.name] : undefined;
    const definition = job.name.startsWith(CORE_JOB_PREFIX) ? undefined : plugin?.jobs[job.name];
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    let timedOut = false;
    try {
      if (plugin === undefined || (definition === undefined && core === undefined)) {
        throw new Error(`The plugin "${job.plugin}" declares no job "${job.name}"`);
      }
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
          reject(new Error(`It did not finish within ${timeoutMs / 1000} s`));
        }, timeoutMs);
      });
      await Promise.race([
        Promise.resolve().then(() =>
          core === undefined
            ? definition?.run(job.payload, plugin.context, controller.signal)
            : core(job, controller.signal),
        ),
        timeout,
      ]);
      await completeJob(options.database, job, owner, now());
    } catch (error) {
      const attempts = job.attempts + 1;
      const message = plainError(error);
      const last = attempts >= job.maxAttempts;
      const at = now();
      await failJob(options.database, job.id, owner, {
        attempts,
        error: message,
        retryAt: last ? null : new Date(at.getTime() + jobBackoff(attempts)),
        keepLease: timedOut,
        now: at,
      });
      log(
        last ? "error" : "warn",
        `The job "${job.name}" of "${job.plugin}" failed (attempt ${attempts} of ${job.maxAttempts}${last ? ", now dead" : ""}): ${message}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async function look(): Promise<number> {
    const room = concurrency - inFlight.size;
    if (room <= 0) return 0;
    const running = options.plugins();
    const jobs = await claimJobs(options.database, {
      plugins: running.map((plugin) => plugin.name),
      owner,
      limit: room,
      leaseMs,
      now: now(),
    });
    for (const job of jobs) {
      const run = attempt(
        job,
        running.find((plugin) => plugin.name === job.plugin),
      ).catch((error: unknown) => log("error", `The job runner failed: ${plainError(error)}`));
      inFlight.add(run);
      void run.finally(() => inFlight.delete(run));
    }
    return jobs.length;
  }

  function schedule(): void {
    if (stopped) return;
    timer = setTimeout(() => {
      void runner
        .tick()
        .catch((error: unknown) => log("error", `The job runner failed: ${plainError(error)}`))
        .finally(schedule);
    }, pollMs);
    timer.unref?.();
  }

  const runner: JobRunner = {
    start() {
      if (!stopped) return;
      stopped = false;
      schedule();
    },
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await looking;
      await runner.drain();
    },
    tick() {
      // One look at a time: two would count the same free room twice.
      looking ??= look().finally(() => {
        looking = null;
      });
      return looking;
    },
    async drain() {
      while (inFlight.size > 0) await Promise.all([...inFlight]);
    },
  };
  return runner;
}
