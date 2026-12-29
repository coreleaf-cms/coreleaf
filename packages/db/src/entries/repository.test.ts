import { foldForSearch } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigration } from "../collections/apply.ts";
import { describeCollection } from "../collections/describe.ts";
import { everyField } from "../collections/fixtures.test-data.ts";
import { planMigration } from "../collections/plan.ts";
import { execute } from "../internal/raw.ts";
import { executorFor, executorOf, sessionOf, transaction } from "../session.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "../testing.ts";
import { insertUser } from "../users.ts";
import { uuidv7 } from "../uuid.ts";
import {
  countEntryTemplates,
  deleteSetting,
  getRevision,
  insertRevision,
  isSlugConflict,
  listDefinitions,
  listRevisions,
  listSettings,
  missingReferences,
  readSetting,
  recordSlugChange,
  slugHistory,
  slugsLike,
  writeSetting,
} from "./queries.ts";
import {
  countEntriesByStatus,
  type EntryQuery,
  type EntryRecord,
  entriesRepository,
  neighborStatement,
  publishedNeighborIds,
  recentEntryIds,
  setSearchLabels,
} from "./repository.ts";
import { setEntryTerms, termIdsBySlug } from "./terms.ts";

const doc = {
  type: "doc",
  version: 1,
  content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
};

