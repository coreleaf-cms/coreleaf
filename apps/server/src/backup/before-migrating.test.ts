import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CMS_VERSION } from "@coreleaf/core";
import { coreMigrationsState, createDatabase, type Database } from "@coreleaf/db";
import { executeTestStatement, selectTestRows } from "@coreleaf/db/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bootTestServer, signInAdmin } from "../test-helpers.ts";
import {
  backupsFolderOf,
  CORE_VERSION_SETTING,
  copyBeforeMigrating,
  MIGRATION_COPIES_KEPT,
  readMigrationCopy,
} from "./before-migrating.ts";

const LAST = "20261221184704_last_sign_in";
const folders: string[] = [];
const opened: Database[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((database) => database.close()));
  for (const folder of folders.splice(0)) {
    if (statSync(folder, { throwIfNoEntry: false })) {
      chmodSync(folder, 0o700);
      rmSync(folder, { recursive: true, force: true });
    }
  }
});

/**
 * A site's folder whose database is one version behind: migrated, then its
 * last migration taken back, as a site of the previous version would be.
 */
async function siteOneVersionBehind(): Promise<{ folder: string; dataDir: string; file: string }> {
  const folder = mkdtempSync(join(tmpdir(), "cms-upgrade-"));
  folders.push(folder);
  const dataDir = join(folder, "data");
  const file = join(dataDir, "cms.db");
  mkdirSync(dataDir, { recursive: true });
  const database = createDatabase({ dialect: "sqlite", file });
  await database.migrate();
  await executeTestStatement(database, `DELETE FROM cms_core_migrations WHERE name = '${LAST}'`);
  await executeTestStatement(database, "ALTER TABLE cms_users DROP COLUMN last_sign_in_at");
  await executeTestStatement(
    database,
    `INSERT INTO cms_settings (key, value, updated_at) VALUES ('${CORE_VERSION_SETTING}', '"0.3.0"', ${Date.now()})`,
  );
  await database.close();
  return { folder, dataDir, file };
}

function bootOn(site: { dataDir: string; file: string }, warn = vi.fn()) {
  return bootTestServer(
    { CMS_DATA_DIR: site.dataDir, CMS_DATABASE_URL: `sqlite:${site.file}` },
    { logger: { info: vi.fn(), warn, error: vi.fn() } },
  );
}

function openOn(file: string): Database {
  const database = createDatabase({ dialect: "sqlite", file });
  opened.push(database);
  return database;
}

describe("the copy before migrating", () => {
  it("copies the database, readable by its owner only, before the pending migration runs", async () => {
    const site = await siteOneVersionBehind();
    const warn = vi.fn();
    const server = await bootOn(site, warn);
    const [name, ...others] = readdirSync(backupsFolderOf(site.dataDir));
    expect(others).toEqual([]);
    expect(name).toMatch(
      new RegExp(
        `^pre-migration-\\d{8}T\\d{6}Z-0\\.3\\.0-to-${CMS_VERSION.replaceAll(".", "\\.")}\\.db$`,
      ),
    );
    const copy = join(backupsFolderOf(site.dataDir), name ?? "");
    expect(statSync(copy).mode & 0o777).toBe(0o600);
    expect(statSync(backupsFolderOf(site.dataDir)).mode & 0o777).toBe(0o700);
    // The copy is the database as it was: the migration had not run yet.
    const before = openOn(copy);
    const columns = (await selectTestRows(before, "PRAGMA table_info(cms_users)")).map(
      (column) => column["name"],
    );
    expect(columns).not.toContain("last_sign_in_at");
    // And the site migrated after it, saying where the copy is.
    expect((await coreMigrationsState(server.database)).pending).toEqual([]);
    expect(warn.mock.calls.map(([message]) => String(message)).join("\n")).toContain(
      `Copied the database to ${copy}`,
    );
    expect(await readMigrationCopy(server.database)).toMatchObject({
      file: copy,
      from: "0.3.0",
      to: CMS_VERSION,
      migrations: [LAST],
    });
    // System says where it is, to whoever manages the settings.
    const status = await (await signInAdmin(server)).get("/api/system/status");
    expect(status.body).toMatchObject({
      migrationCopy: { file: copy, from: "0.3.0", to: CMS_VERSION },
    });
  });

  it("copies nothing when no migration is pending, nor for a new database", async () => {
    const site = await siteOneVersionBehind();
    const first = await bootOn(site);
    await first.close();
    // Closed already: the helper's own close must not run again.
    vi.spyOn(first, "close").mockResolvedValue();
    await bootOn(site);
    expect(readdirSync(backupsFolderOf(site.dataDir))).toHaveLength(1);
    const fresh = await bootTestServer();
    expect(await readMigrationCopy(fresh.database)).toBeNull();
  });

  it("stops the start, and migrates nothing, when the copy cannot be made", async () => {
    const site = await siteOneVersionBehind();
    mkdirSync(backupsFolderOf(site.dataDir), { mode: 0o500 });
    chmodSync(backupsFolderOf(site.dataDir), 0o500);
    await expect(bootOn(site)).rejects.toThrow(
      /Could not copy the database before migrating.*Nothing was migrated/s,
    );
    expect((await coreMigrationsState(openOn(site.file))).pending).toEqual([LAST]);
  });

  it("stops before copying when there is not room for it", async () => {
    const site = await siteOneVersionBehind();
    const database = openOn(site.file);
    await expect(
      copyBeforeMigrating({
        database,
        dataDir: site.dataDir,
        coreVersion: CMS_VERSION,
        logger: { info: vi.fn(), warn: vi.fn() },
        freeBytes: () => 1024,
      }),
    ).rejects.toThrow(/Not enough free space.*Nothing was migrated/s);
    expect(readdirSync(backupsFolderOf(site.dataDir))).toEqual([]);
    expect((await coreMigrationsState(database)).pending).toEqual([LAST]);
  });

  it(`keeps the ${MIGRATION_COPIES_KEPT} most recent copies`, async () => {
    const site = await siteOneVersionBehind();
    const database = openOn(site.file);
    for (const day of [1, 2, 3, 4]) {
      await copyBeforeMigrating({
        database,
        dataDir: site.dataDir,
        coreVersion: CMS_VERSION,
        logger: { info: vi.fn(), warn: vi.fn() },
        now: () => new Date(`2027-01-0${day}T10:00:00Z`),
      });
    }
    expect(readdirSync(backupsFolderOf(site.dataDir)).sort()).toEqual(
      [2, 3, 4].map((day) => `pre-migration-2027010${day}T100000Z-0.3.0-to-${CMS_VERSION}.db`),
    );
  });
});
