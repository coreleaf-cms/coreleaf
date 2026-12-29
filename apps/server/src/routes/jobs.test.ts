import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { JobsResponse } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { bootTestServer, signInAdmin, signInAs, testFolder } from "../test-helpers.ts";

/** A plugin with jobs (ADR 0041): one that works and one that always fails. */
function jobsPlugin(dir: string, outbox: string) {
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "@acme/jobs", version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name: "@acme/jobs",
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Jobs" },
      permissions: { jobs: true, "api:routes": true },
    }),
  );
  writeFileSync(
    join(dir, "dist", "index.js"),
    `import { appendFileSync } from "node:fs";
export default {
  jobs: {
    send: { run: (payload) => appendFileSync(${JSON.stringify(outbox)}, JSON.stringify(payload) + "\\n") },
    broken: { maxAttempts: 1, run: () => { throw new Error("SMTP down"); } },
  },
  routes: [
    { method: "POST", path: "/queue", summary: "Queues", access: "session",
      response: { kind: "empty" },
      handler: async (_request, context) => {
        await context.jobs.enqueue("send", { to: "ana@example.com" }, { key: "welcome" });
        await context.jobs.enqueue("send", { to: "ana@example.com" }, { key: "welcome" });
        await context.jobs.enqueue("broken");
      } },
  ],
};
`,
  );
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 200; i += 1) {
    const value = await read();
    if (done(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("It did not happen in time");
}

describe("plugins' scheduled jobs (ADR 0041)", () => {
  it("runs queued jobs in the server, lists the dead ones in System, and retries them", async () => {
    const folder = testFolder();
    const outbox = join(folder, "outbox.txt");
    writeFileSync(outbox, "");
    jobsPlugin(join(folder, "jobs"), outbox);
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({ plugins: { packages: ["./jobs"] } })};\n`,
    );
    const server = await bootTestServer({ CMS_SITE_DIR: folder }, { jobPollMs: 20 });
    const admin = await signInAdmin(server);
    const body = { plugin: "@acme/jobs" };
    await admin.post("/api/plugins/install", body);
    await admin.post("/api/plugins/approve", body);
    await admin.post("/api/plugins/activate", body);

    expect((await admin.post("/api/plugins/@acme/jobs/queue", {})).status).toBe(204);
    // The bundled plugins' recurring jobs are listed too; this test is about its own.
    const jobs = async () =>
      (await admin.get<JobsResponse>("/api/system/jobs")).body.items.filter(
        (job) => job.plugin === "@acme/jobs",
      );
    const [dead] = await until(jobs, (items) => items.length === 1);
    // Queued twice with one key: sent once.
    expect(readFileSync(outbox, "utf8")).toBe('{"to":"ana@example.com"}\n');
    expect(dead).toMatchObject({
      plugin: "@acme/jobs",
      name: "broken",
      status: "dead",
      attempts: 1,
      maxAttempts: 1,
      lastError: "SMTP down",
      recurring: false,
    });

    const editor = await signInAs(server, "editor");
    expect((await editor.get("/api/system/jobs")).status).toBe(403);
    expect((await editor.post(`/api/system/jobs/${dead?.id}/retry`, {})).status).toBe(403);
    expect((await admin.post("/api/system/jobs/nope/retry", {})).status).toBe(404);

    const retried = await admin.post<{ status: string; attempts: number }>(
      `/api/system/jobs/${dead?.id}/retry`,
      {},
    );
    expect(retried.body).toMatchObject({ attempts: 0 });
    expect(retried.body.status).not.toBe("dead");
    // It fails again: dead once more, after one more attempt.
    await until(jobs, (items) => items[0]?.status === "dead");
    // Uninstalling with its data deletes its jobs, after a dry run that counts them.
    await admin.post("/api/plugins/deactivate", body);
    const deactivated = await admin.post("/api/plugins/uninstall", { ...body, deleteData: true });
    expect(deactivated.body).toMatchObject({ status: "needsConfirmation", jobs: 1 });
    await admin.post("/api/plugins/uninstall", { ...body, deleteData: true, confirm: true });
    expect(await jobs()).toEqual([]);
  });
});
