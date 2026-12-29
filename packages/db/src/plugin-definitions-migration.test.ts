import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { drizzle as sqliteDrizzle } from "drizzle-orm/node-sqlite";
import { drizzle as postgresDrizzle } from "drizzle-orm/postgres-js";
import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterEach, describe, expect, it } from "vitest";
import { migrateSqlite } from "./dialects/sqlite/open.ts";
import { CORE_MIGRATIONS_TABLE } from "./names.ts";
import { createTestDatabaseUrl, testDialects } from "./testing.ts";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A copy of the dialect's migrations before `plugin_definitions`, and the full folder. */
function migrationsOf(dialect: "sqlite" | "postgres"): { before: string; all: string } {
  const all = fileURLToPath(new URL(`../migrations/${dialect}`, import.meta.url));
  const names = readdirSync(all).sort();
  const at = names.findIndex((name) => name.endsWith("_plugin_definitions"));
  expect(at).toBeGreaterThan(0);
  const before = mkdtempSync(join(tmpdir(), "cms-migrations-"));
  folders.push(before);
  for (const name of names.slice(0, at))
    cpSync(join(all, name), join(before, name), { recursive: true });
  return { before, all };
}

/**
 * A site with a collection, a singleton and a taxonomy, their content, routes
 * and media. `{at}` is a timestamp in the dialect's own type.
 */
const SEED = [
  "INSERT INTO cms_collections (slug, definition, hash, source, created_at, updated_at) VALUES ('posts', '{}', 'h', 'code', {at}, {at})",
  "INSERT INTO cms_singletons (slug, definition, hash, source, created_at, updated_at) VALUES ('home', '{}', 'h', 'runtime', {at}, {at})",
  "INSERT INTO cms_taxonomies (slug, definition, hash, source, created_at, updated_at) VALUES ('tags', '{}', 'h', 'code', {at}, {at})",
  "INSERT INTO cms_entries (id, collection, slug, status, locale, created_at, updated_at) VALUES ('00000000-0000-7000-8000-000000000001', 'posts', 'hello', 'published', 'en', {at}, {at})",
  "INSERT INTO cms_terms (id, taxonomy, slug, name, created_at, updated_at) VALUES ('00000000-0000-7000-8000-000000000002', 'tags', 'news', 'News', {at}, {at})",
  "INSERT INTO cms_routes (id, locale, path, kind, entry_id) VALUES ('00000000-0000-7000-8000-000000000003', 'en', '/hello', 'entry', '00000000-0000-7000-8000-000000000001')",
  "INSERT INTO cms_routes (id, locale, path, kind, term_id) VALUES ('00000000-0000-7000-8000-000000000004', 'en', '/tags/news', 'term', '00000000-0000-7000-8000-000000000002')",
  "INSERT INTO cms_media (id, storage_key, filename, mime, size, created_at, updated_at) VALUES ('00000000-0000-7000-8000-000000000005', 'k', 'a.png', 'image/png', 1, {at}, {at})",
  "INSERT INTO cms_content_media (id, media_id, singleton, locale, column_name) VALUES ('00000000-0000-7000-8000-000000000006', '00000000-0000-7000-8000-000000000005', 'home', 'en', 'body')",
];

const seed = (at: string) => SEED.map((statement) => statement.replaceAll("{at}", at));

const COUNTS: Record<string, number> = {
  cms_entries: 1,
  cms_terms: 1,
  cms_routes: 2,
  cms_content_media: 1,
};

describe.each(testDialects())("the plugin definitions migration on %s (ADR 0044)", (dialect) => {
  it("keeps entries, terms, routes and media through the change, and checks the owner", async () => {
    const { before, all } = migrationsOf(dialect);
    if (dialect === "sqlite") {
      const client = new DatabaseSync(":memory:");
      client.exec("PRAGMA foreign_keys = ON");
      const db = sqliteDrizzle({ client });
      migrateSqlite(client, db, before);
      for (const statement of seed("1")) client.exec(statement);
      migrateSqlite(client, db, all);
      for (const [table, n] of Object.entries(COUNTS)) {
        expect(client.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n });
      }
      expect(client.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
      expect(client.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(client.prepare("SELECT owner FROM cms_collections").get()).toEqual({ owner: null });
      client.exec(
        "INSERT INTO cms_collections (slug, definition, hash, source, owner, created_at, updated_at) VALUES ('products', '{}', 'h', 'plugin', '@acme/shop', 1, 1)",
      );
      for (const bad of [
        "INSERT INTO cms_collections (slug, definition, hash, source, created_at, updated_at) VALUES ('orders', '{}', 'h', 'plugin', 1, 1)",
        "INSERT INTO cms_taxonomies (slug, definition, hash, source, owner, created_at, updated_at) VALUES ('brands', '{}', 'h', 'code', '@acme/shop', 1, 1)",
      ]) {
        expect(() => client.exec(bad)).toThrow(/CHECK constraint failed/);
      }
      client.close();
      return;
    }
    const created = await createTestDatabaseUrl("postgres", "");
    const client = postgres(created.url, { max: 1, onnotice: () => {} });
    try {
      const db = postgresDrizzle({ client });
      const run = (folder: string) =>
        migratePostgres(db, {
          migrationsFolder: folder,
          migrationsTable: CORE_MIGRATIONS_TABLE,
          migrationsSchema: "public",
        });
      await run(before);
      for (const statement of seed("now()")) await client.unsafe(statement);
      await run(all);
      for (const [table, n] of Object.entries(COUNTS)) {
        const [row] = await client.unsafe(`SELECT count(*)::int AS n FROM ${table}`);
        expect(row).toEqual({ n });
      }
      await client.unsafe(
        "INSERT INTO cms_collections (slug, definition, hash, source, owner, created_at, updated_at) VALUES ('products', '{}', 'h', 'plugin', '@acme/shop', now(), now())",
      );
      await expect(
        client.unsafe(
          "INSERT INTO cms_collections (slug, definition, hash, source, created_at, updated_at) VALUES ('orders', '{}', 'h', 'plugin', now(), now())",
        ),
      ).rejects.toThrow(/cms_collections_owner_check/);
    } finally {
      await client.end({ timeout: 5 });
      await created.dispose();
    }
  });
});
