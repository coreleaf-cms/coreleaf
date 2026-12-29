# 0041. Scheduled jobs

- Status: Accepted
- Date: 2026-12-13

## Context

Backups run at night, bookings send reminders, memberships expire, and outgoing requests need retries. WordPress's pseudo-cron runs on page visits and loses jobs silently. Phase 4 runs in one process, but phase 5 (real production) may run several, and a job must not run twice at the same time.

## Decision

- A **runner in the process**, started with the server, that persists jobs in a core table:
  - plugin, name, payload, run at;
  - attempts, last error;
  - lease owner and lease expiry.
- **Leases:** a runner takes a due job by setting its lease in one atomic update. A job whose lease expired (the process died) is taken again. This works for several processes on the same database.
- **At least once:** a job may run more than once after a crash, so handlers must be idempotent. The guide says so.
- **Retries with backoff:** a failed attempt is rescheduled with exponential backoff up to a maximum number of attempts, then marked failed.
- **Recurring jobs:** declared by the plugin with an interval or a schedule. The next run is scheduled when one finishes.
- **One-off jobs:** a plugin schedules them from its code (`jobs` permission).
- **Visibility:** Settings → System lists pending, running and failed jobs with their last error, trimmed to 300 characters without the stack, like hook errors.
- A **deactivated plugin's jobs do not run**. They stay in the table and resume when it is reactivated. Uninstalling with "delete the data" removes them.
- Jobs run under the plugin's scoped context, with a timeout and an `AbortSignal` (ADR 0008).

## Amendment (2026-12-14, phase 4 step 3e): limits, dead jobs and recurring intervals

- **Declared in the module**, in `definePlugin({ jobs })`, by name: `run(payload, context, signal)`, `maxAttempts` (1 to 10, 5 by default) and, for a recurring job, `every` (milliseconds between the end of a run and the next, at least a minute). A plugin with jobs and without the `jobs` permission is refused at activation, naming it. A cron-like schedule is left out: an interval covers the design cases, and a schedule can be added later without changing the table.
- **One-off jobs** are queued with `context.jobs.enqueue(name, payload, { runAt, key })`: a declared, non-recurring job, a JSON payload of at most **64 KB**, and an optional key that keeps one job per plugin, name and key (queueing it again changes nothing). A recurring job is queued by the core at activation; one the plugin no longer declares is dropped then.
- **The runner** looks for due jobs every 5 seconds and runs at most **4 at once** per process. It takes them in one serialized transaction (`BEGIN IMMEDIATE` on SQLite, an advisory lock on Postgres) and only for running plugins: a deactivated plugin's jobs wait in the table.
- **A timeout per attempt** (60 seconds): the attempt counts as failed and its `AbortSignal` aborts, but its code cannot be stopped, so the job **keeps its lease** (twice the timeout) until it expires: no runner takes it again while it may still run. Completing or failing a job needs its lease, so a runner whose lease was taken over changes nothing.
- **Backoff**: 30 seconds after the first failure, doubling, at most an hour. After its last attempt the job is **dead**: it no longer runs, and System lists it with its last error (one line, at most 300 characters) and **"Retry"** (`settings:manage`), which queues it again now with its attempts counted from zero.
- Uninstalling with "delete its data" counts the plugin's jobs in its dry run and deletes them; the rows also go with the plugin's record.

## Consequences

- No external queue or cron is needed for a single site, and the table is ready for several processes.
- Long jobs must be split into steps that fit the timeout, because a timeout cannot stop in-process code (ADR 0008).

## Amendment (2026-12-22, ADR 0059): the core's jobs

Job names that start with `cms:` are the core's. A plugin cannot queue one (`context.jobs.enqueue` refuses it), and the runner never gives one to a plugin's handler, whatever its module declares: it gives it to the core's handler, under the plugin that queued it, with the same lease, timeout, retries and place in System. The first is `cms:mail`, a plugin's message waiting to be delivered (ADR 0059); its job is deleted once delivered, and an hourly purge deletes the messages past their expiry, dead or waiting.
