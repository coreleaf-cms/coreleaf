import { enqueueJob, installPlugin, listJobs, sessionOf } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { PluginContext, PluginJob } from "@coreleaf/plugin-kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConflictError, ValidationError } from "./errors.ts";
import { createJobRunner, createPluginJobs, jobBackoff } from "./jobs.ts";
import {
  createMailService,
  MAIL_ATTEMPTS,
  MAIL_JOB,
  MAIL_KEEP_MAX_MS,
  type MailEnvelope,
  type MailTransport,
} from "./mail.ts";
import { readSiteNotices } from "./site-notices.ts";

const T0 = new Date("2026-12-22T12:00:00.000Z");
const PLUGIN = "@acme/forms";
const context = { plugin: { name: PLUGIN, version: "1.0.0" } } as unknown as PluginContext;
const message = { to: ["owner@example.com"], subject: "New submission: Contact", text: "Hi" };

describe.each(testDialects())("the core's mail on %s (ADR 0059)", (dialect) => {
  let test: TestDatabase;
  let clock: Date;
  const tick = (ms: number) => {
    clock = new Date(clock.getTime() + ms);
  };
  const logs: string[] = [];

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    await installPlugin(test.database, { name: PLUGIN, version: "1.0.0" });
    clock = T0;
    logs.length = 0;
  });
  afterEach(async () => {
    await test.dispose();
  });

  /** A transport that keeps what it sends, or fails while `failing` is set. */
  function memory() {
    const sent: MailEnvelope[] = [];
    const state = { failing: false };
    const transport: MailTransport = {
      async send(envelope) {
        if (state.failing) throw new Error("421 Service not available");
        sent.push(envelope);
      },
    };
    return { sent, state, transport };
  }

  function setup(
    options: { transport?: MailTransport | null; maxPerHour?: number; name?: string } = {},
  ) {
    const mail = createMailService({
      database: test.database,
      transport: options.transport === undefined ? memory().transport : options.transport,
      settings:
        options.transport === null
          ? null
          : {
              from: {
                address: "site@example.com",
                ...(options.name !== undefined && { name: options.name }),
              },
              maxPerHour: options.maxPerHour ?? 100,
            },
      siteName: async () => "Ana's Bakery",
      now: () => clock,
      log: (_level, text) => logs.push(text),
    });
    const runner = createJobRunner({
      database: test.database,
      plugins: () => [{ name: PLUGIN, jobs: {}, context }],
      core: { [MAIL_JOB]: (job, signal) => mail.deliver(job, signal) },
      owner: "runner-1",
      timeoutMs: 1000,
      now: () => clock,
      log: (_level, text) => logs.push(text),
    });
    const run = async () => {
      await runner.tick();
      await runner.drain();
    };
    return { mail, send: mail.forPlugin(PLUGIN), run };
  }

  it("queues a plugin's message and delivers it from the site, with only the keys it allows", async () => {
    const { sent, transport } = memory();
    const { send, run } = setup({ transport });
    await send.send({ ...message, replyTo: "visitor@example.org" });
    const [queued] = await listJobs(test.database);
    expect(queued).toMatchObject({ plugin: PLUGIN, name: MAIL_JOB, maxAttempts: MAIL_ATTEMPTS });
    await run();
    expect(sent).toEqual([
      {
        from: { address: "site@example.com", name: "Ana's Bakery" },
        to: ["owner@example.com"],
        replyTo: "visitor@example.org",
        subject: "New submission: Contact",
        text: "Hi",
      },
    ]);
    // Delivered: the job, and the data it held, are gone.
    expect(await listJobs(test.database)).toEqual([]);
  });

  it("names the sender as mail.from says, and sends without reply-to when none is given", async () => {
    const { sent, transport } = memory();
    const { send, run } = setup({ transport, name: "Bakery website" });
    await send.send(message);
    await run();
    expect(sent[0]).toMatchObject({
      from: { address: "site@example.com", name: "Bakery website" },
      replyTo: null,
    });
  });

  it("refuses an invalid message: a header in any field, a display name, another key", async () => {
    const { send } = setup();
    for (const invalid of [
      { ...message, subject: "Hi\r\nBcc: spam@example.com" },
      { ...message, to: ["owner@example.com\r\nBcc: spam@example.com"] },
      { ...message, replyTo: "visitor@example.org\nBcc: spam@example.com" },
      { ...message, replyTo: "Visitor <visitor@example.org>" },
      { ...message, from: "boss@example.com" },
      { ...message, headers: { "X-Mailer": "x" } },
      { ...message, html: "<b>Hi</b>" },
    ]) {
      await expect(send.send(invalid as typeof message)).rejects.toBeInstanceOf(ValidationError);
    }
    expect(await listJobs(test.database)).toEqual([]);
  });

  it("refuses to send without a transport, and says so in System", async () => {
    const { mail, send } = setup({ transport: null });
    expect(mail.configured).toBe(false);
    await expect(send.send(message)).rejects.toBeInstanceOf(ConflictError);
    expect(await listJobs(test.database)).toEqual([]);
    expect(await readSiteNotices(sessionOf(test.database))).toEqual([
      expect.objectContaining({ code: "mail_unconfigured", subject: `plugin:${PLUGIN}` }),
    ]);
  });

  it("refuses a plugin's messages over its hourly limit, says so in System, and lets it send after the hour", async () => {
    const { send } = setup({ maxPerHour: 2 });
    await send.send(message);
    await send.send(message);
    await expect(send.send(message)).rejects.toThrow(/sent its 2 messages for the hour/);
    const notices = await readSiteNotices(sessionOf(test.database));
    expect(notices).toEqual([
      expect.objectContaining({ code: "mail_limit_reached", subject: `plugin:${PLUGIN}` }),
    ]);
    // Another plugin has its own hour.
    await installPlugin(test.database, { name: "@acme/other", version: "1.0.0" });
    await setup({ maxPerHour: 2 }).mail.forPlugin("@acme/other").send(message);
    tick(60 * 60 * 1000 + 1);
    await send.send(message);
    expect(await readSiteNotices(sessionOf(test.database))).toEqual([]);
    expect(await listJobs(test.database)).toHaveLength(4);
  });

  it("retries a failing transport, and after the last attempt the job is dead in System", async () => {
    const { sent, state, transport } = memory();
    const { send, run } = setup({ transport });
    state.failing = true;
    await send.send(message);
    for (let attempt = 1; attempt <= MAIL_ATTEMPTS; attempt++) {
      await run();
      tick(jobBackoff(attempt));
    }
    const [dead] = await listJobs(test.database);
    expect(dead).toMatchObject({
      status: "dead",
      attempts: MAIL_ATTEMPTS,
      lastError: "421 Service not available",
    });
    expect(sent).toEqual([]);
  });

  it("keeps a message at most 7 days, less with keepUntil, and never delivers it after that", async () => {
    const { sent, state, transport } = memory();
    const { mail, send, run } = setup({ transport });
    state.failing = true;
    await send.send(message);
    await send.send(message, { keepUntil: new Date(T0.getTime() + 60_000) });
    await send.send(message, { keepUntil: new Date(T0.getTime() + 30 * 24 * 60 * 60 * 1000) });
    const expiries = (await listJobs(test.database)).map(
      (job) => (job.payload as { expiresAt: string }).expiresAt,
    );
    const week = new Date(T0.getTime() + MAIL_KEEP_MAX_MS).toISOString();
    expect(expiries.sort()).toEqual(
      [new Date(T0.getTime() + 60_000).toISOString(), week, week].sort(),
    );

    // Past its keepUntil, a message is dropped unsent, even once the transport works.
    tick(2 * 60_000);
    state.failing = false;
    expect(await mail.purge()).toBe(1);
    await run();
    expect(sent).toHaveLength(2);

    // Dead or waiting, nothing outlives the week.
    state.failing = true;
    await send.send(message);
    tick(MAIL_KEEP_MAX_MS + 1);
    expect(await mail.purge()).toBe(1);
    expect(await listJobs(test.database)).toEqual([]);
  });

  it("drops a message past its time when its attempt comes, without sending it", async () => {
    const { sent, transport } = memory();
    const { send, run } = setup({ transport });
    await send.send(message, { keepUntil: new Date(T0.getTime() + 1000) });
    tick(2000);
    await run();
    expect(sent).toEqual([]);
    expect(await listJobs(test.database)).toEqual([]);
  });

  it("leaves the core's job names to the core: a plugin can neither queue nor run one", async () => {
    const seen: unknown[] = [];
    const jobs: Record<string, PluginJob> = {
      [MAIL_JOB]: { run: (payload) => void seen.push(payload) },
    };
    const queue = createPluginJobs({ database: test.database, plugin: PLUGIN, definitions: jobs });
    await expect(queue.enqueue(MAIL_JOB, message)).rejects.toThrow(/job of the core/);
    // A job of that name, however it got there, goes to the core's handler.
    const { sent, transport } = memory();
    const mail = createMailService({
      database: test.database,
      transport,
      settings: { from: { address: "site@example.com" }, maxPerHour: 100 },
      siteName: async () => "Site",
      now: () => clock,
    });
    await enqueueJob(test.database, {
      plugin: PLUGIN,
      name: MAIL_JOB,
      key: null,
      payload: { not: "a message" },
      runAt: clock,
      maxAttempts: 1,
      everyMs: null,
    });
    const runner = createJobRunner({
      database: test.database,
      plugins: () => [{ name: PLUGIN, jobs, context }],
      core: { [MAIL_JOB]: (job, signal) => mail.deliver(job, signal) },
      now: () => clock,
    });
    await runner.tick();
    await runner.drain();
    expect(seen).toEqual([]);
    expect(sent).toEqual([]);
    expect(await listJobs(test.database)).toEqual([]);
  });

  it("sends the admin's test message now, through the same envelope", async () => {
    const { sent, transport } = memory();
    const { mail } = setup({ transport });
    await mail.sendNow({ to: ["admin@example.com"], subject: "Test", text: "It works" });
    expect(sent).toEqual([
      {
        from: { address: "site@example.com", name: "Ana's Bakery" },
        to: ["admin@example.com"],
        replyTo: null,
        subject: "Test",
        text: "It works",
      },
    ]);
    await expect(
      setup({ transport: null }).mail.sendNow({ to: ["a@example.com"], subject: "T", text: "" }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
