import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { CollectionInput, SingletonInput, TaxonomyInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { createEntriesService } from "./entries.ts";
import { ConflictError, MigrationError, NotFoundError, ValidationError } from "./errors.ts";
import { createSchemaRegistry, type SchemaRegistryOptions } from "./registry.ts";
import { createTermsService } from "./terms.ts";

const posts: CollectionInput = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "summary", label: "Summary", type: "text" },
  ],
};

const books: CollectionInput = {
  slug: "books",
  labels: { singular: "Book", plural: "Books" },
  fields: [{ name: "name", label: "Name", type: "text" }],
};

describe.each(testDialects())("collection registry on %s", (dialect) => {
  let test: TestDatabase;
  let snapshots: string;
  const boot = (options: Omit<SchemaRegistryOptions, "database"> = {}) =>
    createSchemaRegistry({ database: test.database, snapshotDirectory: snapshots, ...options });

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    snapshots = mkdtempSync(join(tmpdir(), "cms-registry-"));
  });
  afterEach(async () => {
    await test.dispose();
    rmSync(snapshots, { recursive: true, force: true });
  });

  it("applies code collections at boot and again without changes", async () => {
    const first = await boot({ collections: [posts] });
    expect(first.collections.list().map((c) => [c.collection.slug, c.source])).toEqual([
      ["posts", "code"],
    ]);
    const second = await boot({ collections: [posts] });
    expect(second.collections.require("posts").collection.fields).toHaveLength(2);
  });

  it("applies additive changes of code collections", async () => {
    await boot({ collections: [posts] });
    const changed = {
      ...posts,
      fields: [...posts.fields, { name: "views", label: "Views", type: "number" as const }],
    };
    const registry = await boot({ collections: [changed] });
    expect(registry.collections.require("posts").collection.fields.map((f) => f.name)).toContain(
      "views",
    );
  });

  it("refuses to boot with a destructive change unless confirmed", async () => {
    await boot({ collections: [posts] });
    const smaller = { ...posts, fields: posts.fields.slice(0, 1) };
    const error = await boot({ collections: [smaller] }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MigrationError);
    expect((error as MigrationError).code).toBe("migration_needs_confirmation");
    const registry = await boot({ collections: [smaller], confirmDestructive: true });
    expect(registry.collections.require("posts").collection.fields).toHaveLength(1);
  });

  it("refuses duplicate and invalid code collections", async () => {
    await expect(boot({ collections: [posts, posts] })).rejects.toBeInstanceOf(ConflictError);
    await expect(boot({ collections: [{ ...posts, slug: "Bad" }] })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("has at most one index, and knows its roles (ADR 0046)", async () => {
    const error = await boot({
      collections: [
        { ...posts, index: true },
        { ...books, index: true },
      ],
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).issues).toEqual([
      {
        path: ["collections", "books", "index"],
        message: `Only one collection can be the site's index: "posts" already is, so "books" cannot be`,
        code: "index_taken",
      },
    ]);
    const registry = await boot({ collections: [{ ...posts, index: true }] });
    expect(registry.indexCollection()).toBe("posts");
    expect(registry.canBeFrontPage("posts")).toBe(false);
    await expect(
      registry.collections.create({ ...books, index: true }, { actor: SYSTEM_ACTOR }),
    ).rejects.toThrow(/"posts" already is/);
    await registry.collections.create({ ...books, frontPage: true }, { actor: SYSTEM_ACTOR });
    expect(registry.canBeFrontPage("books")).toBe(true);
  });

  it("leaves a URL pattern that follows a setting to plugins (ADR 0047)", async () => {
    const bound = { ...books, routing: { pattern: "/b/:slug", setting: "permalink" } };
    const error = await boot({ collections: [bound] }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).issues).toMatchObject([
      { path: ["collections", "books", "routing", "setting"], code: "pattern_setting" },
    ]);
    const registry = await boot();
    await expect(registry.collections.create(bound, { actor: SYSTEM_ACTOR })).rejects.toThrow(
      /Only a plugin's collection has a URL pattern that follows a setting/,
    );
    expect(registry.patternSettingOf("plugin.@acme/shop.permalink")).toBeNull();
  });

  it("creates, changes and removes runtime collections", async () => {
    const registry = await boot();
    expect((await registry.collections.create(books, { actor: SYSTEM_ACTOR })).status).toBe(
      "applied",
    );
    expect(registry.collections.require("books").source).toBe("runtime");
    await expect(
      registry.collections.create(books, { actor: SYSTEM_ACTOR }),
    ).rejects.toBeInstanceOf(ConflictError);

    const renamed = {
      ...books,
      fields: [{ name: "title", label: "Title", type: "text" as const }],
    };
    const result = await registry.collections.update("books", renamed, {
      actor: SYSTEM_ACTOR,
      renames: [{ from: "name", to: "title" }],
      confirm: true,
    });
    expect(result.status).toBe("applied");
    expect(registry.collections.require("books").collection.fields[0]?.name).toBe("title");
    await expect(
      registry.collections.update("books", { ...renamed, slug: "other" }, { actor: SYSTEM_ACTOR }),
    ).rejects.toBeInstanceOf(ValidationError);

    const reloaded = await boot();
    expect(reloaded.collections.require("books").collection.fields[0]?.name).toBe("title");

    expect((await registry.collections.remove("books", { actor: SYSTEM_ACTOR })).status).toBe(
      "needsConfirmation",
    );
    const removed = await registry.collections.remove("books", {
      actor: SYSTEM_ACTOR,
      confirm: true,
    });
    expect(removed.status).toBe("applied");
    expect(registry.collections.get("books")).toBeUndefined();
    expect(() => registry.collections.require("books")).toThrow(NotFoundError);
  });

  it("keeps code and runtime collections apart", async () => {
    const runtime = await boot();
    await runtime.collections.create(books, { actor: SYSTEM_ACTOR });
    await expect(boot({ collections: [books] })).rejects.toThrow(
      /defined in code and was also created at runtime/,
    );

    const registry = await boot({ collections: [posts] });
    await expect(
      registry.collections.update("posts", posts, { actor: SYSTEM_ACTOR }),
    ).rejects.toThrow(/defined in code/);
    await expect(
      registry.collections.remove("posts", { actor: SYSTEM_ACTOR }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("reports code collections that are no longer defined", async () => {
    await boot({ collections: [posts] });
    const registry = await boot();
    expect(registry.collections.get("posts")).toBeUndefined();
    expect(registry.detached()).toEqual([{ kind: "collection", slug: "posts" }]);
    await expect(
      registry.collections.create(posts, { actor: SYSTEM_ACTOR }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  describe("references between definitions", () => {
    const categories: TaxonomyInput = {
      slug: "categories",
      labels: { singular: "Category", plural: "Categories" },
      hierarchical: true,
    };
    const relating = (slug: string, to: string): CollectionInput => ({
      slug,
      labels: { singular: slug, plural: slug },
      fields: [{ name: "related", label: "Related", type: "relation", to, multiple: true }],
    });

    it("accepts self-references and mutual references in code", async () => {
      const registry = await boot({
        collections: [
          relating("posts", "posts"),
          relating("authors", "books"),
          relating("books", "authors"),
        ],
      });
      expect(registry.collections.list()).toHaveLength(3);
    });

    it("accepts mutual references created at runtime", async () => {
      const registry = await boot();
      await registry.collections.create(relating("posts", "posts"), { actor: SYSTEM_ACTOR });
      await registry.collections.create({ ...books, fields: [] }, { actor: SYSTEM_ACTOR });
      await registry.collections.create(relating("authors", "books"), { actor: SYSTEM_ACTOR });
      const result = await registry.collections.update("books", relating("books", "authors"), {
        actor: SYSTEM_ACTOR,
      });
      expect(result.status).toBe("applied");
      const reloaded = await boot();
      expect(reloaded.collections.require("books").collection.fields[0]).toMatchObject({
        to: "authors",
      });
    });

    it("refuses broken references at boot", async () => {
      const error = await boot({
        collections: [{ ...posts, supports: { taxonomies: ["categories"] } }],
      }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).issues[0]?.path).toEqual([
        "collection",
        "posts",
        "supports",
        "taxonomies",
        0,
      ]);
    });

    it("refuses runtime changes that leave a broken reference", async () => {
      const registry = await boot();
      await expect(
        registry.collections.create(relating("authors", "books"), { actor: SYSTEM_ACTOR }),
      ).rejects.toThrow(/Unknown collection: "books"/);
      await registry.taxonomies.create(categories, { actor: SYSTEM_ACTOR });
      await registry.collections.create(
        { ...posts, supports: { taxonomies: ["categories"] } },
        { actor: SYSTEM_ACTOR },
      );
      await expect(
        registry.taxonomies.remove("categories", { actor: SYSTEM_ACTOR, confirm: true }),
      ).rejects.toThrow(/taxonomy "categories" is used by collection "posts"/);
      await registry.collections.create(relating("authors", "posts"), { actor: SYSTEM_ACTOR });
      await expect(
        registry.collections.remove("posts", { actor: SYSTEM_ACTOR, confirm: true }),
      ).rejects.toThrow(/collection "posts" is used by collection "authors"/);
      const footer: SingletonInput = {
        slug: "footer",
        label: "Footer",
        fields: [{ name: "category", label: "Category", type: "term", taxonomy: "tags" }],
      };
      await expect(registry.singletons.create(footer, { actor: SYSTEM_ACTOR })).rejects.toThrow(
        /Unknown taxonomy: "tags"/,
      );
    });
  });

  describe("dry run and plan hash", () => {
    const actor = SYSTEM_ACTOR;

    it("plans without changing anything, and applies the same plan", async () => {
      const registry = await boot();
      const planned = await registry.collections.create(books, { actor, dryRun: true });
      expect(planned).toMatchObject({ status: "planned", planHash: expect.any(String) });
      expect(registry.collections.get("books")).toBeUndefined();
      expect((await boot()).collections.list()).toEqual([]);

      const applied = await registry.collections.create(books, {
        actor,
        expectedPlanHash: planned.planHash,
      });
      expect(applied.status).toBe("applied");
      expect(applied.planHash).toBe(planned.planHash);
      if (planned.status !== "planned" || applied.status !== "applied") throw new Error("status");
      expect(applied.preview.steps).toEqual(planned.preview.steps);
    });

    it("refuses a stale plan and answers the new one", async () => {
      const registry = await boot();
      await registry.collections.create(books, { actor });
      const entries = createEntriesService({ database: test.database, registry });
      await entries.create("books", { values: { name: "Dune" } }, { actor });
      const smaller = { ...books, fields: [] };
      const planned = await registry.collections.update("books", smaller, { actor, dryRun: true });
      expect(planned.status).toBe("planned");

      // The counts move after the dry run: another value would be lost.
      await entries.create("books", { values: { name: "Emma" } }, { actor });
      const stale = await registry.collections.update("books", smaller, {
        actor,
        confirm: true,
        expectedPlanHash: planned.planHash,
      });
      expect(stale.status).toBe("planChanged");
      expect(stale.planHash).not.toBe(planned.planHash);
      expect(registry.collections.require("books").collection.fields).toHaveLength(1);

      const applied = await registry.collections.update("books", smaller, {
        actor,
        confirm: true,
        expectedPlanHash: stale.planHash,
      });
      expect(applied.status).toBe("applied");
    });

    it("lets only one of two applies of the same plan win", async () => {
      const registry = await boot();
      await registry.collections.create(books, { actor });
      const wider = {
        ...books,
        fields: [...books.fields, { name: "year", label: "Year", type: "number" as const }],
      };
      const planned = await registry.collections.update("books", wider, { actor, dryRun: true });
      const both = await Promise.all(
        [1, 2].map(() =>
          registry.collections.update("books", wider, {
            actor,
            expectedPlanHash: planned.planHash,
          }),
        ),
      );
      expect(both.map((result) => result.status).sort()).toEqual(["applied", "planChanged"]);
    });

    it("refuses to remove a definition others refer to, naming them", async () => {
      const registry = await boot();
      const tags: TaxonomyInput = { slug: "tags", labels: { singular: "Tag", plural: "Tags" } };
      await registry.taxonomies.create(tags, { actor });
      await registry.collections.create(books, { actor });
      await registry.collections.create(
        {
          slug: "reviews",
          labels: { singular: "Review", plural: "Reviews" },
          fields: [
            { name: "book", label: "Book", type: "relation", to: "books" },
            {
              name: "seo",
              label: "SEO",
              type: "group",
              fields: [{ name: "topic", label: "Topic", type: "term", taxonomy: "tags" }],
            },
          ],
          supports: { taxonomies: ["tags"] },
        },
        { actor },
      );
      const refused = await registry.collections
        .remove("books", { actor, dryRun: true })
        .catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(ConflictError);
      expect((refused as ConflictError).details).toEqual({
        reason: "in_use",
        dependents: [{ kind: "collection", slug: "reviews", field: "book" }],
      });
      const tag = await registry.taxonomies.remove("tags", { actor }).catch((e: unknown) => e);
      expect((tag as ConflictError).details).toEqual({
        reason: "in_use",
        dependents: [
          { kind: "collection", slug: "reviews", field: null },
          { kind: "collection", slug: "reviews", field: "seo.topic" },
        ],
      });
    });

    it("plans singletons and taxonomies too", async () => {
      const registry = await boot();
      const footer: SingletonInput = {
        slug: "footer",
        label: "Footer",
        fields: [{ name: "text", label: "Text", type: "text" }],
      };
      const single = await registry.singletons.create(footer, { actor, dryRun: true });
      expect(single.status).toBe("planned");
      expect(registry.singletons.get("footer")).toBeUndefined();
      const tags: TaxonomyInput = { slug: "tags", labels: { singular: "Tag", plural: "Tags" } };
      const taxonomy = await registry.taxonomies.create(tags, { actor, dryRun: true });
      expect(taxonomy.status).toBe("planned");
      expect(registry.taxonomies.get("tags")).toBeUndefined();
      const stale = await registry.taxonomies.create(tags, { actor, expectedPlanHash: "nope" });
      expect(stale.status).toBe("planChanged");
      expect(
        (await registry.taxonomies.create(tags, { actor, expectedPlanHash: taxonomy.planHash }))
          .status,
      ).toBe("applied");
    });

    it("reports fields made required and taxonomies no longer supported", async () => {
      const tags: TaxonomyInput = { slug: "tags", labels: { singular: "Tag", plural: "Tags" } };
      const tagged = { ...books, supports: { taxonomies: ["tags"] } };
      const registry = await boot({ taxonomies: [tags] });
      await registry.collections.create(tagged, { actor });
      const terms = createTermsService({ database: test.database, registry });
      const tag = await terms.create("tags", { name: "Classic" }, { actor });
      const entries = createEntriesService({ database: test.database, registry });
      for (const values of [{ name: "Dune" }, {}, {}]) {
        await entries.create(
          "books",
          { values, status: "published", terms: { tags: [tag.id] } },
          { actor },
        );
      }
      await entries.create("books", { values: {} }, { actor });

      const next = {
        ...books,
        fields: [{ name: "title", label: "Name", type: "text" as const, required: true }],
        supports: { taxonomies: [] },
      };
      const planned = await registry.collections.update("books", next, {
        actor,
        dryRun: true,
        renames: [{ from: "name", to: "title" }],
      });
      expect(planned.status).toBe("planned");
      expect(planned.notices).toEqual({
        requiredWithoutValue: [{ field: "title", entries: 2 }],
        hiddenAssignments: [{ taxonomy: "tags", assignments: 3 }],
      });
    });
  });

  describe("taxonomies", () => {
    const categories: TaxonomyInput = {
      slug: "categories",
      labels: { singular: "Category", plural: "Categories" },
      hierarchical: true,
    };

    it("flattens a taxonomy only after confirmation, at boot and at runtime", async () => {
      const registry = await boot({ taxonomies: [categories] });
      const terms = createTermsService({ database: test.database, registry });
      const root = await terms.create("categories", { name: "Root" }, { actor: SYSTEM_ACTOR });
      await terms.create("categories", { name: "Child", parent: root.id }, { actor: SYSTEM_ACTOR });
      await terms.create("categories", { name: "Other" }, { actor: SYSTEM_ACTOR });

      const flat = { ...categories, hierarchical: false };
      const error = await boot({ taxonomies: [flat] }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(MigrationError);
      expect((error as MigrationError).result).toMatchObject({
        preview: { termsLosingParent: 1, termsDeleted: 0 },
      });
      const confirmed = await boot({ taxonomies: [flat], confirmDestructive: true });
      expect(confirmed.taxonomies.require("categories").taxonomy.hierarchical).toBe(false);
      const after = createTermsService({ database: test.database, registry: confirmed });
      const listed = await after.list("categories", {}, { actor: SYSTEM_ACTOR });
      expect(listed.items.every((t) => t.parent === null)).toBe(true);
    });

    it("creates, changes and removes runtime taxonomies with a dry run", async () => {
      const registry = await boot();
      expect((await registry.taxonomies.create(categories, { actor: SYSTEM_ACTOR })).status).toBe(
        "applied",
      );
      expect(
        (await registry.taxonomies.update("categories", categories, { actor: SYSTEM_ACTOR }))
          .status,
      ).toBe("unchanged");
      const terms = createTermsService({ database: test.database, registry });
      const root = await terms.create("categories", { name: "Root" }, { actor: SYSTEM_ACTOR });
      await terms.create("categories", { name: "Child", parent: root.id }, { actor: SYSTEM_ACTOR });

      const flat = { ...categories, hierarchical: false };
      expect(await registry.taxonomies.update("categories", flat, { actor: SYSTEM_ACTOR })).toEqual(
        {
          status: "needsConfirmation",
          preview: { termsLosingParent: 1, termsDeleted: 0, destructive: true },
          planHash: expect.any(String),
        },
      );
      expect(
        (
          await registry.taxonomies.update("categories", flat, {
            actor: SYSTEM_ACTOR,
            confirm: true,
          })
        ).status,
      ).toBe("applied");

      expect(await registry.taxonomies.remove("categories", { actor: SYSTEM_ACTOR })).toEqual({
        status: "needsConfirmation",
        preview: { termsLosingParent: 0, termsDeleted: 2, destructive: true },
        planHash: expect.any(String),
      });
      expect(
        (await registry.taxonomies.remove("categories", { actor: SYSTEM_ACTOR, confirm: true }))
          .status,
      ).toBe("applied");
      expect(registry.taxonomies.get("categories")).toBeUndefined();
      expect((await boot()).taxonomies.list()).toEqual([]);
    });

    it("keeps code and runtime taxonomies apart", async () => {
      const runtime = await boot();
      await runtime.taxonomies.create(categories, { actor: SYSTEM_ACTOR });
      await expect(boot({ taxonomies: [categories] })).rejects.toBeInstanceOf(ConflictError);
    });
  });

  describe("singletons", () => {
    const footer: SingletonInput = {
      slug: "footer",
      label: "Footer",
      fields: [{ name: "text", label: "Text", type: "text" }],
    };

    it("applies code singletons and changes runtime ones", async () => {
      const coded = await boot({ singletons: [footer] });
      expect(coded.singletons.require("footer").source).toBe("code");
      await expect(
        coded.singletons.update("footer", footer, { actor: SYSTEM_ACTOR }),
      ).rejects.toThrow(/defined in code/);

      const header = { ...footer, slug: "header" };
      expect((await coded.singletons.create(header, { actor: SYSTEM_ACTOR })).status).toBe(
        "applied",
      );
      const changed = {
        ...header,
        fields: [...header.fields, { name: "logo", label: "Logo", type: "media" as const }],
      };
      expect(
        (await coded.singletons.update("header", changed, { actor: SYSTEM_ACTOR })).status,
      ).toBe("applied");
      expect(
        (await coded.singletons.remove("header", { actor: SYSTEM_ACTOR, confirm: true })).status,
      ).toBe("applied");
      expect(coded.singletons.get("header")).toBeUndefined();
    });
  });
});
