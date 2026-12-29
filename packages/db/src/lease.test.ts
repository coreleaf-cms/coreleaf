import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readSetting, writeSetting } from "./entries/queries.ts";
import { select } from "./internal/raw.ts";
import { acquireLease, releaseLease } from "./lease.ts";
import { sessionOf } from "./session.ts";
import { snapshotDatabase } from "./snapshot.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "./testing.ts";

const T0 = new Date("2026-12-04T12:00:00.000Z");
const later = (ms: number) => new Date(T0.getTime() + ms);

describe.each(testDialects())("leases and snapshots on %s", (dialect) => {
  let test: TestDatabase;
  let dir: string;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    dir = mkdtempSync(join(tmpdir(), "cms-snapshot-"));
  });
  afterEach(async () => {
    await test.dispose();
    rmSync(dir, { recursive: true, force: true });
  });

  it("gives a lease to one owner at a time until it is released or expires", async () => {
    const { database } = test;
    expect(await acquireLease(database, "schema", "a", 1000, T0)).toBeNull();
    expect(await acquireLease(database, "schema", "b", 1000, later(10))).toEqual({
      owner: "a",
      expiresAt: later(1000),
    });
    // Other names are independent; the owner renews its own lease.
    expect(await acquireLease(database, "other", "b", 1000, later(10))).toBeNull();
    expect(await acquireLease(database, "schema", "a", 1000, later(500))).toBeNull();
    expect(await acquireLease(database, "schema", "b", 1000, later(1200))).not.toBeNull();
    // Expired: free.
    expect(await acquireLease(database, "schema", "b", 1000, later(1600))).toBeNull();
    // Only the holder releases it.
    await releaseLease(database, "schema", "a");
    expect(await acquireLease(database, "schema", "c", 1000, later(1700))).not.toBeNull();
    await releaseLease(database, "schema", "b");
    expect(await acquireLease(database, "schema", "c", 1000, later(1700))).toBeNull();
  });

  it("lets only one of many concurrent owners take a lease", async () => {
    const results = await Promise.all(
      ["a", "b", "c", "d", "e"].map((owner) => acquireLease(test.database, "race", owner, 60_000)),
    );
    expect(results.filter((holder) => holder === null)).toHaveLength(1);
  });

  it("copies every CMS table as a restore point", async () => {
    const session = sessionOf(test.database);
    await writeSetting(session, "siteTitle", "Before");
    const snapshot = await snapshotDatabase(test.database, { directory: dir, label: "import" });
    await writeSetting(session, "siteTitle", "After");
    expect(await readSetting(session, "siteTitle")).toBe("After");
    if (snapshot.dialect === "sqlite") {
      expect(existsSync(snapshot.file)).toBe(true);
      const copy = new DatabaseSync(snapshot.file);
      const row = copy.prepare("SELECT value FROM cms_settings WHERE key = 'siteTitle'").get();
      copy.close();
      expect(row).toEqual({ value: '"Before"' });
    } else {
      const settings = snapshot.tables.find((t) => t.table === "cms_settings");
      expect(settings).toBeDefined();
      expect(snapshot.tables.map((t) => t.table)).toContain("cms_collections");
      const [row] = await select<{ value: unknown }>(
        test.database,
        `select value from cms_snapshots."${settings?.copy}" where key = 'siteTitle'`,
      );
      expect(row?.value).toBe("Before");
    }
  });
});
