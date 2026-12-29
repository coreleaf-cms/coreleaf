import { installPlugin, listJobs } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { PluginContext, PluginJob } from "@coreleaf/plugin-kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ValidationError } from "./errors.ts";
import {
  createJobRunner,
  createPluginJobs,
  JOB_PAYLOAD_MAX_BYTES,
  jobBackoff,
  type RunningPluginJobs,
  syncRecurringJobs,
} from "./jobs.ts";

const T0 = new Date("2026-12-14T12:00:00.000Z");
const context = { plugin: { name: "@acme/mail", version: "1.0.0" } } as unknown as PluginContext;

describe.each(testDialects())("scheduled jobs on %s (ADR 0041)", (dialect) => {
  let test: TestDatabase;
  let clock: Date;
  const tick = (ms: number) => {
    clock = new Date(clock.getTime() + ms);
  };
  const logs: string[] = [];

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    await installPlugin(test.database, { name: "@acme/mail", version: "1.0.0" });
    clock = T0;
    logs.length = 0;
  });
  afterEach(async () => {
    await test.dispose();
  });

  function setup(
    jobs: Record<string, PluginJob>,
    options: { running?: () => boolean; concurrency?: number; timeoutMs?: number } = {},
  ) {
    const plugin: RunningPluginJobs = { name: "@acme/mail", jobs, context };
    const queue = createPluginJobs({
      database: test.database,
      plugin: "@acme/mail",
      definitions: jobs,
      now: () => clock,
    });
    const runner = createJobRunner({
      database: test.database,
      plugins: () => ((options.running?.() ?? true) ? [plugin] : []),
      owner: "runner-1",
      concurrency: options.concurrency ?? 4,
      timeoutMs: options.timeoutMs ?? 1000,
      now: () => clock,
      log: (_level, message) => logs.push(message),
    });
    const run = async () => {
      const taken = await runner.tick();
      await runner.drain();
      return taken;
    };
    return { queue, runner, run };
  }

  it("runs a due job once, with its payload, its plugin's context and a signal", async () => {
    const seen: unknown[] = [];
    const { queue, run } = setup({
      send: {
        run: (payload, ctx, signal) => void seen.push(payload, ctx.plugin.name, signal.aborted),
      },
    });
    await queue.enqueue("send", { to: "ana@example.com" });
    await queue.enqueue("send", "later", { runAt: new Date(T0.getTime() + 60_000) });
    expect(await run()).toBe(1);
    expect(seen).toEqual([{ to: "ana@example.com" }, "@acme/mail", false]);
    expect(await run()).toBe(0);
    tick(60_000);
    expect(await run()).toBe(1);
    expect(await listJobs(test.database)).toEqual([]);
  });

  it("retries a failed attempt with backoff, then marks the job dead", async () => {
    let calls = 0;
    const { queue, run } = setup({
      flaky: {
        maxAttempts: 2,
        run: () => {
          calls += 1;
          throw new Error(`down\n    at stack line ${calls}`);
        },
      },
    });
    await queue.enqueue("flaky");
    await run();
    expect(await listJobs(test.database)).toMatchObject([
      { status: "pending", attempts: 1, lastError: "down at stack line 1" },
    ]);
    tick(jobBackoff(1) - 1);
    expect(await run()).toBe(0);
    tick(1);
    await run();
    expect(calls).toBe(2);
    expect(await listJobs(test.database)).toMatchObject([{ status: "dead", attempts: 2 }]);
    tick(24 * 60 * 60 * 1000);
    expect(await run()).toBe(0);
    expect(logs.at(-1)).toMatch(/"flaky" of "@acme\/mail" failed \(attempt 2 of 2, now dead\)/);
    expect([jobBackoff(1), jobBackoff(2), jobBackoff(20)]).toEqual([30_000, 60_000, 3_600_000]);
  });

  it("counts a timed-out attempt as failed and keeps its lease until it expires", async () => {
    let aborted = false;
    const { queue, run } = setup(
      {
        slow: {
          run: (_payload, _ctx, signal) =>
            new Promise<void>((resolve) => {
              signal.addEventListener("abort", () => {
                aborted = true;
                resolve();
              });
            }),
        },
      },
      { timeoutMs: 20 },
    );
    await queue.enqueue("slow");
    await run();
    expect(aborted).toBe(true);
    const [job] = await listJobs(test.database);
    expect(job).toMatchObject({ attempts: 1, lastError: "It did not finish within 0.02 s" });
    expect(job?.leaseOwner).toBe("runner-1");
    // Due again after its backoff, but its lease (twice the timeout) holds it: past both, taken.
    tick(jobBackoff(1));
    expect((await listJobs(test.database))[0]?.leaseExpiresAt?.getTime()).toBeLessThan(
      clock.getTime(),
    );
    expect(await run()).toBe(1);
  });

  it("runs at most its concurrency at once", async () => {
    const release: (() => void)[] = [];
    const { queue, runner } = setup(
      { wait: { run: () => new Promise<void>((resolve) => release.push(resolve)) } },
      { concurrency: 2, timeoutMs: 10_000 },
    );
    for (const n of [1, 2, 3]) await queue.enqueue("wait", n);
    expect(await runner.tick()).toBe(2);
    expect(await runner.tick()).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    for (const done of release.splice(0)) done();
    await runner.drain();
    expect(await runner.tick()).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    for (const done of release.splice(0)) done();
    await runner.stop();
    expect(await listJobs(test.database)).toEqual([]);
  });

  it("leaves a deactivated plugin's jobs waiting", async () => {
    let running = false;
    let runs = 0;
    const { queue, run } = setup(
      {
        send: {
          run: () => {
            runs += 1;
          },
        },
      },
      { running: () => running },
    );
    await queue.enqueue("send");
    expect(await run()).toBe(0);
    running = true;
    expect(await run()).toBe(1);
    expect(runs).toBe(1);
  });

  it("queues recurring jobs at activation, runs them again after their interval, and drops the undeclared", async () => {
    let runs = 0;
    const jobs = {
      digest: {
        every: 60_000,
        run: () => {
          runs += 1;
        },
      },
    };
    const { run } = setup(jobs);
    await syncRecurringJobs(test.database, "@acme/mail", jobs, clock);
    await syncRecurringJobs(test.database, "@acme/mail", jobs, clock);
    expect(await listJobs(test.database)).toHaveLength(1);
    tick(60_000);
    await run();
    tick(30_000);
    expect(await run()).toBe(0);
    tick(30_000);
    await run();
    expect(runs).toBe(2);
    await syncRecurringJobs(test.database, "@acme/mail", {}, clock);
    expect(await listJobs(test.database)).toEqual([]);
  });

  it("checks what a plugin queues: a declared one-off job, a JSON payload within its limit, a key", async () => {
    const { queue } = setup({
      send: { run: () => {} },
      digest: { every: 60_000, run: () => {} },
    });
    const refused = (work: Promise<unknown>) =>
      expect(work).rejects.toBeInstanceOf(ValidationError);
    await refused(queue.enqueue("nope"));
    await refused(queue.enqueue("digest"));
    await refused(queue.enqueue("send", { big: "x".repeat(JOB_PAYLOAD_MAX_BYTES) }));
    await refused(queue.enqueue("send", { n: 1n }));
    await refused(queue.enqueue("send", null, { key: "" }));
    const first = await queue.enqueue("send", 1, { key: "order-1" });
    expect(await queue.enqueue("send", 2, { key: "order-1" })).toEqual({
      id: first.id,
      created: false,
    });
  });
});
