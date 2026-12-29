import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { CollectionInput, TaxonomyInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR, userActor } from "./access.ts";
import { type ChangeListener, createChangeEvents } from "./changes.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { ConflictError, MigrationError, ValidationError } from "./errors.ts";
import { createMenusService, type MenusService } from "./menus.ts";
import { createSchemaRegistry, type SchemaRegistry } from "./registry.ts";
import { createTermsService, type TermsService } from "./terms.ts";

const title = { name: "title", label: "Title", type: "text", required: true } as const;
const pages: CollectionInput = {
  slug: "pages",
  labels: { singular: "Page", plural: "Pages" },
  fields: [title],
  routing: { pattern: "/:path" },
  supports: { hierarchical: true },
};
const products: CollectionInput = {
  slug: "products",
  labels: { singular: "Product", plural: "Products" },
  fields: [title],
  archive: true,
};
const tags: TaxonomyInput = { slug: "tags", labels: { singular: "Tag", plural: "Tags" } };
const system = { actor: SYSTEM_ACTOR };

const issuesOf = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ValidationError);
  return (error as ValidationError).issues.map(({ path, code }) => ({ path, code }));
};

function listening(listener: ChangeListener) {
  const changes = createChangeEvents();
  changes.listen(listener);
  return changes;
}

