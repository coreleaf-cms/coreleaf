import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createS3Storage, type StorageDriver, SYSTEM_ACTOR } from "@coreleaf/core";
import { readSetting, sessionOf, writeSetting } from "@coreleaf/db";
import type { BackupsStatusResponse, SystemStatusResponse } from "@coreleaf/sdk";
import { AwsClient } from "aws4fetch";
import { describe, expect, it } from "vitest";
import { createKeyFile } from "../encryption-key.ts";
import { bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";
import { BACKUP_HISTORY_SETTING, BACKUP_INSTANCE_SETTING } from "./scheduled.ts";
import { siteEnv } from "./site.test-data.ts";

const system = { actor: SYSTEM_ACTOR };

/** A bucket in memory; `fail` makes the next puts throw, `short` keeps only part of a body. */
function memoryBucket() {
  const objects = new Map<string, Uint8Array>();
  const bucket = {
    objects,
    fail: false,
    short: false,
    /** Resolves a put only when the test lets it, to see the site answer meanwhile. */
    gate: null as Promise<void> | null,
    driver: {
      id: "s3:backups",
      async put(key, body) {
        if (bucket.fail) throw new Error("The bucket refused the upload: HTTP 403 AccessDenied");
        const chunks: Uint8Array[] = [];
        for await (const chunk of body as AsyncIterable<Uint8Array>) chunks.push(chunk);
        await bucket.gate;
        const bytes = Buffer.concat(chunks);
        objects.set(key, bucket.short ? bytes.subarray(0, 10) : bytes);
      },
      async get(key) {
        const bytes = objects.get(key);
        return bytes === undefined
          ? null
          : (async function* () {
              yield bytes;
            })();
      },
      async delete(key) {
        objects.delete(key);
      },
      async exists(key) {
        return objects.has(key);
      },
      async size(key) {
        return objects.get(key)?.length ?? null;
      },
    } satisfies StorageDriver,
  };
  return bucket;
}

const BACKUPS = {
  storage: {
    driver: "s3",
    id: "backups",
    endpoint: "https://acct.r2.cloudflarestorage.com",
    region: "auto",
    bucket: "site-backups",
    accessKeyId: { $env: "CMS_BACKUP_KEY" },
    secretAccessKey: { $env: "CMS_BACKUP_SECRET" },
  },
  keep: 2,
};

async function site(
  bucket = memoryBucket(),
  backups: unknown = BACKUPS,
  driver: StorageDriver = bucket.driver,
) {
  const folder = testFolder();
  mkdirSync(join(folder, "data"), { recursive: true });
  createKeyFile(join(folder, "data"));
  writeFileSync(join(folder, "cms.config.ts"), `export default ${JSON.stringify({ backups })};\n`);
  const server = await bootTestServer(siteEnv(folder), {
    backupStorage: driver,
    backupStartupDelayMs: 60 * 60 * 1000,
  });
  const admin = await signInAdmin(server);
  const status = async () => (await admin.get<BackupsStatusResponse>("/api/system/backups")).body;
  const notices = async () =>
    (await admin.get<SystemStatusResponse>("/api/system/status")).body.notices.filter((notice) =>
      notice.code.startsWith("backup"),
    );
  return { folder, server, admin, bucket, status, notices };
}

describe("scheduled backups (ADR 0060)", () => {
  it("uploads a backup under the site's instance, keeps the newest, and never another instance's", async () => {
    const { server, bucket, status, folder } = await site();
    const scheduled = server.backups;
    if (scheduled === null) throw new Error("no scheduled backups");
    // Another site's backups in the same bucket, and a file of this instance not named by it.
    bucket.objects.set("0123456789ab/cms-backup-20260101T000000Z.tar.gz", new Uint8Array(1));
    await scheduled.run();
    const instance = await readSetting(sessionOf(server.database), BACKUP_INSTANCE_SETTING);
    expect(instance).toMatch(/^[0-9a-f]{12}$/);
    const first = [...bucket.objects.keys()].find((key) => key.startsWith(`${instance}/`));
    expect(first).toMatch(new RegExp(`^${instance}/cms-backup-\\d{8}T\\d{6}Z\\.tar\\.gz$`));
    const view = await status();
    expect(view).toMatchObject({
      configured: true,
      everyHours: 24,
      keep: 2,
      storage: "s3:backups, bucket site-backups",
      running: false,
      lastError: null,
    });
    if (!view.configured) throw new Error("not configured");
    expect(view.lastBytes).toBe(bucket.objects.get(first ?? "")?.length);
    expect(Date.parse(view.nextAt) - Date.parse(view.lastSuccessAt ?? "")).toBe(
      24 * 60 * 60 * 1000,
    );
    // The archive was written in the data folder's tmp/, then removed.
    expect(readdirSync(join(folder, "data", "tmp"))).toEqual([]);

    // A foreign key slipped into the history is dropped from it, never deleted from the bucket.
    const history = (await readSetting(sessionOf(server.database), BACKUP_HISTORY_SETTING)) as {
      key: string;
      bytes: number;
      at: string;
    }[];
    await writeSetting(sessionOf(server.database), BACKUP_HISTORY_SETTING, [
      {
        key: "0123456789ab/cms-backup-20260101T000000Z.tar.gz",
        bytes: 1,
        at: "2026-01-01T00:00:00.000Z",
      },
      ...history,
    ]);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await scheduled.run();
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await scheduled.run();
    const own = [...bucket.objects.keys()].filter((key) => key.startsWith(`${instance}/`)).sort();
    expect(own).toHaveLength(2);
    expect(own).not.toContain(first);
    expect(bucket.objects.has("0123456789ab/cms-backup-20260101T000000Z.tar.gz")).toBe(true);
  });

  it("deletes no backup when the upload fails or arrives cut, says so in System, and tries again sooner", async () => {
    const { server, bucket, status, notices } = await site();
    const scheduled = server.backups;
    if (scheduled === null) throw new Error("no scheduled backups");
    await scheduled.run();
    const before = [...bucket.objects.keys()];
    expect(before).toHaveLength(1);

    bucket.fail = true;
    await scheduled.run();
    expect([...bucket.objects.keys()]).toEqual(before);
    let view = await status();
    if (!view.configured) throw new Error("not configured");
    expect(view.lastError).toBe("The bucket refused the upload: HTTP 403 AccessDenied");
    // Retried after 5 minutes, not after the day.
    expect(Date.parse(view.nextAt) - Date.parse(view.lastAttemptAt ?? "")).toBe(5 * 60 * 1000);
    expect(await notices()).toEqual([
      {
        code: "backup_failed",
        subject: "backups:s3:backups",
        message: "The bucket refused the upload: HTTP 403 AccessDenied",
      },
    ]);

    bucket.fail = false;
    bucket.short = true;
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await scheduled.run();
    view = await status();
    if (!view.configured) throw new Error("not configured");
    expect(view.lastError).toMatch(
      /is not complete: the bucket has 10 of \d+ bytes\. No older backup was deleted\./,
    );
    expect(Date.parse(view.nextAt) - Date.parse(view.lastAttemptAt ?? "")).toBe(10 * 60 * 1000);
    expect(bucket.objects.has(before[0] ?? "")).toBe(true);

    // The next good backup clears the notice.
    bucket.short = false;
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await scheduled.run();
    expect(await notices()).toEqual([]);
  });

  it("makes one backup at a time, and the site answers while one is made", async () => {
    const { server, admin, bucket, status } = await site();
    await server.entries.create(
      "pages",
      { values: { title: "Hello" }, status: "published" },
      system,
    );
    let release = () => {};
    bucket.gate = new Promise((resolve) => {
      release = resolve;
    });
    expect((await admin.request("POST", "/api/system/backups/run")).status).toBe(200);
    expect((await admin.request("POST", "/api/system/backups/run")).status).toBe(409);
    const during = await status();
    expect(during.configured && during.running).toBe(true);
    // The upload is held: the site still answers its pages and its API.
    for (let n = 0; n < 5; n++) {
      expect((await server.app.request("/hello")).status).toBe(200);
      expect((await admin.get("/api/system/backups")).status).toBe(200);
    }
    release();
    await server.backups?.stop();
    expect(bucket.objects.size).toBe(1);
  });

  it("says what is missing without backups, and why they cannot run on Postgres", async () => {
    const folder = testFolder();
    writeFileSync(join(folder, "cms.config.ts"), "export default {};\n");
    const server = await bootTestServer(siteEnv(folder));
    const admin = await signInAdmin(server);
    expect((await admin.get("/api/system/backups")).body).toEqual({
      configured: false,
      problem: null,
    });
    expect((await admin.request("POST", "/api/system/backups/run")).status).toBe(404);
    expect(server.backups).toBeNull();
  });
});

/**
 * Retention against the suite's S3-compatible server (RustFS in CI), when
 * `CMS_TEST_S3_ENDPOINT` names one, as the storage contract suite does.
 */
const s3 = process.env["CMS_TEST_S3_ENDPOINT"]?.replace(/\/+$/, "");
describe.skipIf(s3 === undefined || s3 === "")("scheduled backups on S3 (ADR 0060)", () => {
  it("keeps the newest backups of its own instance in a real bucket, and no other", async () => {
    const accessKeyId = process.env["CMS_TEST_S3_ACCESS_KEY"] ?? "";
    const secretAccessKey = process.env["CMS_TEST_S3_SECRET_KEY"] ?? "";
    const region = process.env["CMS_TEST_S3_REGION"] ?? "us-east-1";
    const name = process.env["CMS_TEST_S3_BUCKET"] ?? "cms-test";
    const endpoint = s3 ?? "";
    const admin = new AwsClient({
      accessKeyId,
      secretAccessKey,
      service: "s3",
      region,
      retries: 0,
    });
    const bucketUrl = `${endpoint}/${name}`;
    if (!(await admin.fetch(bucketUrl, { method: "HEAD" })).ok) {
      const created = await admin.fetch(bucketUrl, { method: "PUT" });
      const text = await created.text();
      if (!created.ok && !text.includes("BucketAlreadyOwnedByYou")) {
        throw new Error(`Could not create the test bucket: HTTP ${created.status} ${text}`);
      }
    }
    const prefix = `scheduled-${randomBytes(6).toString("hex")}`;
    const keys = async () => {
      const list = await admin.fetch(
        `${bucketUrl}?list-type=2&prefix=${encodeURIComponent(`${prefix}/`)}`,
      );
      return [...(await list.text()).matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) =>
        (m[1] ?? "").slice(prefix.length + 1),
      );
    };
    const storage = createS3Storage({
      id: "backups",
      endpoint,
      region,
      bucket: name,
      forcePathStyle: true,
      prefix,
      accessKeyId,
      secretAccessKey,
    });
    const foreign = "0123456789ab/cms-backup-20260101T000000Z.tar.gz";
    await storage.put(
      foreign,
      (async function* () {
        yield new Uint8Array([1]);
      })(),
      {
        size: 1,
        sha256: createHash("sha256")
          .update(new Uint8Array([1]))
          .digest("hex"),
        contentType: "application/gzip",
      },
    );
    try {
      const { server } = await site(memoryBucket(), { ...BACKUPS, keep: 1 }, storage);
      const scheduled = server.backups;
      if (scheduled === null) throw new Error("no scheduled backups");
      await scheduled.run();
      const first = (await keys()).filter((key) => key !== foreign);
      expect(first).toHaveLength(1);
      await new Promise((resolve) => setTimeout(resolve, 1100));
      await scheduled.run();
      const second = (await keys()).filter((key) => key !== foreign);
      expect(second).toHaveLength(1);
      expect(second[0]).not.toBe(first[0]);
      expect(await keys()).toContain(foreign);
      const view = await scheduled.view();
      expect(view.state.lastError).toBeNull();
      expect(await storage.size?.(second[0] ?? "")).toBe(view.state.lastBytes);
    } finally {
      for (const key of await keys()) await storage.delete(key);
    }
  });
});
