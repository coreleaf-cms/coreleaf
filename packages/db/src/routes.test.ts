import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execute } from "./internal/raw.ts";
import {
  archiveRoute,
  deleteArchiveRoutes,
  deleteRoute,
  deleteRoutesOfCollection,
  deleteTermRoutes,
  findRoute,
  publicTermsByIds,
  routeOfEntry,
  routeOfTerm,
  routesOfCollection,
  setArchiveRoute,
  setEntryPositions,
  setRoute,
  setTermRoute,
  siblingEntryIds,
} from "./routes.ts";
import { sessionOf } from "./session.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "./testing.ts";
import { uuidv7 } from "./uuid.ts";

describe.each(testDialects())("routes on %s", (dialect) => {
  let test: TestDatabase;
  const session = () => sessionOf(test.database);

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
  });
  afterEach(async () => {
    await test.dispose();
  });

  async function entry(collection = "pages"): Promise<string> {
    const id = uuidv7();
    const now = dialect === "sqlite" ? String(Date.now()) : "now()";
    await execute(
      test.database,
      `insert into cms_collections (slug, definition, hash, source, created_at, updated_at) select '${collection}', '{}', 'h', 'code', ${now}, ${now} where not exists (select 1 from cms_collections where slug = '${collection}')`,
    );
    await execute(
      test.database,
      `insert into cms_entries (id, collection, slug, status, locale, created_at, updated_at) values ('${id}', '${collection}', '${id}', 'published', 'en', ${now}, ${now})`,
    );
    return id;
  }

  it("sets, moves, finds and deletes the route of an entry", async () => {
    const about = await entry();
    await setRoute(session(), {
      locale: "en",
      path: "/about",
      entryId: about,
      collection: "pages",
    });
    await expect(findRoute(session(), "en", "/about")).resolves.toEqual({
      kind: "entry",
      locale: "en",
      path: "/about",
      entryId: about,
      collection: "pages",
    });
    await expect(findRoute(session(), "es", "/about")).resolves.toBeNull();
    await setRoute(session(), {
      locale: "en",
      path: "/about-us",
      entryId: about,
      collection: "pages",
    });
    await expect(findRoute(session(), "en", "/about")).resolves.toBeNull();
    await expect(routeOfEntry(session(), about)).resolves.toMatchObject({ path: "/about-us" });
    await expect(routesOfCollection(session(), "pages")).resolves.toHaveLength(1);
    expect(await deleteRoute(session(), about)).toBe(true);
    expect(await deleteRoute(session(), about)).toBe(false);
    await expect(routeOfEntry(session(), about)).resolves.toBeNull();
  });

  it("gives a path to one entry per locale, across collections", async () => {
    const page = await entry("pages");
    const post = await entry("posts");
    await setRoute(session(), { locale: "en", path: "/hello", entryId: page, collection: "pages" });
    await expect(
      setRoute(session(), { locale: "en", path: "/hello", entryId: post, collection: "posts" }),
    ).rejects.toThrow();
    await setRoute(session(), { locale: "es", path: "/hello", entryId: post, collection: "posts" });
  });

  it("orders siblings by position, unplaced ones last, and renumbers them", async () => {
    const [a, b, c] = [await entry(), await entry(), await entry()];
    const position = (id: string | undefined, value: number) =>
      execute(test.database, `update cms_entries set position = ${value} where id = '${id}'`);
    await position(c, 0);
    await position(a, 5);
    expect(await siblingEntryIds(session(), "pages", "en", null)).toEqual([c, a, b]);
    expect(await siblingEntryIds(session(), "pages", "es", null)).toEqual([]);
    await setEntryPositions(
      session(),
      [b, a, c].filter((id) => id !== undefined),
    );
    expect(await siblingEntryIds(session(), "pages", "en", null)).toEqual([b, a, c]);
  });

  it("goes away with its entry", async () => {
    const page = await entry();
    await setRoute(session(), { locale: "en", path: "/gone", entryId: page, collection: "pages" });
    await execute(test.database, `delete from cms_entries where id = '${page}'`);
    await expect(findRoute(session(), "en", "/gone")).resolves.toBeNull();
  });

  async function term(taxonomy = "categories", slug = "news"): Promise<string> {
    const id = uuidv7();
    const now = dialect === "sqlite" ? String(Date.now()) : "now()";
    await execute(
      test.database,
      `insert into cms_taxonomies (slug, definition, hash, source, created_at, updated_at) select '${taxonomy}', '{}', 'h', 'code', ${now}, ${now} where not exists (select 1 from cms_taxonomies where slug = '${taxonomy}')`,
    );
    await execute(
      test.database,
      `insert into cms_terms (id, taxonomy, slug, name, created_at, updated_at) values ('${id}', '${taxonomy}', '${slug}', '${slug}', ${now}, ${now})`,
    );
    return id;
  }

  it("gives terms by id with their path in a locale, in one query", async () => {
    const news = await term("categories", "news");
    const red = await term("colors", "red");
    await setTermRoute(session(), { termId: news, locale: "en", path: "/categories/news" });
    const found = await publicTermsByIds(session(), [red, news, news, uuidv7(), "not-an-id"], "en");
    expect(found.sort((a, b) => a.slug.localeCompare(b.slug))).toEqual([
      { id: news, taxonomy: "categories", name: "news", slug: "news", path: "/categories/news" },
      // A taxonomy without routes: no path.
      { id: red, taxonomy: "colors", name: "red", slug: "red", path: null },
    ]);
    // Another locale has no route of its own.
    expect((await publicTermsByIds(session(), [news], "es"))[0]?.path).toBeNull();
    expect(await publicTermsByIds(session(), [], "en")).toEqual([]);
  });

  it("holds archives and terms, which collide with entries on one index", async () => {
    const page = await entry();
    const news = await term();
    await setArchiveRoute(session(), { collection: "products", locale: "en", path: "/products" });
    await setTermRoute(session(), { termId: news, locale: "en", path: "/categories/news" });
    await expect(findRoute(session(), "en", "/products")).resolves.toEqual({
      kind: "archive",
      locale: "en",
      path: "/products",
      collection: "products",
    });
    await expect(findRoute(session(), "en", "/categories/news")).resolves.toEqual({
      kind: "term",
      locale: "en",
      path: "/categories/news",
      termId: news,
      taxonomy: "categories",
    });
    await expect(archiveRoute(session(), "products", "en")).resolves.toMatchObject({
      path: "/products",
    });
    await expect(routeOfTerm(session(), news, "en")).resolves.toMatchObject({
      path: "/categories/news",
    });
    // One unique (locale, path) for every kind.
    await expect(
      setRoute(session(), { locale: "en", path: "/products", entryId: page, collection: "pages" }),
    ).rejects.toThrow();
    await expect(
      setArchiveRoute(session(), { collection: "events", locale: "en", path: "/categories/news" }),
    ).rejects.toThrow();
    // Entry routes of a collection never include its archive.
    await expect(routesOfCollection(session(), "products")).resolves.toEqual([]);
    expect(await deleteRoutesOfCollection(session(), "products")).toBe(0);

    await setTermRoute(session(), { termId: news, locale: "en", path: "/categories/updates" });
    await expect(findRoute(session(), "en", "/categories/news")).resolves.toBeNull();
    expect(await deleteTermRoutes(session(), "categories")).toBe(1);
    expect(await deleteArchiveRoutes(session(), "products")).toBe(1);
    await expect(findRoute(session(), "en", "/products")).resolves.toBeNull();
  });

  it("goes away with its term", async () => {
    const news = await term();
    await setTermRoute(session(), { termId: news, locale: "en", path: "/categories/news" });
    await execute(test.database, `delete from cms_terms where id = '${news}'`);
    await expect(findRoute(session(), "en", "/categories/news")).resolves.toBeNull();
  });

  it("refuses rows that do not point at exactly one thing of their kind", async () => {
    const page = await entry();
    const news = await term();
    const insert = (
      kind: string,
      entryId: string | null,
      termId: string | null,
      collection: string | null,
    ) =>
      execute(
        test.database,
        `insert into cms_routes (id, locale, path, kind, entry_id, term_id, collection) values ('${uuidv7()}', 'en', '/x-${uuidv7()}', '${kind}', ${entryId === null ? "null" : `'${entryId}'`}, ${termId === null ? "null" : `'${termId}'`}, ${collection === null ? "null" : `'${collection}'`})`,
      );
    await expect(insert("entry", null, null, null)).rejects.toThrow();
    await expect(insert("entry", page, null, "pages")).rejects.toThrow();
    await expect(insert("entry", page, news, null)).rejects.toThrow();
    await expect(insert("term", null, null, null)).rejects.toThrow();
    await expect(insert("term", null, news, "categories")).rejects.toThrow();
    await expect(insert("archive", null, null, null)).rejects.toThrow();
    await expect(insert("archive", page, null, "pages")).rejects.toThrow();
    await expect(insert("page", page, null, null)).rejects.toThrow();
    await insert("entry", page, null, null);
    await insert("term", null, news, null);
    await insert("archive", null, null, "products");
  });
});