describe.each(testDialects())("entries repository on %s", (dialect) => {
  let test: TestDatabase;
  const repository = entriesRepository(describeCollection(everyField));
  let media: string;
  let sizeTerm: string;
  let tagTerm: string;

  const now = () => (dialect === "sqlite" ? String(Date.now()) : `'${new Date().toISOString()}'`);
  const run = (statement: string) => execute(test.database, statement);
  const session = () => sessionOf(test.database);
  const TIME = "2026-12-04T10:00:00.000Z";

  async function insertUsers(...ids: string[]) {
    for (const id of ids) {
      await insertUser(session(), {
        id,
        name: "User",
        email: `${id}@example.com`,
        emailVerified: false,
        image: null,
        role: "author",
        mustChangePassword: false,
        createdAt: TIME,
        updatedAt: TIME,
      });
    }
  }

  function record(overrides: Partial<EntryRecord> = {}): EntryRecord {
    const time = "2026-12-04T10:00:00.000Z";
    return {
      id: uuidv7(),
      collection: "every-field",
      slug: `entry-${Math.random().toString(36).slice(2, 8)}`,
      slugManual: false,
      status: "draft",
      author: null,
      locale: "en",
      parent: null,
      position: null,
      template: null,
      createdAt: time,
      updatedAt: time,
      publishedAt: null,
      deletedAt: null,
      version: 1,
      ...overrides,
    };
  }

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    const result = await applyMigration(
      test.database,
      planMigration({ kind: "collection", next: everyField }),
      { source: "code" },
    );
    expect(result.status).toBe("applied");
    media = uuidv7();
    sizeTerm = uuidv7();
    tagTerm = uuidv7();
    await run(
      `insert into cms_media (id, storage_key, filename, mime, size, created_at, updated_at) values ('${media}', 'k', 'a.png', 'image/png', 1, ${now()}, ${now()})`,
    );
    for (const taxonomy of ["sizes", "tags"]) {
      await run(
        `insert into cms_taxonomies (slug, definition, hash, source, created_at, updated_at) values ('${taxonomy}', '{}', 'h', 'code', ${now()}, ${now()})`,
      );
    }
    await run(
      `insert into cms_terms (id, taxonomy, slug, name, created_at, updated_at) values ('${sizeTerm}', 'sizes', 'm', 'M', ${now()}, ${now()}), ('${tagTerm}', 'tags', 'news', 'News', ${now()}, ${now()})`,
    );
  });
  afterEach(async () => {
    await test.dispose();
  });

  function fullValues(writer: string) {
    return {
      title: "Hello",
      body: doc,
      ratio: 0.25,
      stock: 3,
      price: "1999.90",
      featured: true,
      birthday: "1990-05-17",
      startsAt: "2026-12-04T10:30:00.000Z",
      color: "red",
      colors: ["blue", "red"],
      writer,
      related: [writer],
      cover: media,
      gallery: [media],
      size: sizeTerm,
      tags: [tagTerm],
      website: "https://example.com/a?b=c&d",
      contact: "ana@example.com",
      venue: { lat: 40.416775, lng: -3.70379, address: "Puerta del Sol, Madrid" },
      seo: {
        metaTitle: "Meta",
        image: media,
        robots: ["red"],
        place: { lat: -33.856784, lng: 151.215297, address: null },
      },
      variants: [
        {
          size: sizeTerm,
          price: "10.50",
          colors: ["blue"],
          pickup: { lat: 0.000001, lng: -179.999999, address: "Edge" },
        },
        { size: null, price: null, colors: null, pickup: null },
      ],
    };
  }

  it("round-trips every field type", async () => {
    const first = record();
    await repository.insert(session(), first, { title: "Writer" });
    const entry = record({ slug: "full" });
    const values = fullValues(first.id);
    await repository.insert(session(), entry, values);
    const stored = await repository.get(session(), entry.id);
    expect(stored?.record).toEqual(entry);
    expect(stored?.values).toEqual(values);
  });

  it("returns null for unknown or malformed ids", async () => {
    await expect(repository.get(session(), uuidv7())).resolves.toBeNull();
    await expect(repository.get(session(), "not-a-uuid")).resolves.toBeNull();
  });

  it("stores missing values as null and empty lists", async () => {
    const entry = record();
    await repository.insert(session(), entry, {});
    const stored = await repository.get(session(), entry.id);
    expect(stored?.values).toMatchObject({
      title: null,
      colors: [],
      variants: [],
      seo: { metaTitle: null, place: null },
      venue: null,
      website: null,
    });
  });

  it("updates only the fields present in the values", async () => {
    const entry = record();
    await repository.insert(session(), entry, { title: "A", colors: ["red"], stock: 1 });
    await repository.update(
      session(),
      entry.id,
      { status: "published", publishedAt: "2026-12-05T00:00:00.000Z" },
      { title: "B", colors: ["blue", "red"] },
      "2026-12-05T00:00:00.000Z",
    );
    const stored = await repository.get(session(), entry.id);
    expect(stored?.record).toMatchObject({
      status: "published",
      publishedAt: "2026-12-05T00:00:00.000Z",
      updatedAt: "2026-12-05T00:00:00.000Z",
    });
    expect(stored?.values).toMatchObject({ title: "B", colors: ["blue", "red"], stock: 1 });
  });

  it("filters by author and by what a reader may see", async () => {
    const [me, other] = [uuidv7(), uuidv7()];
    await insertUsers(me, other);
    const add = async (author: string | null, status: EntryRecord["status"], trashed = false) => {
      const entry = record({ author, status, deletedAt: trashed ? TIME : null });
      await repository.insert(session(), entry, { title: `${status}` });
      return entry.id;
    };
    const minePrivate = await add(me, "draft");
    const mineTrashed = await add(me, "draft", true);
    const othersPublished = await add(other, "published");
    const othersDraft = await add(other, "draft");
    const othersTrashed = await add(other, "published", true);
    const ids = async (query: EntryQuery) =>
      (await repository.list(session(), { trashed: "include", ...query })).items
        .map((e) => e.record.id)
        .sort();

    expect(await ids({ author: me })).toEqual([minePrivate, mineTrashed].sort());
    expect(
      await ids({ visibleTo: { author: null, readPrivate: false, trashOfOthers: false } }),
    ).toEqual([othersPublished]);
    expect(
      await ids({ visibleTo: { author: me, readPrivate: false, trashOfOthers: false } }),
    ).toEqual([minePrivate, mineTrashed, othersPublished].sort());
    expect(
      await ids({ visibleTo: { author: me, readPrivate: true, trashOfOthers: false } }),
    ).toEqual([minePrivate, mineTrashed, othersPublished, othersDraft].sort());
    expect(
      await ids({ visibleTo: { author: me, readPrivate: true, trashOfOthers: true } }),
    ).toEqual([minePrivate, mineTrashed, othersPublished, othersDraft, othersTrashed].sort());
  });

  it("counts by collection and status, and lists the last edited, as a reader may see them", async () => {
    const [me, other] = [uuidv7(), uuidv7()];
    await insertUsers(me, other);
    const add = async (
      author: string,
      status: EntryRecord["status"],
      updatedAt: string,
      trashed = false,
    ) => {
      const entry = record({ author, status, updatedAt, deletedAt: trashed ? TIME : null });
      await repository.insert(session(), entry, { title: status });
      return entry.id;
    };
    const mineDraft = await add(me, "draft", "2026-12-04T10:00:01.000Z");
    const othersPublished = await add(other, "published", "2026-12-04T10:00:02.000Z");
    const othersDraft = await add(other, "draft", "2026-12-04T10:00:03.000Z");
    await add(other, "published", "2026-12-04T10:00:04.000Z", true);
    const across = { collections: ["every-field"] };
    const counts = async (visibleTo?: Parameters<typeof countEntriesByStatus>[1]["visibleTo"]) =>
      Object.fromEntries(
        (await countEntriesByStatus(session(), { ...across, visibleTo })).map((row) => [
          row.status,
          row.count,
        ]),
      );

    // Never the trash; others' drafts only with readPrivate; one's own always.
    expect(await counts()).toEqual({ draft: 2, published: 1 });
    expect(await counts({ author: null, readPrivate: false, trashOfOthers: true })).toEqual({
      published: 1,
    });
    expect(await counts({ author: me, readPrivate: false, trashOfOthers: false })).toEqual({
      draft: 1,
      published: 1,
    });
    expect(await counts({ author: me, readPrivate: true, trashOfOthers: false })).toEqual({
      draft: 2,
      published: 1,
    });
    // A collection not asked for is not counted.
    expect(await countEntriesByStatus(session(), { collections: [] })).toEqual([]);
    expect(await countEntriesByStatus(session(), { collections: ["other"] })).toEqual([]);

    const recent = async (
      limit: number,
      visibleTo?: Parameters<typeof recentEntryIds>[1]["visibleTo"],
    ) => (await recentEntryIds(session(), { ...across, limit, visibleTo })).map((row) => row.id);
    expect(await recent(10)).toEqual([othersDraft, othersPublished, mineDraft]);
    expect(await recent(10, { author: me, readPrivate: false, trashOfOthers: true })).toEqual([
      othersPublished,
      mineDraft,
    ]);
    expect(await recent(1)).toEqual([othersDraft]);
    // The limit is kept between 1 and 50.
    expect(await recent(0)).toHaveLength(1);
    expect(await recent(500)).toHaveLength(3);
  });

  describe("an entry's previous and next (ADR 0027, amended)", () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 4, 10, minute)).toISOString();
    async function published(minute: number, overrides: Partial<EntryRecord> = {}) {
      const entry = record({ status: "published", publishedAt: at(minute), ...overrides });
      await repository.insert(session(), entry, { title: entry.slug });
      return entry;
    }
    /** Every entry, walked from one end through `next`, then back through `previous`. */
    async function walk(first: EntryRecord, all: readonly EntryRecord[]) {
      const byId = new Map(all.map((entry) => [entry.id, entry]));
      const forward: string[] = [];
      let current: EntryRecord | undefined = first;
      while (current !== undefined) {
        forward.push(current.id);
        const { next } = await publishedNeighborIds(session(), {
          ...current,
          publishedAt: current.publishedAt ?? "",
        });
        current = next === null ? undefined : byId.get(next);
      }
      const backward: string[] = [];
      current = byId.get(forward.at(-1) ?? "");
      while (current !== undefined) {
        backward.push(current.id);
        const { previous } = await publishedNeighborIds(session(), {
          ...current,
          publishedAt: current.publishedAt ?? "",
        });
        current = previous === null ? undefined : byId.get(previous);
      }
      return { forward, backward };
    }

    it("orders by date then id: entries with the same date are neither repeated nor skipped", async () => {
      const oldest = await published(1);
      const tied = [await published(2), await published(2), await published(2)];
      const newest = await published(3);
      const all = [oldest, ...tied, newest];
      const { forward, backward } = await walk(oldest, all);
      const expected = [oldest, ...[...tied].sort((a, b) => (a.id < b.id ? -1 : 1)), newest].map(
        (entry) => entry.id,
      );
      expect(forward).toEqual(expected);
      expect(backward).toEqual([...expected].reverse());
      expect(
        await publishedNeighborIds(session(), { ...oldest, publishedAt: at(1) }),
      ).toMatchObject({ previous: null });
      expect(
        await publishedNeighborIds(session(), { ...newest, publishedAt: at(3) }),
      ).toMatchObject({ next: null });
    });

    it("counts only published entries of the same collection and locale, outside the trash", async () => {
      const shown = await published(5);
      await published(4, { status: "draft" });
      await published(4, { locale: "es" });
      await published(6, { deletedAt: at(7) });
      await published(6, { status: "archived" });
      expect(await publishedNeighborIds(session(), { ...shown, publishedAt: at(5) })).toEqual({
        previous: null,
        next: null,
      });
    });

    it("finds them on the published index, never by sorting the whole collection", async () => {
      const shown = await published(5);
      await published(4);
      const statement = neighborStatement(true);
      if (dialect === "sqlite") {
        const time = Date.parse(at(5));
        const plan = await executorOf(test.database).all<{ detail: string }>(
          `EXPLAIN QUERY PLAN ${statement}`,
          [shown.collection, "en", time, shown.id],
        );
        const details = plan.map((row) => row.detail).join("\n");
        // A range of the index; only a tie of dates is sorted, by id, never the whole range.
        expect(details).toContain("USING INDEX cms_entries_neighbors_idx");
        expect(details).not.toContain("TEMP B-TREE");
      } else {
        const plan = await transaction(test.database, async (inside) => {
          await executorFor(inside).run("SET LOCAL enable_seqscan = off");
          return executorFor(inside).all<Record<string, string>>(`EXPLAIN ${statement}`, [
            shown.collection,
            "en",
            at(5),
            shown.id,
          ]);
        });
        const text = plan.map((row) => Object.values(row).join(" ")).join("\n");
        expect(text).toContain("cms_entries_neighbors_idx");
        expect(text).not.toContain("Sort");
      }
    });
  });

  it("increments the version and refuses stale writes", async () => {
    const entry = record();
    await repository.insert(session(), entry, { title: "A" });
    await expect(
      repository.update(session(), entry.id, {}, { title: "B" }, entry.updatedAt),
    ).resolves.toBe(true);
    await expect(
      repository.update(session(), entry.id, {}, { title: "C" }, entry.updatedAt, 1),
    ).resolves.toBe(false);
    await expect(
      repository.update(session(), entry.id, { status: "review" }, {}, entry.updatedAt, 2),
    ).resolves.toBe(true);
    const stored = await repository.get(session(), entry.id);
    expect(stored?.record).toMatchObject({ version: 3, status: "review" });
    expect(stored?.values).toMatchObject({ title: "B" });
  });

  it("lists with filters, ordering, pagination and trash", async () => {
    const parent = record({ slug: "parent", createdAt: "2026-01-01T00:00:00.000Z" });
    await repository.insert(session(), parent, {});
    for (const [i, slug] of ["b", "a", "c"].entries()) {
      await repository.insert(
        session(),
        record({
          slug,
          parent: parent.id,
          position: i,
          status: slug === "c" ? "published" : "draft",
          createdAt: `2026-02-0${i + 1}T00:00:00.000Z`,
        }),
        {},
      );
    }
    await repository.insert(
      session(),
      record({ slug: "gone", deletedAt: "2026-03-01T00:00:00.000Z" }),
      {},
    );

    const all = await repository.list(session());
    expect(all.total).toBe(4);
    expect(all.items.map((e) => e.record.slug)).toEqual(["c", "a", "b", "parent"]);

    const page = await repository.list(session(), {
      orderBy: "slug",
      direction: "asc",
      limit: 2,
      offset: 1,
    });
    expect(page.items.map((e) => e.record.slug)).toEqual(["b", "c"]);
    expect(page.total).toBe(4);

    const children = await repository.list(session(), {
      parent: parent.id,
      orderBy: "position",
      direction: "asc",
    });
    expect(children.items.map((e) => e.record.slug)).toEqual(["b", "a", "c"]);
    const roots = await repository.list(session(), { parent: null });
    expect(roots.items.map((e) => e.record.slug)).toEqual(["parent"]);

    const published = await repository.list(session(), { status: ["published"] });
    expect(published.items.map((e) => e.record.slug)).toEqual(["c"]);

    const trash = await repository.list(session(), { trashed: "only" });
    expect(trash.items.map((e) => e.record.slug)).toEqual(["gone"]);

    const nullsLast = await repository.list(session(), { orderBy: "position", direction: "asc" });
    expect(nullsLast.items.at(-1)?.record.position).toBeNull();

    const byId = await repository.list(session(), { ids: [parent.id, "not-a-uuid"] });
    expect(byId.items.map((e) => e.record.slug)).toEqual(["parent"]);
    expect((await repository.list(session(), { ids: [] })).total).toBe(0);
  });

  it("filters by sets of terms (any of a set, every set) and sorts by the folded title", async () => {
    const otherTag = uuidv7();
    await run(
      `insert into cms_terms (id, taxonomy, slug, name, created_at, updated_at) values ('${otherTag}', 'tags', 'events', 'Events', ${now()}, ${now()})`,
    );
    const add = async (slug: string, title: string, tags: string[], sizes: string[]) => {
      const entry = record({ slug });
      await repository.insert(session(), entry, { title });
      await setSearchLabels(session(), [{ id: entry.id, label: foldForSearch(title) }]);
      await setEntryTerms(session(), entry.id, "tags", tags);
      await setEntryTerms(session(), entry.id, "sizes", sizes);
    };
    await add("b", "Bravo", [tagTerm], [sizeTerm]);
    await add("a", "álpha", [otherTag], []);
    await add("c", "Charlie", [tagTerm, otherTag], []);
    await add("d", "delta", [], [sizeTerm]);
    const slugs = async (query: EntryQuery) =>
      (
        await repository.list(session(), { orderBy: "title", direction: "asc", ...query })
      ).items.map((e) => e.record.slug);

    // Accents and case do not change the order: the label is folded.
    expect(await slugs({})).toEqual(["a", "b", "c", "d"]);
    expect(await slugs({ direction: "desc" })).toEqual(["d", "c", "b", "a"]);
    expect(await slugs({ termSets: [[tagTerm, otherTag]] })).toEqual(["a", "b", "c"]);
    expect(await slugs({ termSets: [[tagTerm], [sizeTerm]] })).toEqual(["b"]);
    expect(await slugs({ termSets: [[], [sizeTerm]] })).toEqual([]);
    expect(await slugs({ termSets: [["not-a-uuid"]] })).toEqual([]);
    expect(await slugs({ slug: "c" })).toEqual(["c"]);
    expect(await slugs({ slug: "nope" })).toEqual([]);

    expect(await termIdsBySlug(session(), "tags", ["news", "events", "missing"])).toEqual(
      new Map([
        ["news", tagTerm],
        ["events", otherTag],
      ]),
    );
    expect(await termIdsBySlug(session(), "sizes", ["news"])).toEqual(new Map());
    expect(await termIdsBySlug(session(), "tags", [])).toEqual(new Map());
  });

  it("searches the folded label and the slug, ignoring case and accents, with wildcards as text", async () => {
    const add = async (slug: string, title: string, label: boolean) => {
      const entry = record({ slug });
      await repository.insert(session(), entry, { title });
      if (label) await setSearchLabels(session(), [{ id: entry.id, label: foldForSearch(title) }]);
    };
    await add("sea-view", "Flat with a SEA view", true);
    await add("jose", "Casa de  José", true);
    await add("percent", "100% Ñandú_1", true);
    await add("other", "1000 Ñandúx1", true);
    // Not labelled yet: found by its slug alone.
    await add("garden", "Garden house", false);
    const find = async (text: string) =>
      (
        await repository.list(session(), { search: { text }, orderBy: "slug", direction: "asc" })
      ).items.map((e) => e.record.slug);

    expect(await find("SEA view")).toEqual(["sea-view"]);
    expect(await find("casa de jose")).toEqual(["jose"]);
    expect(await find("JOSÉ")).toEqual(["jose"]);
    expect(await find("nandu")).toEqual(["other", "percent"]);
    expect(await find("ÑANDÚ")).toEqual(["other", "percent"]);
    // Wildcards match themselves, on both dialects.
    expect(await find("0%")).toEqual(["percent"]);
    expect(await find("ú_")).toEqual(["percent"]);
    expect(await find("%")).toEqual(["percent"]);
    expect(await find("garden")).toEqual(["garden"]);
    expect(await find("house")).toEqual([]);
    expect(await find("   ")).toHaveLength(5);
  });

  it("deletes an entry with its rows in every table", async () => {
    const entry = record();
    await repository.insert(session(), entry, { colors: ["red"], variants: [{ price: "1.00" }] });
    await repository.delete(session(), entry.id);
    await expect(repository.get(session(), entry.id)).resolves.toBeNull();
  });

  it("rolls back a failed transaction", async () => {
    const entry = record();
    await expect(
      transaction(test.database, async (tx) => {
        await repository.insert(tx, entry, { title: "A" });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await expect(repository.get(session(), entry.id)).resolves.toBeNull();
  });

  it("serializes concurrent transactions", async () => {
    const entries = Array.from({ length: 5 }, () => record());
    await Promise.all(
      entries.map((entry) =>
        transaction(test.database, async (tx) => {
          await repository.insert(tx, entry, { title: entry.slug });
          await repository.update(tx, entry.id, {}, { stock: 1 }, entry.updatedAt);
        }),
      ),
    );
    expect((await repository.list(session())).total).toBe(5);
  });

  it("finds slugs with suffixes, ignoring trashed entries", async () => {
    await repository.insert(session(), record({ slug: "hello" }), {});
    await repository.insert(session(), record({ slug: "hello-2" }), {});
    await repository.insert(session(), record({ slug: "hello-world" }), {});
    await repository.insert(
      session(),
      record({ slug: "hello-3", deletedAt: "2026-01-01T00:00:00.000Z" }),
      {},
    );
    await repository.insert(session(), record({ slug: "hello", locale: "es" }), {});
    const own = record({ slug: "hello-4" });
    await repository.insert(session(), own, {});
    const slugs = await slugsLike(session(), "every-field", "en", "hello", own.id);
    expect(slugs.sort()).toEqual(["hello", "hello-2", "hello-world"]);
  });

  it("reports slug conflicts", async () => {
    await repository.insert(session(), record({ slug: "taken" }), {});
    const error = await repository
      .insert(session(), record({ slug: "taken" }), {})
      .catch((e: unknown) => e);
    expect(isSlugConflict(error)).toBe(true);
    expect(isSlugConflict(new Error("other"))).toBe(false);
  });

  it("keeps a slug history", async () => {
    const entry = record();
    await repository.insert(session(), entry, {});
    const subject = { type: "entry", id: entry.id } as const;
    await recordSlugChange(session(), subject, "old", "en", "2026-12-04T11:00:00.000Z", "/old");
    await recordSlugChange(
      session(),
      { type: "term", id: entry.id },
      "other",
      null,
      "2026-12-04T11:00:00.000Z",
    );
    await expect(slugHistory(session(), subject)).resolves.toEqual([
      { slug: "old", locale: "en", path: "/old", changedAt: "2026-12-04T11:00:00.000Z" },
    ]);
    await repository.delete(session(), entry.id);
    await expect(slugHistory(session(), subject)).resolves.toEqual([]);
    await expect(slugHistory(session(), { type: "term", id: entry.id })).resolves.toHaveLength(1);
  });

  it("reports missing references", async () => {
    const entry = record();
    await repository.insert(session(), entry, {});
    const unknown = uuidv7();
    await expect(
      missingReferences(session(), { kind: "entry", collection: "every-field" }, [
        entry.id,
        unknown,
        "x",
      ]),
    ).resolves.toEqual([unknown, "x"]);
    await expect(
      missingReferences(session(), { kind: "entry", collection: "other" }, [entry.id]),
    ).resolves.toEqual([entry.id]);
    await expect(missingReferences(session(), { kind: "media" }, [media])).resolves.toEqual([]);
    await expect(
      missingReferences(session(), { kind: "term", taxonomy: "tags" }, [sizeTerm, tagTerm]),
    ).resolves.toEqual([sizeTerm]);
  });

  it("stores an entry's named template and changes it", async () => {
    const entry = record({ template: "wide" });
    await repository.insert(session(), entry, { title: "A" });
    expect((await repository.get(session(), entry.id))?.record.template).toBe("wide");
    await repository.update(session(), entry.id, { template: null }, {}, TIME);
    expect((await repository.get(session(), entry.id))?.record.template).toBeNull();
  });

  it("counts the named templates by collection in one grouped query", async () => {
    const pages = entriesRepository(describeCollection({ ...everyField, slug: "pages" }));
    await applyMigration(
      test.database,
      planMigration({ kind: "collection", next: { ...everyField, slug: "pages" } }),
      { source: "code" },
    );
    for (const template of ["wide", "wide", "contact", null]) {
      await repository.insert(session(), record({ template }), { title: "A" });
    }
    await repository.insert(session(), record({ template: "wide", deletedAt: TIME }), {});
    await pages.insert(session(), record({ collection: "pages", template: "wide" }), {});
    expect(await countEntryTemplates(session())).toEqual([
      { collection: "every-field", template: "contact", count: 1 },
      { collection: "every-field", template: "wide", count: 2 },
      { collection: "pages", template: "wide", count: 1 },
    ]);
  });

  it("stores and lists revisions", async () => {
    const entry = record();
    await repository.insert(session(), entry, {});
    const first = await insertRevision(session(), {
      entryId: entry.id,
      status: "draft",
      data: { values: { title: "A" } },
      author: null,
      createdAt: "2026-12-04T10:00:00.000Z",
    });
    await insertRevision(session(), {
      entryId: entry.id,
      status: "published",
      data: { values: { title: "B" } },
      author: null,
      createdAt: "2026-12-04T11:00:00.000Z",
    });
    const revisions = await listRevisions(session(), entry.id);
    expect(revisions.map((r) => r.status)).toEqual(["published", "draft"]);
    await expect(getRevision(session(), first)).resolves.toMatchObject({
      data: { values: { title: "A" } },
    });
    await expect(getRevision(session(), "nope")).resolves.toBeNull();
  });

  it("reads and writes settings", async () => {
    await expect(readSetting(session(), "locales")).resolves.toBeUndefined();
    await writeSetting(session(), "locales", { default: "es", enabled: ["es", "en"] });
    await writeSetting(session(), "locales", { default: "en", enabled: ["en"] });
    await expect(readSetting(session(), "locales")).resolves.toEqual({
      default: "en",
      enabled: ["en"],
    });
    await writeSetting(session(), "defaultLocale", "es");
    await expect(readSetting(session(), "defaultLocale")).resolves.toBe("es");
    await expect(listSettings(session())).resolves.toEqual([
      { key: "defaultLocale", value: "es" },
      { key: "locales", value: { default: "en", enabled: ["en"] } },
    ]);
    await deleteSetting(session(), "locales");
    await expect(readSetting(session(), "locales")).resolves.toBeUndefined();
  });

  it("lists stored definitions", async () => {
    const definitions = await listDefinitions(session(), "collection");
    expect(definitions.map((d) => [d.slug, d.source])).toEqual([["every-field", "code"]]);
    expect(definitions[0]?.definition).toMatchObject({ slug: "every-field" });
  });
});
