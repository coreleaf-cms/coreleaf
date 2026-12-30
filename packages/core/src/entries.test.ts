import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insertUser, sessionOf, slugHistory, uuidv7 } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { CollectionInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR, userActor } from "./access.ts";
import { createEntriesService, type EntriesService, type Entry } from "./entries.ts";
import { ConflictError, NotFoundError, NotImplementedError, ValidationError } from "./errors.ts";
import { createHooks } from "./hooks.ts";
import { writeLocaleSettings } from "./locales.ts";
import { createSchemaRegistry } from "./registry.ts";

const posts: CollectionInput = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "summary", label: "Summary", type: "text" },
    { name: "views", label: "Views", type: "number", integer: true, default: 0 },
    { name: "related", label: "Related", type: "relation", to: "posts", multiple: true },
    {
      name: "seo",
      label: "SEO",
      type: "group",
      fields: [{ name: "metaTitle", label: "Meta title", type: "text" }],
    },
  ],
};

const pages: CollectionInput = {
  slug: "pages",
  labels: { singular: "Page", plural: "Pages" },
  fields: [{ name: "title", label: "Title", type: "text" }],
  slugSource: "title",
  supports: { hierarchical: true },
};

const notes: CollectionInput = {
  slug: "notes",
  labels: { singular: "Note", plural: "Notes" },
  fields: [{ name: "count", label: "Count", type: "number" }],
  supports: { revisions: false },
};

const links: CollectionInput = {
  slug: "links",
  labels: { singular: "Link", plural: "Links" },
  fields: [{ name: "title", label: "Title", type: "text" }],
  slugSource: "title",
  supports: { sortable: true },
};

const NOW = "2026-12-04T12:00:00.000Z";

