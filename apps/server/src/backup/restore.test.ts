import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { readSetting, sessionOf, writeSetting } from "@coreleaf/db";
import type { SystemStatusResponse } from "@coreleaf/sdk";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../cli.ts";
import { bootTestServer, SECRET, signInAdmin, testFolder } from "../test-helpers.ts";
import { createBackup } from "./create.ts";
import { BACKUP_FORMAT, BACKUP_FORMAT_VERSION } from "./manifest.ts";
import { BACKUP_INSTANCE_SETTING } from "./scheduled.ts";
import { SITE_ENV, site, siteEnv } from "./site.test-data.ts";
import { backupSourceOf } from "./source.ts";
import { createTarWriter } from "./tar.ts";

const system = { actor: SYSTEM_ACTOR };
const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
});

/** A backup of the shared test site. */
async function backedUp() {
  const source = await site();
  // The scheduled backups' state of the site backed up: a restored copy starts its own.
  await writeSetting(sessionOf(source.server.database), BACKUP_INSTANCE_SETTING, "aaaaaaaaaaaa");
  const archive = join(source.folder, "site.tar.gz");
  await createBackup(await backupSourceOf(source.server), {
    file: archive,
    includeBucketMedia: false,
  });
  return { ...source, archive };
}

/** The environment of the restore command for a new, empty site in its own folder. */
function emptySite(key?: string) {
  const folder = testFolder();
  mkdirSync(join(folder, "data"), { recursive: true });
  if (key !== undefined) copyFileSync(key, join(folder, "data", "encryption.key"));
  return { folder, env: { CMS_AUTH_SECRET: SECRET, INIT_CWD: folder, ...siteEnv(folder) } };
}

const restore = (archive: string, env: Record<string, string>, ...flags: string[]) =>
  run(["restore", archive, ...flags], env, new PassThrough());

/** Starts the restored site, with its own cms.config.ts. */
async function start(folder: string) {
  copyFileSync(join(folder, "cms.config.restored.ts"), join(folder, "cms.config.ts"));
  return await bootTestServer(siteEnv(folder), { env: SITE_ENV });
}

/** Everything written in a folder but the data folder's `tmp/`, for "nothing was written". */
function written(folder: string): string[] {
  const out: string[] = [];
  const visit = (dir: string, prefix: string) => {
    for (const name of readdirSync(dir)) {
      const path = prefix === "" ? name : `${prefix}/${name}`;
      if (path === "data/tmp") continue;
      out.push(path);
      if (statSync(join(dir, name)).isDirectory()) visit(join(dir, name), path);
    }
  };
  visit(folder, "");
  return out.sort();
}

