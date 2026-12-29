import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type SQL, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDatabase, drizzleOf } from "./database.ts";
import { CORE_MIGRATIONS_TABLE } from "./names.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "./testing.ts";
import { uuidv7 } from "./uuid.ts";

const CORE_TABLES = [
  "cms_accounts",
  "cms_collections",
  "cms_content_load",
  "cms_content_media",
  "cms_entries",
  "cms_entry_terms",
  "cms_jobs",
  "cms_media",
  "cms_media_orphans",
  "cms_menu_items",
  "cms_menu_locations",
  "cms_menus",
  "cms_plugin_migrations",
  "cms_plugins",
  "cms_redirects",
  "cms_revisions",
  "cms_routes",
  "cms_schema_migrations",
  "cms_sessions",
  "cms_settings",
  "cms_singletons",
  "cms_slug_history",
  "cms_taxonomies",
  "cms_terms",
  "cms_users",
  "cms_verifications",
];

describe.each(testDialects())("core tables on %s", (dialect) => {
  let test: TestDatabase;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
  });
  afterEach(async () => {
    await test.dispose();
  });

  async function rows<Row>(query: SQL): Promise<Row[]> {
    const handle = drizzleOf(test.database);
    const result =
      handle.dialect === "sqlite"
        ? await handle.db.all(query)
        : [...(await handle.db.execute(query, "objects"))];
    return result as Row[];
  }
  const count = async (query: SQL) => Number((await rows<{ n: number | string }>(query))[0]?.n);
  async function run(query: SQL): Promise<void> {
    const handle = drizzleOf(test.database);
    if (handle.dialect === "sqlite") await handle.db.run(query);
    else await handle.db.execute(query);
  }
  /** A timestamp as each dialect stores it. */
  const now = () => (dialect === "sqlite" ? Date.now() : new Date().toISOString());

  async function seedCollection(slug = "posts") {
    await run(sql`insert into cms_collections (slug, definition, hash, source, created_at, updated_at)
      values (${slug}, ${JSON.stringify({ slug })}, ${"h"}, ${"code"}, ${now()}, ${now()})`);
  }
  async function insertEntry(values: { slug: string; deletedAt?: boolean; collection?: string }) {
    const id = uuidv7();
    await run(sql`insert into cms_entries (id, collection, slug, status, locale, created_at, updated_at, deleted_at)
      values (${id}, ${values.collection ?? "posts"}, ${values.slug}, ${"draft"}, ${"en"}, ${now()}, ${now()},
        ${values.deletedAt === true ? now() : null})`);
    return id;
  }

  it("creates every core table and records the migration", async () => {
    const query =
      dialect === "sqlite"
        ? sql`select name from sqlite_master where type = 'table' and name like 'cms\\_%' escape '\\'`
        : sql`select table_name as name from information_schema.tables where table_schema = 'public' and table_name like 'cms\\_%'`;
    const names = (await rows<{ name: string }>(query)).map((r) => r.name).sort();
    expect(names).toEqual([...CORE_TABLES, CORE_MIGRATIONS_TABLE].sort());
  });

  it("applies migrations only once", async () => {
    await test.database.migrate();
    const folders = readdirSync(new URL(`../migrations/${dialect}`, import.meta.url));
    expect(await count(sql.raw(`select count(*) as n from ${CORE_MIGRATIONS_TABLE}`))).toBe(
      folders.length,
    );
  });

  it("keeps slugs unique per collection and locale, ignoring trashed entries", async () => {
    await seedCollection();
    await insertEntry({ slug: "hello" });
    await expect(insertEntry({ slug: "hello" })).rejects.toThrow();
    await run(sql`update cms_entries set deleted_at = ${now()} where slug = 'hello'`);
    await expect(insertEntry({ slug: "hello" })).resolves.toBeTypeOf("string");
    await expect(insertEntry({ slug: "hello", deletedAt: true })).resolves.toBeTypeOf("string");
  });

  it("enforces foreign keys", async () => {
    await expect(insertEntry({ slug: "orphan", collection: "missing" })).rejects.toThrow();
  });

  it("rejects unknown statuses", async () => {
    await seedCollection();
    await expect(
      run(sql`insert into cms_entries (id, collection, slug, status, locale, created_at, updated_at)
        values (${uuidv7()}, ${"posts"}, ${"x"}, ${"pending"}, ${"en"}, ${now()}, ${now()})`),
    ).rejects.toThrow();
  });

  it("deletes revisions and term links with their entry", async () => {
    await seedCollection();
    const entry = await insertEntry({ slug: "a" });
    await run(sql`insert into cms_revisions (id, entry_id, status, data, created_at)
      values (${uuidv7()}, ${entry}, ${"draft"}, ${"{}"}, ${now()})`);
    await run(sql`insert into cms_taxonomies (slug, definition, hash, source, created_at, updated_at)
      values (${"tags"}, ${"{}"}, ${"h"}, ${"code"}, ${now()}, ${now()})`);
    const term = uuidv7();
    await run(sql`insert into cms_terms (id, taxonomy, slug, name, created_at, updated_at)
      values (${term}, ${"tags"}, ${"news"}, ${"News"}, ${now()}, ${now()})`);
    await run(sql`insert into cms_entry_terms (entry_id, term_id) values (${entry}, ${term})`);

    await run(sql`delete from cms_entries where id = ${entry}`);
    expect(await count(sql`select count(*) as n from cms_revisions`)).toBe(0);
    expect(await count(sql`select count(*) as n from cms_entry_terms`)).toBe(0);
  });

  it("keeps a collection with entries from being deleted", async () => {
    await seedCollection();
    await insertEntry({ slug: "a" });
    await expect(run(sql`delete from cms_collections where slug = 'posts'`)).rejects.toThrow();
  });
});

describe("SQLite file databases", () => {
  it("enable foreign keys and WAL", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cms-db-"));
    const database = createDatabase({ dialect: "sqlite", file: join(dir, "nested", "cms.db") });
    try {
      await database.migrate();
      const handle = drizzleOf(database);
      if (handle.dialect !== "sqlite") throw new Error("expected SQLite");
      expect(await handle.db.get(sql`pragma journal_mode`)).toEqual({ journal_mode: "wal" });
      expect(await handle.db.get(sql`pragma foreign_keys`)).toEqual({ foreign_keys: 1 });
    } finally {
      await database.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