describe.each(testDialects())("entries service on %s", (dialect) => {
  let test: TestDatabase;
  let snapshots: string;
  let entries: EntriesService;
  let clock: Date;
  /** The named templates the "active theme" offers, by collection. */
  let offered: Record<string, string[]>;
  let updates: string[];

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    snapshots = mkdtempSync(join(tmpdir(), "cms-entries-"));
    const registry = await createSchemaRegistry({
      database: test.database,
      collections: [posts, pages, notes, links],
      snapshotDirectory: snapshots,
    });
    clock = new Date(NOW);
    offered = { pages: ["wide", "contact"] };
    updates = [];
    const hooks = createHooks();
    hooks.hook(
      "entry:afterUpdate",
      ({ previous, entry }) => {
        updates.push(`${previous.template}->${entry.template}`);
      },
      { owner: "test" },
    );
    entries = createEntriesService({
      database: test.database,
      registry,
      hooks,
      templates: (collection) => offered[collection] ?? [],
      now: () => clock,
    });
  });
  afterEach(async () => {
    await test.dispose();
    rmSync(snapshots, { recursive: true, force: true });
  });

  const later = (minutes: number) => {
    clock = new Date(clock.getTime() + minutes * 60_000);
  };

  describe("across collections (the dashboard)", () => {
    /** A user of the database, as an actor of their role. */
    async function user(role: "editor" | "author" | "contributor") {
      const id = uuidv7();
      await insertUser(sessionOf(test.database), {
        id,
        name: role,
        email: `${role}-${id}@example.com`,
        emailVerified: false,
        image: null,
        mustChangePassword: false,
        role,
        createdAt: NOW,
        updatedAt: NOW,
      });
      return userActor(id, role);
    }

    it("count and list only what each role may see, never the trash", async () => {
      const [editor, contributor] = [await user("editor"), await user("contributor")];
      const write = async (
        collection: string,
        values: Record<string, unknown>,
        actor = editor,
        status: "draft" | "published" = "draft",
      ) => {
        later(1);
        return entries.create(collection, { status, values }, { actor });
      };
      const published = await write("posts", { title: "Out" }, editor, "published");
      const othersDraft = await write("posts", { title: "Editor's draft" });
      const ownDraft = await write("pages", { title: "Mine" }, contributor);
      const note = await write("notes", { count: 1 }, editor, "published");
      const trashed = await write("posts", { title: "Gone" }, editor, "published");
      await entries.trash("posts", trashed.id, { actor: editor });

      const counts = async (actor: Parameters<EntriesService["counts"]>[0]["actor"]) =>
        (await entries.counts({ actor }))
          .map((row) => `${row.collection}:${row.status}:${row.count}`)
          .sort();
      expect(await counts(editor)).toEqual([
        "notes:published:1",
        "pages:draft:1",
        "posts:draft:1",
        "posts:published:1",
      ]);
      // A contributor reads no one else's drafts: their own, and what is published.
      expect(await counts(contributor)).toEqual([
        "notes:published:1",
        "pages:draft:1",
        "posts:published:1",
      ]);

      const recent = async (
        actor: Parameters<EntriesService["recent"]>[1]["actor"],
        limit?: number,
      ) =>
        (await entries.recent({ limit }, { actor })).map(
          ({ collection, entry }) => `${collection}:${entry.id}`,
        );
      expect(await recent(editor)).toEqual([
        `notes:${note.id}`,
        `pages:${ownDraft.id}`,
        `posts:${othersDraft.id}`,
        `posts:${published.id}`,
      ]);
      expect(await recent(contributor)).toEqual([
        `notes:${note.id}`,
        `pages:${ownDraft.id}`,
        `posts:${published.id}`,
      ]);
      expect(await recent(editor, 2)).toEqual([`notes:${note.id}`, `pages:${ownDraft.id}`]);
      // Each one is the entry as its reader gets it.
      const [first] = await entries.recent({ limit: 1 }, { actor: contributor });
      expect(first?.entry).toEqual(await entries.get("notes", note.id, { actor: contributor }));
    });
  });

  describe("create", () => {
    it("creates a draft with defaults", async () => {
      const entry = await entries.create(
        "posts",
        { values: { title: "Canción de cuna" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(entry).toMatchObject({
        collection: "posts",
        slug: "cancion-de-cuna",
        slugManual: false,
        status: "draft",
        locale: "en",
        publishedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
        incomplete: false,
      });
      expect(entry.values).toMatchObject({ title: "Canción de cuna", views: 0, related: [] });
      await expect(entries.get("posts", entry.id, { actor: SYSTEM_ACTOR })).resolves.toEqual(entry);
    });

    it("validates drafts loosely and published entries strictly", async () => {
      const draft = await entries.create("posts", { values: {} }, { actor: SYSTEM_ACTOR });
      expect(draft.incomplete).toBe(true);
      expect(draft.slug).toBe(draft.id);
      const error = await entries
        .create("posts", { status: "published", values: {} }, { actor: SYSTEM_ACTOR })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).issues[0]?.path).toEqual(["values", "title"]);
      await expect(
        entries.create("posts", { values: { title: "A", unknown: 1 } }, { actor: SYSTEM_ACTOR }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        entries.create("posts", { values: { title: 5 } }, { actor: SYSTEM_ACTOR }),
      ).rejects.toBeInstanceOf(ValidationError);
    });

    it("refuses unknown collections and malformed input", async () => {
      await expect(entries.create("nope", {}, { actor: SYSTEM_ACTOR })).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(
        entries.create("posts", { extra: true } as never, { actor: SYSTEM_ACTOR }),
      ).rejects.toBeInstanceOf(ValidationError);
    });

    it("checks references", async () => {
      const target = await entries.create(
        "posts",
        { values: { title: "Target" } },
        { actor: SYSTEM_ACTOR },
      );
      const missing = uuidv7();
      const error = await entries
        .create(
          "posts",
          { values: { title: "A", related: [target.id, missing] } },
          { actor: SYSTEM_ACTOR },
        )
        .catch((e: unknown) => e);
      expect((error as ValidationError).issues).toEqual([
        { path: ["values", "related", 1], message: `Not found: "${missing}"`, code: "not_found" },
      ]);
      const ok = await entries.create(
        "posts",
        { values: { title: "B", related: [target.id] } },
        { actor: SYSTEM_ACTOR },
      );
      expect(ok.values).toMatchObject({ related: [target.id] });
    });
  });

  describe("slugs", () => {
    it("adds a suffix to generated slugs that are taken or reserved", async () => {
      const slugs = [];
      for (const title of ["Hello", "Hello", "Hello", "Admin"]) {
        slugs.push(
          (await entries.create("posts", { values: { title } }, { actor: SYSTEM_ACTOR })).slug,
        );
      }
      expect(slugs).toEqual(["hello", "hello-2", "hello-3", "admin-2"]);
    });

    it("uses the id when the source gives nothing", async () => {
      const entry = await entries.create(
        "posts",
        { values: { title: "🎉" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(entry.slug).toBe(entry.id);
      const note = await entries.create("notes", { values: { count: 1 } }, { actor: SYSTEM_ACTOR });
      expect(note.slug).toBe(note.id);
    });

    it("normalizes typed slugs and refuses bad ones", async () => {
      const entry = await entries.create(
        "posts",
        { slug: "Mi Título", values: { title: "X" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(entry).toMatchObject({ slug: "mi-titulo", slugManual: true });
      await expect(
        entries.create(
          "posts",
          { slug: "mi-titulo", values: { title: "Y" } },
          { actor: SYSTEM_ACTOR },
        ),
      ).rejects.toBeInstanceOf(ConflictError);
      await expect(
        entries.create("posts", { slug: "API", values: { title: "Y" } }, { actor: SYSTEM_ACTOR }),
      ).rejects.toThrow(/Reserved slug/);
      await expect(
        entries.create("posts", { slug: "¿?", values: { title: "Y" } }, { actor: SYSTEM_ACTOR }),
      ).rejects.toBeInstanceOf(ValidationError);
    });

    it("follows the source field while the entry is an unedited draft", async () => {
      const entry = await entries.create(
        "posts",
        { values: { title: "First" } },
        { actor: SYSTEM_ACTOR },
      );
      const renamed = await entries.update(
        "posts",
        entry.id,
        { values: { title: "Second" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(renamed.slug).toBe("second");
      const other = await entries.update(
        "posts",
        entry.id,
        { values: { summary: "S" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(other.slug).toBe("second");

      const manual = await entries.update(
        "posts",
        entry.id,
        { slug: "custom" },
        { actor: SYSTEM_ACTOR },
      );
      expect(manual).toMatchObject({ slug: "custom", slugManual: true });
      const kept = await entries.update(
        "posts",
        entry.id,
        { values: { title: "Third" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(kept.slug).toBe("custom");
    });

    it("is fixed after the first publication and keeps a history", async () => {
      const entry = await entries.create(
        "posts",
        { values: { title: "Launch" } },
        { actor: SYSTEM_ACTOR },
      );
      await entries.update("posts", entry.id, { status: "published" }, { actor: SYSTEM_ACTOR });
      const retitled = await entries.update(
        "posts",
        entry.id,
        { values: { title: "New" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(retitled.slug).toBe("launch");
      await entries.update("posts", entry.id, { status: "draft" }, { actor: SYSTEM_ACTOR });
      await entries.update(
        "posts",
        entry.id,
        { values: { title: "Newer" } },
        { actor: SYSTEM_ACTOR },
      );
      expect((await entries.get("posts", entry.id, { actor: SYSTEM_ACTOR })).slug).toBe("launch");

      later(1);
      const moved = await entries.update(
        "posts",
        entry.id,
        { slug: "relaunch" },
        { actor: SYSTEM_ACTOR },
      );
      expect(moved.slug).toBe("relaunch");
      await expect(
        slugHistory(sessionOf(test.database), { type: "entry", id: entry.id }),
      ).resolves.toEqual([
        // A draft has no public path.
        { slug: "launch", locale: "en", path: null, changedAt: "2026-12-04T12:01:00.000Z" },
      ]);
    });

    it("are unique per locale", async () => {
      await writeLocaleSettings(sessionOf(test.database), {
        defaultLocale: "en",
        enabledLocales: ["en", "es"],
      });
      const en = await entries.create(
        "posts",
        { values: { title: "Hola" } },
        { actor: SYSTEM_ACTOR },
      );
      const es = await entries.create(
        "posts",
        { locale: "es", values: { title: "Hola" } },
        { actor: SYSTEM_ACTOR },
      );
      expect([en.slug, es.slug]).toEqual(["hola", "hola"]);
    });
  });

  describe("locales", () => {
    it("uses the site settings", async () => {
      await writeLocaleSettings(sessionOf(test.database), {
        defaultLocale: "es-mx",
        enabledLocales: ["es-MX", "en-us"],
      });
      const byDefault = await entries.create(
        "posts",
        { values: { title: "A" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(byDefault.locale).toBe("es-MX");
      const english = await entries.create(
        "posts",
        { locale: "EN-us", values: { title: "A" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(english.locale).toBe("en-US");
      await expect(
        entries.create("posts", { locale: "fr", values: { title: "A" } }, { actor: SYSTEM_ACTOR }),
      ).rejects.toThrow(/Locale not enabled: "fr"/);
      await expect(
        entries.create(
          "posts",
          { locale: "not a locale", values: { title: "A" } },
          { actor: SYSTEM_ACTOR },
        ),
      ).rejects.toThrow(/Invalid locale/);
      const list = await entries.list("posts", { locale: "en-us" }, { actor: SYSTEM_ACTOR });
      expect(list.items.map((e) => e.id)).toEqual([english.id]);
    });

    it("refuses a default locale that is not enabled", async () => {
      await expect(
        writeLocaleSettings(sessionOf(test.database), {
          defaultLocale: "es",
          enabledLocales: ["en"],
        }),
      ).rejects.toBeInstanceOf(ValidationError);
    });
  });

  describe("statuses", () => {
    it("refuses scheduled until phase 6", async () => {
      await expect(
        entries.create(
          "posts",
          { status: "scheduled", values: { title: "A" } },
          { actor: SYSTEM_ACTOR },
        ),
      ).rejects.toBeInstanceOf(NotImplementedError);
      const entry = await entries.create(
        "posts",
        { values: { title: "A" } },
        { actor: SYSTEM_ACTOR },
      );
      await expect(
        entries.update("posts", entry.id, { status: "scheduled" }, { actor: SYSTEM_ACTOR }),
      ).rejects.toBeInstanceOf(NotImplementedError);
    });

    it("sets publishedAt on the first publication and keeps it", async () => {
      const entry = await entries.create(
        "posts",
        { values: { title: "A" } },
        { actor: SYSTEM_ACTOR },
      );
      later(5);
      const published = await entries.update(
        "posts",
        entry.id,
        { status: "published" },
        { actor: SYSTEM_ACTOR },
      );
      expect(published.publishedAt).toBe("2026-12-04T12:05:00.000Z");
      later(5);
      const archived = await entries.update(
        "posts",
        entry.id,
        { status: "archived" },
        { actor: SYSTEM_ACTOR },
      );
      expect(archived.publishedAt).toBe("2026-12-04T12:05:00.000Z");
      expect(archived.updatedAt).toBe("2026-12-04T12:10:00.000Z");
      later(5);
      const again = await entries.update(
        "posts",
        entry.id,
        { status: "published" },
        { actor: SYSTEM_ACTOR },
      );
      expect(again.publishedAt).toBe("2026-12-04T12:05:00.000Z");
    });

    it("accepts past dates and refuses future ones when published", async () => {
      const imported = await entries.create(
        "posts",
        {
          status: "published",
          publishedAt: "2009-03-01T08:00:00+01:00",
          values: { title: "Old" },
        },
        { actor: SYSTEM_ACTOR },
      );
      expect(imported.publishedAt).toBe("2009-03-01T07:00:00.000Z");
      await expect(
        entries.create(
          "posts",
          {
            status: "published",
            publishedAt: "2027-01-01T00:00:00Z",
            values: { title: "Future" },
          },
          { actor: SYSTEM_ACTOR },
        ),
      ).rejects.toThrow(/future date/);
      const draft = await entries.create(
        "posts",
        {
          publishedAt: "2027-01-01T00:00:00Z",
          values: { title: "Planned" },
        },
        { actor: SYSTEM_ACTOR },
      );
      expect(draft.publishedAt).toBe("2027-01-01T00:00:00.000Z");
    });

    it("validates with the rules of the target status", async () => {
      const entry = await entries.create(
        "posts",
        { values: { summary: "No title" } },
        { actor: SYSTEM_ACTOR },
      );
      await expect(
        entries.update("posts", entry.id, { status: "published" }, { actor: SYSTEM_ACTOR }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        entries.update("posts", entry.id, { status: "review" }, { actor: SYSTEM_ACTOR }),
      ).resolves.toMatchObject({
        status: "review",
        incomplete: true,
      });
    });
  });

  describe("update", () => {
    it("merges values and clears fields with null", async () => {
      const entry = await entries.create(
        "posts",
        {
          values: { title: "A", summary: "S", seo: { metaTitle: "M" } },
        },
        { actor: SYSTEM_ACTOR },
      );
      const changed = await entries.update(
        "posts",
        entry.id,
        { values: { views: 3 } },
        { actor: SYSTEM_ACTOR },
      );
      expect(changed.values).toMatchObject({
        title: "A",
        summary: "S",
        views: 3,
        seo: { metaTitle: "M" },
      });
      const cleared = await entries.update(
        "posts",
        entry.id,
        {
          values: { summary: null, seo: null },
        },
        { actor: SYSTEM_ACTOR },
      );
      expect(cleared.values).toMatchObject({ title: "A", summary: null, seo: { metaTitle: null } });
      await expect(
        entries.update("posts", entry.id, { values: { nope: null } }, { actor: SYSTEM_ACTOR }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        entries.update("posts", uuidv7(), {}, { actor: SYSTEM_ACTOR }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("hierarchy", () => {
    it("moves an entry next to a sibling named by id, and renumbers the siblings", async () => {
      const actor = { actor: SYSTEM_ACTOR };
      // The test clock is fixed: without positions, ties fall to the random ids.
      const page = (title: string, position: number) =>
        entries.create("pages", { values: { title }, position }, actor);
      const [a, b, c] = [await page("A", 0), await page("B", 1), await page("C", 2)];
      const order = async (parent: string | null) =>
        (
          await entries.list("pages", { parent, orderBy: "position", direction: "asc" }, actor)
        ).items.map((entry) => entry.slug);

      const moved = await entries.move(
        "pages",
        c.id,
        { parentId: null, before: a.id, expectedVersion: c.version },
        actor,
      );
      expect(moved.version).toBe(c.version + 1);
      expect(await order(null)).toEqual(["c", "a", "b"]);
      // Siblings are renumbered without a new version: nobody else's edit conflicts.
      expect((await entries.get("pages", a.id, actor)).version).toBe(a.version);

      await entries.move("pages", b.id, { parentId: a.id, expectedVersion: b.version }, actor);
      expect(await order(null)).toEqual(["c", "a"]);
      expect(await order(a.id)).toEqual(["b"]);

      await expect(
        entries.move("pages", c.id, { parentId: null, expectedVersion: c.version }, actor),
      ).rejects.toMatchObject({
        code: "conflict",
        details: { reason: "stale_version", currentVersion: c.version + 1 },
      });
      await expect(
        entries.move(
          "pages",
          a.id,
          { parentId: null, after: b.id, expectedVersion: a.version },
          actor,
        ),
      ).rejects.toThrow(/Not an entry under the new parent/);
      const post = await entries.create("posts", { values: { title: "P" } }, actor);
      await expect(
        entries.move("posts", post.id, { parentId: null, expectedVersion: 1 }, actor),
      ).rejects.toThrow(/no manual order/);
    });
  });

  describe("manual order", () => {
    const actor = { actor: SYSTEM_ACTOR };
    const order = async () =>
      (await entries.list("links", { orderBy: "position", direction: "asc" }, actor)).items.map(
        (entry) => entry.slug,
      );

    it("orders entries never moved by creation, and keeps that order once one moves", async () => {
      const made = [];
      for (const title of ["A", "B", "C", "D"]) {
        clock = new Date(clock.getTime() + 1000);
        made.push(await entries.create("links", { values: { title } }, actor));
      }
      expect(made.map((entry) => entry.position)).toEqual([null, null, null, null]);
      expect(await order()).toEqual(["a", "b", "c", "d"]);

      const [a, , c] = made as [Entry, Entry, Entry, Entry];
      await entries.move(
        "links",
        c.id,
        { parentId: null, before: a.id, expectedVersion: c.version },
        actor,
      );
      expect(await order()).toEqual(["c", "a", "b", "d"]);

      // A new entry keeps no position: it comes after every numbered one.
      clock = new Date(clock.getTime() + 1000);
      const e = await entries.create("links", { values: { title: "E" } }, actor);
      expect(e.position).toBeNull();
      expect(await order()).toEqual(["c", "a", "b", "d", "e"]);
    });

    it("moves only at the top level, and keeps the version check", async () => {
      const a = await entries.create("links", { values: { title: "A" } }, actor);
      const b = await entries.create("links", { values: { title: "B" } }, actor);
      await expect(
        entries.move("links", b.id, { parentId: a.id, expectedVersion: b.version }, actor),
      ).rejects.toThrow(/not hierarchical/);
      await entries.move(
        "links",
        b.id,
        { parentId: null, before: a.id, expectedVersion: b.version },
        actor,
      );
      await expect(
        entries.move(
          "links",
          b.id,
          { parentId: null, after: a.id, expectedVersion: b.version },
          actor,
        ),
      ).rejects.toMatchObject({ code: "conflict" });
      expect(await order()).toEqual(["b", "a"]);
      // A position can be given when creating, as in a hierarchical collection.
      const first = await entries.create("links", { values: { title: "Z" }, position: -1 }, actor);
      expect(first.position).toBe(-1);
      await expect(
        entries.create("posts", { values: { title: "P" }, position: 0 }, actor),
      ).rejects.toThrow(/no manual order/);
    });

    it("keeps parents in the same collection and refuses cycles", async () => {
      const root = await entries.create(
        "pages",
        { values: { title: "Root" } },
        { actor: SYSTEM_ACTOR },
      );
      const child = await entries.create(
        "pages",
        {
          parent: root.id,
          position: 1,
          values: { title: "Child" },
        },
        { actor: SYSTEM_ACTOR },
      );
      expect(child).toMatchObject({ parent: root.id, position: 1 });
      const grandchild = await entries.create(
        "pages",
        {
          parent: child.id,
          values: { title: "Grandchild" },
        },
        { actor: SYSTEM_ACTOR },
      );
      const move = (parentId: string | null) =>
        entries.move(
          "pages",
          root.id,
          { parentId, expectedVersion: root.version },
          { actor: SYSTEM_ACTOR },
        );
      await expect(move(grandchild.id)).rejects.toThrow(/under itself or its descendants/);
      await expect(move(root.id)).rejects.toThrow(/under itself or its descendants/);
      await expect(
        entries.update("pages", root.id, { parent: grandchild.id } as never, {
          actor: SYSTEM_ACTOR,
        }),
      ).rejects.toThrow(/only by moving the entry/);

      const post = await entries.create(
        "posts",
        { values: { title: "P" } },
        { actor: SYSTEM_ACTOR },
      );
      await expect(
        entries.create(
          "pages",
          { parent: post.id, values: { title: "X" } },
          { actor: SYSTEM_ACTOR },
        ),
      ).rejects.toThrow(/parent/);
      await expect(
        entries.create(
          "posts",
          { parent: post.id, values: { title: "X" } },
          { actor: SYSTEM_ACTOR },
        ),
      ).rejects.toThrow(/not hierarchical/);
      await expect(
        entries.create("posts", { position: 2, values: { title: "X" } }, { actor: SYSTEM_ACTOR }),
      ).rejects.toThrow(/no manual order/);

      const children = await entries.list("pages", { parent: root.id }, { actor: SYSTEM_ACTOR });
      expect(children.items.map((e) => e.id)).toEqual([child.id]);
    });
  });

  describe("preview", () => {
    it("lays the unsaved values over the entry in memory, checked in draft mode, and saves nothing", async () => {
      const post = await entries.create(
        "posts",
        { values: { title: "Saved", summary: "Kept" }, status: "published" },
        { actor: SYSTEM_ACTOR },
      );
      const preview = await entries.preview(
        "posts",
        post.id,
        { values: { title: "Unsaved" }, slug: "Other Slug" },
        { actor: SYSTEM_ACTOR },
      );
      expect(preview).toMatchObject({
        id: post.id,
        slug: "other-slug",
        status: "published",
        values: { title: "Unsaved", summary: "Kept" },
      });
      // Draft mode: a required field may be empty, as in a draft being written.
      const empty = await entries.preview(
        "posts",
        post.id,
        { values: { title: null } },
        { actor: SYSTEM_ACTOR },
      );
      expect(empty.incomplete).toBe(true);
      expect(await entries.get("posts", post.id, { actor: SYSTEM_ACTOR })).toMatchObject({
        slug: post.slug,
        version: post.version,
        values: { title: "Saved" },
      });
      expect(updates).toEqual([]);
    });

    it("refuses values of the wrong type, a reserved slug and a template the theme does not offer", async () => {
      const page = await entries.create(
        "pages",
        { values: { title: "About" } },
        { actor: SYSTEM_ACTOR },
      );
      const fails = (input: Parameters<EntriesService["preview"]>[2]) =>
        expect(
          entries.preview("pages", page.id, input, { actor: SYSTEM_ACTOR }),
        ).rejects.toBeInstanceOf(ValidationError);
      await fails({ values: { title: 42 } });
      await fails({ values: {}, slug: "api" });
      await fails({ values: {}, template: "missing" });
      expect(
        (
          await entries.preview(
            "pages",
            page.id,
            { values: {}, template: "wide" },
            { actor: SYSTEM_ACTOR },
          )
        ).template,
      ).toBe("wide");
    });

    it("answers not found to whoever cannot read the entry", async () => {
      const author = userActor(uuidv7(), "author");
      const draft = await entries.create(
        "posts",
        { values: { title: "Someone else's" } },
        { actor: SYSTEM_ACTOR },
      );
      await expect(
        entries.preview("posts", draft.id, { values: {} }, { actor: author }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("trash", () => {
    it("trashes from any status and restores as a draft", async () => {
      const entry = await entries.create(
        "posts",
        { status: "published", values: { title: "T" } },
        { actor: SYSTEM_ACTOR },
      );
      later(1);
      const trashed = await entries.trash("posts", entry.id, { actor: SYSTEM_ACTOR });
      expect(trashed.deletedAt).toBe("2026-12-04T12:01:00.000Z");
      expect((await entries.list("posts", {}, { actor: SYSTEM_ACTOR })).total).toBe(0);
      expect(
        (await entries.list("posts", { trashed: "only" }, { actor: SYSTEM_ACTOR })).total,
      ).toBe(1);
      await expect(
        entries.update("posts", entry.id, { values: { title: "U" } }, { actor: SYSTEM_ACTOR }),
      ).rejects.toBeInstanceOf(ConflictError);

      const restored = await entries.restore("posts", entry.id, { actor: SYSTEM_ACTOR });
      expect(restored).toMatchObject({
        status: "draft",
        deletedAt: null,
        publishedAt: NOW,
        slug: "t",
      });
      await expect(
        entries.restore("posts", entry.id, { actor: SYSTEM_ACTOR }),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it("refuses to restore an entry whose slug was taken meanwhile", async () => {
      const entry = await entries.create(
        "posts",
        {
          status: "published",
          values: { title: "Same" },
        },
        { actor: SYSTEM_ACTOR },
      );
      await entries.trash("posts", entry.id, { actor: SYSTEM_ACTOR });
      const other = await entries.create(
        "posts",
        { values: { title: "Same" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(other.slug).toBe("same");
      await expect(entries.restore("posts", entry.id, { actor: SYSTEM_ACTOR })).rejects.toThrow(
        /was taken while/,
      );
      await entries.update("posts", other.id, { slug: "different" }, { actor: SYSTEM_ACTOR });
      await expect(
        entries.restore("posts", entry.id, { actor: SYSTEM_ACTOR }),
      ).resolves.toMatchObject({ slug: "same" });
    });

    it("deletes permanently", async () => {
      const entry = await entries.create(
        "posts",
        { values: { title: "Gone" } },
        { actor: SYSTEM_ACTOR },
      );
      await entries.deletePermanently("posts", entry.id, { actor: SYSTEM_ACTOR });
      await expect(entries.get("posts", entry.id, { actor: SYSTEM_ACTOR })).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(
        entries.deletePermanently("posts", entry.id, { actor: SYSTEM_ACTOR }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("named templates", () => {
    const fieldError = async (promise: Promise<unknown>) => {
      const error = await promise.then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(ValidationError);
      return (error as ValidationError).issues[0];
    };

    it("accepts only a template the active theme offers for the collection, or none", async () => {
      const page = await entries.create(
        "pages",
        { template: "wide", values: { title: "About" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(page.template).toBe("wide");
      const plain = await entries.create(
        "pages",
        { values: { title: "B" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(plain.template).toBeNull();
      expect(
        await fieldError(
          entries.create("pages", { template: "wdie", values: {} }, { actor: SYSTEM_ACTOR }),
        ),
      ).toMatchObject({
        path: ["template"],
        code: "template_not_offered",
        message:
          'The active theme does not offer the template "wdie" for pages; it offers "wide", "contact"',
      });
      // A template of another collection is not offered here.
      expect(
        await fieldError(
          entries.create(
            "posts",
            { template: "wide", values: { title: "P" } },
            { actor: SYSTEM_ACTOR },
          ),
        ),
      ).toMatchObject({ path: ["template"], code: "template_not_offered" });
    });

    it("changes like any other field: a new version, a revision and the update hooks", async () => {
      const page = await entries.create(
        "pages",
        { values: { title: "About" } },
        { actor: SYSTEM_ACTOR },
      );
      later(1);
      const changed = await entries.update(
        "pages",
        page.id,
        { template: "contact", expectedVersion: page.version },
        { actor: SYSTEM_ACTOR },
      );
      expect(changed).toMatchObject({ template: "contact", version: page.version + 1 });
      expect(updates).toEqual(["null->contact"]);
      const revisions = await entries.revisions("pages", page.id, { actor: SYSTEM_ACTOR });
      expect(revisions).toHaveLength(2);
      expect(revisions[0]?.data).toMatchObject({ record: { template: "contact" } });
      // A stale version is refused, as for any other change.
      await expect(
        entries.update(
          "pages",
          page.id,
          { template: "wide", expectedVersion: page.version },
          { actor: SYSTEM_ACTOR },
        ),
      ).rejects.toBeInstanceOf(ConflictError);
      expect(
        await fieldError(
          entries.update("pages", page.id, { template: "nope" }, { actor: SYSTEM_ACTOR }),
        ),
      ).toMatchObject({ path: ["template"], code: "template_not_offered" });
    });

    it("keeps a stored template the new theme does not offer, until it is changed", async () => {
      const page = await entries.create(
        "pages",
        { template: "contact", values: { title: "About" } },
        { actor: SYSTEM_ACTOR },
      );
      offered = { pages: ["wide"] };
      const kept = await entries.update(
        "pages",
        page.id,
        { template: "contact", values: { title: "About us" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(kept.template).toBe("contact");
      const untouched = await entries.update(
        "pages",
        page.id,
        { values: { title: "About" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(untouched.template).toBe("contact");
      const cleared = await entries.update(
        "pages",
        page.id,
        { template: null },
        { actor: SYSTEM_ACTOR },
      );
      expect(cleared.template).toBeNull();
      // Once let go, it cannot come back while the theme does not offer it.
      expect(
        await fieldError(
          entries.update("pages", page.id, { template: "contact" }, { actor: SYSTEM_ACTOR }),
        ),
      ).toMatchObject({ code: "template_not_offered" });
    });

    it("comes back with a revision, offered now or not", async () => {
      const page = await entries.create(
        "pages",
        { template: "contact", values: { title: "About" } },
        { actor: SYSTEM_ACTOR },
      );
      later(1);
      await entries.update("pages", page.id, { template: null }, { actor: SYSTEM_ACTOR });
      offered = { pages: [] };
      const first = (await entries.revisions("pages", page.id, { actor: SYSTEM_ACTOR })).at(-1);
      later(1);
      const restored = await entries.restoreRevision("pages", page.id, first?.id ?? "", {
        actor: SYSTEM_ACTOR,
      });
      expect(restored.template).toBe("contact");
    });
  });

  describe("revisions", () => {
    it("are saved on every change and can be restored", async () => {
      const entry = await entries.create(
        "posts",
        { values: { title: "One", summary: "S" } },
        { actor: SYSTEM_ACTOR },
      );
      later(1);
      await entries.update(
        "posts",
        entry.id,
        { values: { title: "Two", summary: null } },
        { actor: SYSTEM_ACTOR },
      );
      const revisions = await entries.revisions("posts", entry.id, { actor: SYSTEM_ACTOR });
      expect(revisions).toHaveLength(2);
      const first = revisions.at(-1);
      expect(first?.data).toMatchObject({ values: { title: "One" } });

      later(1);
      const restored = await entries.restoreRevision("posts", entry.id, first?.id ?? "", {
        actor: SYSTEM_ACTOR,
      });
      expect(restored.values).toMatchObject({ title: "One", summary: "S" });
      expect(await entries.revisions("posts", entry.id, { actor: SYSTEM_ACTOR })).toHaveLength(3);
      await expect(
        entries.restoreRevision("posts", entry.id, uuidv7(), { actor: SYSTEM_ACTOR }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("are not saved when the collection disables them", async () => {
      const note = await entries.create("notes", { values: { count: 1 } }, { actor: SYSTEM_ACTOR });
      await entries.update("notes", note.id, { values: { count: 2 } }, { actor: SYSTEM_ACTOR });
      expect(await entries.revisions("notes", note.id, { actor: SYSTEM_ACTOR })).toEqual([]);
    });
  });
});
