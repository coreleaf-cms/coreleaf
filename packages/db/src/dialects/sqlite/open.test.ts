import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { migrateSqlite, openSqlite } from "./open.ts";

const MIGRATIONS = fileURLToPath(new URL("../../../migrations/sqlite", import.meta.url));
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("SQLite migrations", () => {
  it("rebuild a parent table without running the ON DELETE actions of its children", () => {
    // The migrations before `member_role`, which rebuilds cms_users to widen its check.
    const all = readdirSync(MIGRATIONS).sort();
    const rebuild = all.findIndex((name) => name.endsWith("_member_role"));
    expect(rebuild).toBeGreaterThan(0);
    const before = mkdtempSync(join(tmpdir(), "cms-migrations-"));
    folders.push(before);
    for (const name of all.slice(0, rebuild))
      cpSync(join(MIGRATIONS, name), join(before, name), { recursive: true });

    const client = new DatabaseSync(":memory:");
    client.exec("PRAGMA foreign_keys = ON");
    const db = drizzle({ client });
    migrateSqlite(client, db, before);
    const now = Date.now();
    client
      .prepare(
        "INSERT INTO cms_users (id, name, email, role, created_at, updated_at) VALUES ('u1', 'Ana', 'ana@example.com', 'editor', ?, ?)",
      )
      .run(now, now);
    client
      .prepare(
        "INSERT INTO cms_sessions (id, user_id, token, expires_at, created_at, updated_at) VALUES ('s1', 'u1', 't1', ?, ?, ?)",
      )
      .run(now + 60_000, now, now);

    migrateSqlite(client, db);
    expect(client.prepare("SELECT count(*) AS n FROM cms_sessions").get()).toEqual({ n: 1 });
    expect(client.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    // The widened check takes the new role.
    client.prepare("UPDATE cms_users SET role = 'member' WHERE id = 'u1'").run();
    client.close();
  });
});

describe("SQLite connections", () => {
  it("sync every commit, whatever SQLite's compile-time default, in WAL mode", async () => {
    const folder = mkdtempSync(join(tmpdir(), "cms-open-"));
    folders.push(folder);
    const opened = openSqlite(join(folder, "cms.db"));
    try {
      // 2 is FULL.
      expect(opened.client.prepare("PRAGMA synchronous").get()).toEqual({ synchronous: 2 });
      expect(opened.client.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    } finally {
      await opened.close();
    }
  });
});