/** A process that holds the database open in WAL mode, as a running server does. */
async function holder(file: string): Promise<ChildProcess> {
  const child = spawn(
    process.execPath,
    [
      "-e",
      `const { DatabaseSync } = require("node:sqlite");
       const db = new DatabaseSync(process.argv[1]);
       db.exec("PRAGMA journal_mode = WAL");
       db.exec("CREATE TABLE IF NOT EXISTS t (x)");
       db.prepare("SELECT * FROM t").all();
       process.on("SIGTERM", () => { db.close(); process.exit(0); });
       console.log("ready");
       setInterval(() => {}, 1000);`,
      file,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  children.push(child);
  await once(child.stdout as NodeJS.ReadableStream, "data");
  return child;
}

describe("cms restore (ADR 0060)", () => {
  it("brings a backup back onto an empty site with its key: pages, files, plugins, settings and secrets", async () => {
    const { archive, key, media, pdf, page } = await backedUp();
    const target = emptySite(key.file);
    const result = await restore(archive, target.env);
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("Dropped 1 session(s)");
    expect(result.output).toContain("cms.config.restored.ts, not in use");
    expect(result.output).toContain("CMS_SMTP_PASS, CMS_SMTP_USER");
    expect(written(target.folder)).not.toContain("data/tmp/restore");

    const server = await start(target.folder);
    expect(await readSetting(sessionOf(server.database), BACKUP_INSTANCE_SETTING)).toBeUndefined();
    const settings = await server.settings.list(system);
    expect(settings.find((setting) => setting.key === "siteName")?.value).toBe("Leaf & Co");
    const secret = settings.find((setting) => setting.key === "plugin.@acme/notes.apiKey");
    expect(secret).toMatchObject({ secret: { available: true } });
    expect((await server.entries.get("pages", page.id, system)).values).toMatchObject({
      title: "About us",
    });
    const served = await server.media.serve(media.storageKey);
    const chunks: Uint8Array[] = [];
    for await (const chunk of served.body) chunks.push(chunk);
    expect(Buffer.concat(chunks)).toEqual(Buffer.from(pdf));
    const plugins = await server.plugins.list(system);
    expect(plugins.find((plugin) => plugin.name === "@acme/notes")).toMatchObject({
      status: "active",
      running: true,
      version: "1.0.0",
    });
  });

  it("stops without the backup's key and writes nothing; with --without-key it leaves the secrets out, makes a key, and the admin writes them again", async () => {
    const { archive, key } = await backedUp();
    const target = emptySite();
    const before = written(target.folder);
    await expect(restore(archive, target.env)).rejects.toThrow(
      `encrypted with the key ${key.key?.id}, and this site has no key. Put that key in the key file`,
    );
    expect(written(target.folder)).toEqual(before);

    const result = await restore(archive, target.env, "--without-key");
    expect(result.output).toContain("Created a new encryption key file");
    expect(result.output).toContain("Left out 2 secret(s)");
    expect(result.output).toContain("plugin.@acme/notes.apiKey");
    expect(result.output).toContain("a restore with its key brings them back");
    const keyFile = join(target.folder, "data", "encryption.key");
    expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    expect(readFileSync(keyFile, "utf8")).not.toBe(readFileSync(key.file, "utf8"));

    const server = await start(target.folder);
    const admin = await signInAdmin(server);
    const notices = async () =>
      (await admin.get<SystemStatusResponse>("/api/system/status")).body.notices.filter((notice) =>
        notice.code.startsWith("secret_"),
      );
    const settingOf = async (key: string) =>
      (await server.settings.list(system)).find((setting) => setting.key === key);
    expect(await settingOf("plugin.@acme/notes.apiKey")).toMatchObject({
      secret: { available: false },
    });
    // Forms made its secret again when it started; whatever held the old one must get the new one.
    expect(await settingOf("plugin.@coreleaf/plugin-forms.webhookSecret")).toMatchObject({
      secret: { available: true },
    });
    expect(await notices()).toEqual([
      {
        code: "secret_lost",
        subject: "setting:plugin.@acme/notes.apiKey",
        message:
          "The restore left out API key of @acme/notes, encrypted with the backup's key: write it again.",
      },
      {
        code: "secret_regenerated",
        subject: "setting:plugin.@coreleaf/plugin-forms.webhookSecret",
        message:
          "@coreleaf/plugin-forms made a new Webhook secret after the restore: copy it into the services that used the old one.",
      },
    ]);
    // Written again in the admin: its notice goes. The made one stays until someone dismisses it.
    expect(
      (
        await admin.request("PUT", "/api/settings", {
          values: { "plugin.@acme/notes.apiKey": "a new api key" },
        })
      ).status,
    ).toBe(200);
    expect(await settingOf("plugin.@acme/notes.apiKey")).toMatchObject({
      secret: { available: true },
    });
    expect((await notices()).map((notice) => notice.code)).toEqual(["secret_regenerated"]);
    const dismiss = (key: string) =>
      admin.request("POST", "/api/system/lost-secrets/dismiss", { key });
    expect((await dismiss("plugin.@coreleaf/plugin-forms.webhookSecret")).status).toBe(200);
    expect(await notices()).toEqual([]);
    expect((await dismiss("plugin.@coreleaf/plugin-forms.webhookSecret")).status).toBe(404);
  });

  it("refuses a site that is not empty, and an archive from a newer CMS", async () => {
    const { archive, key } = await backedUp();
    const target = emptySite(key.file);
    await restore(archive, target.env);
    await expect(restore(archive, target.env)).rejects.toThrow(
      "The site is not empty (its database has 1 user(s))",
    );
    const media = emptySite(key.file);
    mkdirSync(join(media.folder, "uploads"));
    writeFileSync(join(media.folder, "uploads", "photo.jpg"), "x");
    await expect(restore(archive, media.env)).rejects.toThrow("its media folder");

    const newer = join(testFolder(), "newer.tar.gz");
    const writer = createTarWriter(newer, new Date());
    const manifest = new TextEncoder().encode(
      JSON.stringify({
        format: BACKUP_FORMAT,
        formatVersion: BACKUP_FORMAT_VERSION,
        createdAt: new Date().toISOString(),
        coreVersion: "99.0.0",
        dialect: "sqlite",
        plugins: [],
        theme: null,
        storage: { id: "local", includesBucketMedia: false },
        encryptionKeyId: null,
        siteConfig: false,
        environment: [],
      }),
    );
    await writer.file({ path: "manifest.json", size: manifest.length, body: manifest });
    await writer.finish();
    const fresh = emptySite();
    await expect(restore(newer, fresh.env)).rejects.toThrow(
      "The backup comes from CMS 99.0.0, newer than this one",
    );
  });

  it("refuses while a server holds the database, and goes on after it crashed or stopped", async () => {
    const { archive, key } = await backedUp();
    const target = emptySite(key.file);
    const database = join(target.folder, "cms.db");
    const running = await holder(database);
    await expect(restore(archive, target.env)).rejects.toThrow(
      "The site is running. Stop the service (sudo systemctl stop cms) and try again.",
    );
    running.kill("SIGKILL");
    await once(running, "exit");
    expect((await restore(archive, target.env)).exitCode).toBe(0);

    const stopped = emptySite(key.file);
    const clean = await holder(join(stopped.folder, "cms.db"));
    clean.kill("SIGTERM");
    await once(clean, "exit");
    expect((await restore(archive, stopped.env)).exitCode).toBe(0);
  });

  it("refuses a truncated backup, writing nothing", async () => {
    const { archive, key } = await backedUp();
    truncateSync(archive, Math.floor(statSync(archive).size * 0.8));
    const target = emptySite(key.file);
    const before = written(target.folder);
    await expect(restore(archive, target.env)).rejects.toThrow(/truncated|damaged/);
    expect(written(target.folder)).toEqual(before);
    expect(existsSync(join(target.folder, "cms.db"))).toBe(false);
  });

  it("leaves the backup's cms.config.ts in the data folder when the site's folder is not its to write", async () => {
    const { archive, key } = await backedUp();
    const target = emptySite(key.file);
    const readOnly = join(target.folder, "app");
    mkdirSync(readOnly, { mode: 0o555 });
    try {
      const env = { ...target.env, CMS_CONFIG_FILE: join(readOnly, "cms.config.ts") };
      const result = await restore(archive, env);
      const restored = join(target.folder, "data", "cms.config.restored.ts");
      expect(result.output).toContain(`cms.config.ts to ${restored}, not in use`);
      expect(readFileSync(restored, "utf8")).toContain("CMS_SMTP_USER");
    } finally {
      chmodSync(readOnly, 0o755);
    }
  });
});
