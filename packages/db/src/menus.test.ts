import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeTaxonomyDefinition } from "./entries/queries.ts";
import { deleteTerm, insertTerm } from "./entries/terms.ts";
import { execute } from "./internal/raw.ts";
import { relabelLocale, siteRouteLocales } from "./locales.ts";
import {
  deleteMenu,
  getMenu,
  insertMenu,
  listMenuItems,
  listMenuLocations,
  listMenus,
  type MenuItemRecord,
  menuItemTargets,
  menuItemUsage,
  replaceMenuItems,
  setMenuLocation,
  updateMenu,
} from "./menus.ts";
import { setArchiveRoute, setRoute, setTermRoute } from "./routes.ts";
import { sessionOf, transaction } from "./session.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "./testing.ts";
import { uuidv7 } from "./uuid.ts";

describe.each(testDialects())("menus on %s", (dialect) => {
  let test: TestDatabase;
  const session = () => sessionOf(test.database);

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
  });
  afterEach(async () => {
    await test.dispose();
  });

  const now = () => (dialect === "sqlite" ? String(Date.now()) : "now()");

  async function collection(slug: string): Promise<void> {
    await execute(
      test.database,
      `insert into cms_collections (slug, definition, hash, source, created_at, updated_at) select '${slug}', '{}', 'h', 'code', ${now()}, ${now()} where not exists (select 1 from cms_collections where slug = '${slug}')`,
    );
  }

  async function entry(status = "published"): Promise<string> {
    await collection("pages");
    const id = uuidv7();
    await execute(
      test.database,
      `insert into cms_entries (id, collection, slug, status, locale, created_at, updated_at) values ('${id}', 'pages', '${id}', '${status}', 'en', ${now()}, ${now()})`,
    );
    return id;
  }

  async function term(): Promise<string> {
    await writeTaxonomyDefinition(session(), "tags", { slug: "tags" }, "h", "code");
    const id = uuidv7();
    const at = new Date().toISOString();
    await insertTerm(session(), {
      id,
      taxonomy: "tags",
      slug: "news",
      name: "News",
      description: null,
      parent: null,
      position: null,
      createdAt: at,
      updatedAt: at,
    });
    return id;
  }

  const item = (overrides: Partial<MenuItemRecord>): MenuItemRecord => ({
    id: uuidv7(),
    parentId: null,
    kind: "url",
    label: "Link",
    entryId: null,
    termId: null,
    collection: null,
    url: "/somewhere",
    ...overrides,
  });

  it("creates, renames with a version check, lists and deletes menus", async () => {
    const main = await insertMenu(session(), { name: "Main", locale: "en" });
    const footer = await insertMenu(session(), { name: "Footer", locale: "en" });
    expect(await getMenu(session(), main.id)).toMatchObject({ name: "Main", version: 1 });
    expect(await getMenu(session(), "nope")).toBeNull();

    const renamed = await updateMenu(session(), main.id, "Header", 1);
    expect(renamed).toMatchObject({ name: "Header", version: 2 });
    // A stale version changes nothing.
    expect(await updateMenu(session(), main.id, "Other", 1)).toBeNull();
    expect(await getMenu(session(), main.id)).toMatchObject({ name: "Header", version: 2 });

    await replaceMenuItems(session(), main.id, [item({}), item({})]);
    await setMenuLocation(session(), "header", main.id);
    expect(
      (await listMenus(session())).map(({ name, items, locations }) => [name, items, locations]),
    ).toEqual([
      ["Footer", 0, []],
      ["Header", 2, ["header"]],
    ]);

    expect(await deleteMenu(session(), main.id)).toBe(true);
    expect(await deleteMenu(session(), main.id)).toBe(false);
    expect(await listMenuLocations(session())).toEqual([]);
    expect(await listMenuItems(session(), main.id)).toEqual([]);
    expect((await listMenus(session())).map((m) => m.id)).toEqual([footer.id]);
  });

  it("replaces the items in order, a child before its parent included", async () => {
    const menu = await insertMenu(session(), { name: "Main", locale: "en" });
    const parent = item({ label: "Parent" });
    const child = item({ label: "Child", parentId: parent.id });
    await transaction(test.database, (tx) => replaceMenuItems(tx, menu.id, [child, parent]));
    expect((await listMenuItems(session(), menu.id)).map((i) => i.label)).toEqual([
      "Child",
      "Parent",
    ]);
    const kept = { ...parent, label: "Renamed" };
    await transaction(test.database, (tx) => replaceMenuItems(tx, menu.id, [kept]));
    expect(await listMenuItems(session(), menu.id)).toEqual([kept]);
  });

  it("refuses an item whose target does not match its kind", async () => {
    const menu = await insertMenu(session(), { name: "Main", locale: "en" });
    await expect(
      replaceMenuItems(session(), menu.id, [item({ kind: "entry", url: "/x" })]),
    ).rejects.toThrow();
  });

  it("resolves each item's target: route, status, trash, term and collection", async () => {
    const menu = await insertMenu(session(), { name: "Main", locale: "en" });
    const published = await entry();
    const draft = await entry("draft");
    const tag = await term();
    await collection("posts");
    await setRoute(session(), {
      locale: "en",
      path: "/about",
      entryId: published,
      collection: "pages",
    });
    await setTermRoute(session(), { termId: tag, locale: "en", path: "/tags/news" });
    await setArchiveRoute(session(), { collection: "posts", locale: "en", path: "/posts" });
    await execute(
      test.database,
      `update cms_entries set deleted_at = ${now()} where id = '${draft}'`,
    );
    const items = [
      item({ kind: "entry", entryId: published, url: null, label: "" }),
      item({ kind: "entry", entryId: draft, url: null, label: "" }),
      item({ kind: "term", termId: tag, url: null, label: "" }),
      item({ kind: "archive", collection: "posts", url: null, label: "" }),
      item({ kind: "archive", collection: "gone", url: null, label: "" }),
      item({ kind: "url", url: "https://example.com" }),
    ];
    await replaceMenuItems(session(), menu.id, items);
    const targets = await menuItemTargets(session(), menu.id);
    expect(
      targets.map(({ kind, path, entry, term, collectionExists }) => ({
        kind,
        path,
        entry,
        term,
        collectionExists,
      })),
    ).toEqual([
      {
        kind: "entry",
        path: "/about",
        entry: { collection: "pages", status: "published", trashed: false },
        term: null,
        collectionExists: false,
      },
      {
        kind: "entry",
        path: null,
        entry: { collection: "pages", status: "draft", trashed: true },
        term: null,
        collectionExists: false,
      },
      {
        kind: "term",
        path: "/tags/news",
        entry: null,
        term: { taxonomy: "tags", name: "News" },
        collectionExists: false,
      },
      { kind: "archive", path: "/posts", entry: null, term: null, collectionExists: true },
      { kind: "archive", path: null, entry: null, term: null, collectionExists: false },
      { kind: "url", path: null, entry: null, term: null, collectionExists: false },
    ]);
  });

  it("deletes the items of a deleted entry or term, and their children move up", async () => {
    const main = await insertMenu(session(), { name: "Main", locale: "en" });
    const footer = await insertMenu(session(), { name: "Footer", locale: "en" });
    const about = await entry();
    const tag = await term();
    const parent = item({ kind: "entry", entryId: about, url: null });
    const child = item({ parentId: parent.id, label: "Child" });
    await replaceMenuItems(session(), main.id, [
      parent,
      child,
      item({ kind: "term", termId: tag, url: null }),
    ]);
    await replaceMenuItems(session(), footer.id, [
      item({ kind: "entry", entryId: about, url: null }),
    ]);
    expect(await menuItemUsage(session(), { entryId: about })).toEqual([
      { menuId: footer.id, name: "Footer", items: 1 },
      { menuId: main.id, name: "Main", items: 1 },
    ]);
    expect(await menuItemUsage(session(), { termId: tag })).toEqual([
      { menuId: main.id, name: "Main", items: 1 },
    ]);

    await execute(test.database, `delete from cms_entries where id = '${about}'`);
    await deleteTerm(session(), tag);
    expect(await listMenuItems(session(), main.id)).toEqual([{ ...child, parentId: null }]);
    expect(await listMenuItems(session(), footer.id)).toEqual([]);
    expect(await menuItemUsage(session(), { entryId: about })).toEqual([]);
  });

  it("assigns menus to locations by name, and empties one", async () => {
    const main = await insertMenu(session(), { name: "Main", locale: "en" });
    const footer = await insertMenu(session(), { name: "Footer", locale: "en" });
    await setMenuLocation(session(), "header", main.id);
    await setMenuLocation(session(), "footer", footer.id);
    await setMenuLocation(session(), "header", footer.id);
    expect(await listMenuLocations(session())).toEqual([
      { location: "footer", menuId: footer.id },
      { location: "header", menuId: footer.id },
    ]);
    await setMenuLocation(session(), "footer", null);
    expect(await listMenuLocations(session())).toEqual([{ location: "header", menuId: footer.id }]);
  });

  it("move with the site's language", async () => {
    const menu = await insertMenu(session(), { name: "Main", locale: "en" });
    expect(await siteRouteLocales(session())).toEqual(["en"]);
    await relabelLocale(session(), "en", "es");
    expect(await getMenu(session(), menu.id)).toMatchObject({ locale: "es" });
    expect(await siteRouteLocales(session())).toEqual(["es"]);
  });
});