describe.each(testDialects())("menus on %s", (dialect) => {
  let test: TestDatabase;
  let registry: SchemaRegistry;
  let entries: EntriesService;
  let terms: TermsService;
  let menus: MenusService;
  let committed: string[][];

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    registry = await createSchemaRegistry({
      database: test.database,
      collections: [pages],
      taxonomies: [tags],
      snapshotDirectory: mkdtempSync(join(tmpdir(), "cms-menus-")),
    });
    // At runtime, so a test can change and remove it.
    await registry.collections.create(products, system);
    entries = createEntriesService({ database: test.database, registry });
    terms = createTermsService({ database: test.database, registry });
    committed = [];
    menus = createMenusService({
      database: test.database,
      registry,
      changes: listening((name, event) => {
        if (name === "menus:changed") committed.push([...(event as { tags: string[] }).tags]);
      }),
    });
  });
  afterEach(async () => {
    await test.dispose();
  });

  const page = (name: string, status: "published" | "draft" = "published") =>
    entries.create("pages", { values: { title: name }, status }, system);

  it("saves a whole menu, gives new items ids, and shows what each one points to", async () => {
    const about = await page("About us");
    const news = await terms.create("tags", { name: "News" }, system);
    const created = await menus.create({ name: "Main" }, system);
    expect(created).toMatchObject({ name: "Main", locale: "en", version: 1, items: [] });

    const { menu, keys } = await menus.update(
      created.id,
      {
        name: "Header",
        expectedVersion: 1,
        items: [
          { key: "a", target: { kind: "entry", entryId: about.id } },
          { key: "b", parent: "a", target: { kind: "term", termId: news.id } },
          { key: "c", label: "All products", target: { kind: "archive", collection: "products" } },
          { key: "d", label: "Shop", target: { kind: "url", url: "https://example.com/shop" } },
        ],
      },
      system,
    );
    expect(menu.version).toBe(2);
    expect(
      menu.items.map(({ id, parent, label, title, url, hidden }) => ({
        id,
        parent,
        label,
        title,
        url,
        hidden,
      })),
    ).toEqual([
      { id: keys["a"], parent: null, label: "", title: "About us", url: "/about-us", hidden: null },
      {
        id: keys["b"],
        parent: keys["a"],
        label: "",
        title: "News",
        url: "/tags/news",
        hidden: null,
      },
      {
        id: keys["c"],
        parent: null,
        label: "All products",
        title: "Products",
        url: "/products",
        hidden: null,
      },
      {
        id: keys["d"],
        parent: null,
        label: "Shop",
        title: null,
        url: "https://example.com/shop",
        hidden: null,
      },
    ]);
    expect(committed).toEqual([[`menu:${created.id}`], [`menu:${created.id}`]]);

    // Saved again by id: the ids stay; dropping an item removes it.
    const again = await menus.update(
      created.id,
      {
        name: "Header",
        expectedVersion: 2,
        items: menu.items
          .filter((item) => item.id !== keys["d"])
          .map(({ id, parent, label, target }) => ({ id, parent, label, target })),
      },
      system,
    );
    expect(again.menu.items.map((item) => item.id)).toEqual([keys["a"], keys["b"], keys["c"]]);
  });

  it("runs the loader's step inside the transaction that creates a menu, and undoes the menu when it throws", async () => {
    const seen: string[] = [];
    const created = await menus.create(
      { name: "Main" },
      {
        ...system,
        inTransaction: async (_session, menu) => {
          seen.push(menu.id);
        },
      },
    );
    expect(seen).toEqual([created.id]);
    await expect(
      menus.create(
        { name: "Footer" },
        {
          ...system,
          inTransaction: async () => {
            throw new Error("the log is gone");
          },
        },
      ),
    ).rejects.toThrow("the log is gone");
    expect((await menus.list(system)).map((menu) => menu.name)).toEqual(["Main"]);
  });

  it("refuses a stale version, an item of another menu and a target that does not exist", async () => {
    const one = await menus.create(
      { name: "One", items: [{ key: "x", label: "X", target: { kind: "url", url: "/x" } }] },
      system,
    );
    const two = await menus.create({ name: "Two" }, system);
    const stale = await menus
      .update(one.id, { name: "One", expectedVersion: 7, items: [] }, system)
      .catch((e: unknown) => e);
    expect(stale).toBeInstanceOf(ConflictError);
    expect((stale as ConflictError).details).toEqual({
      reason: "stale_version",
      currentVersion: 1,
    });

    const foreign = one.items[0]?.id ?? "";
    expect(
      await issuesOf(
        menus.update(
          two.id,
          {
            name: "Two",
            expectedVersion: 1,
            items: [
              { id: foreign, label: "X", target: { kind: "url", url: "/x" } },
              {
                key: "e",
                target: { kind: "entry", entryId: "0190a3c4-0000-7000-8000-000000000001" },
              },
              { key: "t", target: { kind: "term", termId: "nope" } },
              { key: "p", target: { kind: "archive", collection: "pages" } },
            ],
          },
          system,
        ),
      ),
    ).toEqual([
      { path: ["items", 0, "id"], code: "not_found" },
      { path: ["items", 1, "target", "entryId"], code: "not_found" },
      { path: ["items", 2, "target", "termId"], code: "not_found" },
      { path: ["items", 3, "target", "collection"], code: "not_found" },
    ]);
    expect(
      await issuesOf(
        menus.update(
          two.id,
          {
            name: "Two",
            expectedVersion: 1,
            items: [{ key: "j", label: "J", target: { kind: "url", url: "javascript:alert(1)" } }],
          },
          system,
        ),
      ),
    ).toEqual([{ path: ["items", 0, "target", "url"], code: "invalid_link" }]);
  });

  it("hides an item while its entry is a draft or in the trash, and the children of a hidden item", async () => {
    const about = await page("About");
    const menu = await menus.create(
      {
        name: "Main",
        items: [
          { key: "a", target: { kind: "entry", entryId: about.id } },
          { key: "b", parent: "a", label: "Child", target: { kind: "url", url: "/child" } },
        ],
      },
      system,
    );
    await menus.setLocations({ header: menu.id }, system);
    const shown = async () => (await menus.forLocation("header"))?.items;
    const hidden = async () => (await menus.get(menu.id, system)).items.map((item) => item.hidden);

    expect(await shown()).toEqual([
      {
        label: "About",
        url: "/about",
        children: [{ label: "Child", url: "/child", children: [] }],
      },
    ]);

    await entries.trash("pages", about.id, system);
    expect(await shown()).toEqual([]);
    expect(await hidden()).toEqual(["trashed", "parentHidden"]);

    const restored = await entries.restore("pages", about.id, system);
    expect(restored.status).toBe("draft");
    expect(await hidden()).toEqual(["unpublished", "parentHidden"]);

    await entries.update(
      "pages",
      about.id,
      { status: "published", expectedVersion: restored.version },
      system,
    );
    expect(await hidden()).toEqual([null, null]);
    expect((await shown())?.map((item) => item.url)).toEqual(["/about"]);
  });

  it("follows the entry's route when it moves", async () => {
    const about = await page("About");
    const menu = await menus.create(
      { name: "Main", items: [{ key: "a", target: { kind: "entry", entryId: about.id } }] },
      system,
    );
    await menus.setLocations({ header: menu.id }, system);
    await entries.update(
      "pages",
      about.id,
      { slug: "who-we-are", expectedVersion: about.version },
      system,
    );
    expect((await menus.forLocation("header"))?.items[0]).toMatchObject({
      label: "About",
      url: "/who-we-are",
    });
  });

  it("returns the tags of the menu, its location and every target, hidden ones included", async () => {
    const about = await page("About");
    const draft = await page("Soon", "draft");
    const news = await terms.create("tags", { name: "News" }, system);
    const menu = await menus.create(
      {
        name: "Main",
        items: [
          { key: "a", target: { kind: "entry", entryId: about.id } },
          { key: "b", target: { kind: "entry", entryId: draft.id } },
          { key: "c", target: { kind: "term", termId: news.id } },
          { key: "d", target: { kind: "archive", collection: "products" } },
          { key: "e", label: "Out", target: { kind: "url", url: "https://example.com" } },
        ],
      },
      system,
    );
    await menus.setLocations({ header: menu.id }, system);
    const rendered = await menus.forLocation("header");
    expect(rendered?.items.map((item) => item.url)).toEqual([
      "/about",
      "/tags/news",
      "/products",
      "https://example.com",
    ]);
    expect(rendered?.tags.sort()).toEqual(
      [
        `menu:${menu.id}`,
        "menu-location:header",
        `entry:${about.id}`,
        `entry:${draft.id}`,
        `term:${news.id}`,
        "collection:products",
      ].sort(),
    );
    expect(await menus.forLocation("footer")).toBeNull();
  });

  it("keeps an archive item whose collection lost its archive or was removed, hidden", async () => {
    const menu = await menus.create(
      { name: "Main", items: [{ key: "d", target: { kind: "archive", collection: "products" } }] },
      system,
    );
    await registry.collections.update(
      "products",
      { ...products, archive: false },
      { confirm: true, actor: SYSTEM_ACTOR },
    );
    expect((await menus.get(menu.id, system)).items[0]?.hidden).toBe("noArchive");
    await registry.collections.remove("products", { confirm: true, actor: SYSTEM_ACTOR });
    expect((await menus.get(menu.id, system)).items[0]?.hidden).toBe("collectionMissing");
    // The menu still saves with the hidden item kept as it is.
    const current = await menus.get(menu.id, system);
    const saved = await menus.update(
      menu.id,
      {
        name: "Main",
        expectedVersion: current.version,
        items: current.items.map(({ id, parent, label, target }) => ({
          id,
          parent,
          label,
          target,
        })),
      },
      system,
    );
    expect(saved.menu.items).toHaveLength(1);
  });

  it("asks to confirm deleting an entry in a menu, and deletes its item", async () => {
    const about = await page("About");
    const plain = await page("Plain");
    const menu = await menus.create(
      {
        name: "Main",
        items: [
          { key: "a", target: { kind: "entry", entryId: about.id } },
          { key: "b", parent: "a", label: "Child", target: { kind: "url", url: "/child" } },
        ],
      },
      system,
    );
    for (const entry of [about, plain]) await entries.trash("pages", entry.id, system);
    // Without dependents, as before: no confirmation.
    await entries.deletePermanently("pages", plain.id, system);

    const error = await entries
      .deletePermanently("pages", about.id, system)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MigrationError);
    expect((error as MigrationError).result).toEqual({
      reading: [],
      menus: [{ menuId: menu.id, name: "Main", items: 1 }],
    });
    await entries.deletePermanently("pages", about.id, { ...system, confirm: true });
    expect((await menus.get(menu.id, system)).items).toMatchObject([
      { label: "Child", parent: null, hidden: null },
    ]);
  });

  it("counts a term's menu items in its dry run", async () => {
    const news = await terms.create("tags", { name: "News" }, system);
    const menu = await menus.create(
      { name: "Main", items: [{ key: "c", target: { kind: "term", termId: news.id } }] },
      system,
    );
    const result = await terms.delete("tags", news.id, system);
    expect(result).toMatchObject({
      status: "needsConfirmation",
      usage: { items: [], menus: [{ menuId: menu.id, name: "Main", items: 1 }] },
    });
    await terms.delete("tags", news.id, { ...system, confirm: true });
    expect((await menus.get(menu.id, system)).items).toEqual([]);
  });

  it("asks to confirm deleting a menu that fills locations, and keeps assignments by name", async () => {
    const main = await menus.create({ name: "Main" }, system);
    const spare = await menus.create({ name: "Spare" }, system);
    expect(await menus.delete(spare.id, system)).toEqual({ status: "deleted", locations: [] });

    await menus.setLocations({ header: main.id, sidebar: main.id }, system);
    committed = [];
    expect(await menus.delete(main.id, system)).toEqual({
      status: "needsConfirmation",
      locations: ["header", "sidebar"],
    });
    expect(committed).toEqual([]);
    expect(await menus.delete(main.id, { ...system, confirm: true })).toEqual({
      status: "deleted",
      locations: ["header", "sidebar"],
    });
    expect(committed).toEqual([
      [`menu:${main.id}`, "menu-location:header", "menu-location:sidebar"],
    ]);
    expect(await menus.locations(system)).toEqual([]);

    expect(await issuesOf(menus.setLocations({ "Not A Name": null }, system))).toEqual([
      { path: ["Not A Name"], code: undefined },
    ]);
    expect(await issuesOf(menus.setLocations({ header: main.id }, system))).toEqual([
      { path: ["header"], code: "not_found" },
    ]);
  });

  it("needs menus:manage for everything but rendering", async () => {
    const menu = await menus.create({ name: "Main" }, system);
    const author = { actor: userActor("u1", "author") };
    const editor = { actor: userActor("u2", "editor") };
    await expect(menus.list(author)).rejects.toThrow(/menus:manage/);
    await expect(menus.setLocations({ header: menu.id }, author)).rejects.toThrow(/menus:manage/);
    await expect(menus.list(editor)).resolves.toHaveLength(1);
    await menus.setLocations({ header: menu.id }, editor);
    await expect(menus.forLocation("header")).resolves.toMatchObject({ name: "Main" });
  });
});
