import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  claimJobs,
  completeJob,
  countJobs,
  deleteJobs,
  deleteJobsById,
  enqueueJob,
  failJob,
  listJobs,
  listJobsNamed,
  retryJob,
  scheduleRecurringJob,
} from "./jobs.ts";
import { installPlugin } from "./plugins/store.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "./testing.ts";

const T0 = new Date("2026-12-14T12:00:00.000Z");
const later = (ms: number) => new Date(T0.getTime() + ms);

describe.each(testDialects())("the job queue on %s (ADR 0041)", (dialect) => {
  let test: TestDatabase;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    await installPlugin(test.database, { name: "@acme/mail", version: "1.0.0" });
    await installPlugin(test.database, { name: "@acme/other", version: "1.0.0" });
  });
  afterEach(async () => {
    await test.dispose();
  });

  const job = (name: string, runAt = T0, key: string | null = null) => ({
    plugin: "@acme/mail",
    name,
    key,
    payload: { to: name },
    runAt,
    maxAttempts: 3,
    everyMs: null,
  });
  const claim = (owner: string, now: Date, limit = 10, plugins = ["@acme/mail"]) =>
    claimJobs(test.database, { plugins, owner, limit, leaseMs: 60_000, now });

  it("hands due jobs out once, oldest first, to the running plugins only", async () => {
    const { database } = test;
    await enqueueJob(database, job("b", later(10)));
    await enqueueJob(database, job("a"));
    await enqueueJob(database, job("future", later(10_000_000)));
    await enqueueJob(database, { ...job("other"), plugin: "@acme/other" });

    const taken = await claim("runner-1", later(20));
    expect(taken.map((j) => [j.name, j.payload, j.leaseOwner])).toEqual([
      ["a", { to: "a" }, "runner-1"],
      ["b", { to: "b" }, "runner-1"],
    ]);
    // Leased: another runner gets nothing until the lease expires.
    expect(await claim("runner-2", later(30))).toEqual([]);
    expect((await claim("runner-2", later(60_100))).map((j) => j.name)).toEqual(["a", "b"]);
    expect(await claim("runner-3", later(60_100), 10, [])).toEqual([]);
  });

  it("lists a name's jobs of every plugin, and deletes jobs by id", async () => {
    const { database } = test;
    const first = await enqueueJob(database, job("cms:mail"));
    const second = await enqueueJob(database, { ...job("cms:mail"), plugin: "@acme/other" });
    await enqueueJob(database, job("send"));
    // Created in the same millisecond, two jobs have no order: compare them sorted.
    const listed = (await listJobsNamed(database, "cms:mail")).map((j) => [j.id, j.plugin]);
    expect(listed.sort()).toEqual(
      [
        [first.id, "@acme/mail"],
        [second.id, "@acme/other"],
      ].sort(),
    );
    expect(await deleteJobsById(database, [])).toBe(0);
    expect(await deleteJobsById(database, [first.id, second.id])).toBe(2);
    expect((await listJobs(database)).map((j) => j.name)).toEqual(["send"]);
  });

  it("takes no more than its limit", async () => {
    for (const name of ["a", "b", "c"]) await enqueueJob(test.database, job(name));
    expect(await claim("r", T0, 2)).toHaveLength(2);
    expect(await claim("r", T0, 2)).toHaveLength(1);
  });

  it("keeps one job per key", async () => {
    const first = await enqueueJob(test.database, job("send", T0, "order-1"));
    const again = await enqueueJob(test.database, job("send", later(5), "order-1"));
    expect(again).toEqual({ id: first.id, created: false });
    await enqueueJob(test.database, job("send", T0, "order-2"));
    await enqueueJob(test.database, job("send"));
    await enqueueJob(test.database, job("send"));
    expect(await countJobs(test.database, "@acme/mail")).toBe(4);
  });

  it("deletes a one-off job once done, only by the runner that holds it", async () => {
    await enqueueJob(test.database, job("a"));
    const [taken] = await claim("r1", T0);
    if (taken === undefined) throw new Error("not taken");
    expect(await completeJob(test.database, taken, "r2", T0)).toBe(false);
    expect(await completeJob(test.database, taken, "r1", T0)).toBe(true);
    expect(await listJobs(test.database)).toEqual([]);
  });

  it("schedules a recurring job's next run, and updates its interval", async () => {
    const recurring = { plugin: "@acme/mail", name: "digest", maxAttempts: 3, now: T0 };
    await scheduleRecurringJob(test.database, { ...recurring, everyMs: 1000 });
    await scheduleRecurringJob(test.database, { ...recurring, everyMs: 2000 });
    const [queued] = await listJobs(test.database);
    expect(queued).toMatchObject({
      name: "digest",
      key: "recurring",
      everyMs: 2000,
      runAt: later(1000),
    });
    const [taken] = await claim("r", later(1000));
    if (taken === undefined) throw new Error("not taken");
    await completeJob(test.database, taken, "r", later(1500));
    expect((await listJobs(test.database))[0]).toMatchObject({
      runAt: later(3500),
      leaseOwner: null,
    });
    // Its definition dropped it: deleted with the others the plugin no longer declares.
    await scheduleRecurringJob(test.database, { ...recurring, name: "kept", everyMs: 1000 });
    await enqueueJob(test.database, job("one-off"));
    expect(await deleteJobs(test.database, "@acme/mail", ["kept"])).toBe(1);
    expect((await listJobs(test.database)).map((j) => j.name).sort()).toEqual(["kept", "one-off"]);
  });

  it("retries a failed attempt later, keeps a timed-out one's lease, and marks the last one dead", async () => {
    const { database } = test;
    await enqueueJob(database, job("a"));
    let [taken] = await claim("r", T0);
    if (taken === undefined) throw new Error("not taken");
    await failJob(database, taken.id, "r", {
      attempts: 1,
      error: "boom",
      retryAt: later(30_000),
      keepLease: false,
      now: T0,
    });
    expect(await claim("r", later(10_000))).toEqual([]);
    [taken] = await claim("r", later(30_000));
    expect(taken).toMatchObject({ attempts: 1, lastError: "boom" });

    // Timed out: not taken again before its lease expires, even when due.
    await failJob(database, taken?.id ?? "", "r", {
      attempts: 2,
      error: "timed out",
      retryAt: later(30_001),
      keepLease: true,
      now: later(30_000),
    });
    expect(await claim("r2", later(40_000))).toEqual([]);
    [taken] = await claim("r2", later(90_001));
    expect(taken).toMatchObject({ attempts: 2, leaseOwner: "r2" });

    await failJob(database, taken?.id ?? "", "r2", {
      attempts: 3,
      error: "still failing",
      retryAt: null,
      keepLease: false,
      now: later(90_001),
    });
    expect(await claim("r", later(1_000_000))).toEqual([]);
    const [dead] = await listJobs(database);
    expect(dead).toMatchObject({ status: "dead", attempts: 3, lastError: "still failing" });

    expect(await retryJob(database, dead?.id ?? "", later(1_000_000))).toBe(true);
    expect(await retryJob(database, dead?.id ?? "", later(1_000_000))).toBe(false);
    expect(await claim("r", later(1_000_000))).toMatchObject([{ attempts: 0, status: "pending" }]);
  });

  it("deletes a plugin's jobs", async () => {
    await enqueueJob(test.database, job("a"));
    await enqueueJob(test.database, { ...job("b"), plugin: "@acme/other" });
    expect(await deleteJobs(test.database, "@acme/mail")).toBe(1);
    expect((await listJobs(test.database)).map((j) => j.plugin)).toEqual(["@acme/other"]);
  });
});
