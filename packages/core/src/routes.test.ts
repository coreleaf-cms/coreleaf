import { findRoute, routeOfEntry, sessionOf, slugHistory } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { CollectionInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { ConflictError } from "./errors.ts";
import { createSchemaRegistry } from "./registry.ts";

const title = { name: "title", label: "Title", type: "text", required: true } as const;
const pages: CollectionInput = {
  slug: "pages",
  labels: { singular: "Page", plural: "Pages" },
  fields: [title],
  routing: { pattern: "/:path" },
  supports: { hierarchical: true },
};
const posts: CollectionInput = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [title],
  routing: { pattern: "/:slug" },
};
const news: CollectionInput = {
  slug: "news",
  labels: { singular: "News item", plural: "News" },
  fields: [title],
  routing: { pattern: "/news/:year/:month/:day/:slug" },
};
const events: CollectionInput = {
  slug: "events",
  labels: { singular: "Event", plural: "Events" },
  fields: [title],
};

/** Occupies URLs under /b/, to collide with pages. */
const docs: CollectionInput = {
  slug: "docs",
  labels: { singular: "Doc", plural: "Docs" },
  fields: [title],
  routing: { pattern: "/b/:slug" },
};

const system = { actor: SYSTEM_ACTOR };

describe.each(testDialects())("routes on %s", (dialect) => {
  let test: TestDatabase;
  let entries: EntriesService;
  const session = () => sessionOf(test.database);
  const pathOf = async (id: string) => (await routeOfEntry(session(), id))?.path ?? null;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    const registry = await createSchemaRegistry({
      database: test.database,
      collections: [pages, posts, news, events, docs],
    });
    entries = createEntriesService({
      database: test.database,
      registry,
      now: () => new Date("2026-03-07T10:00:00.000Z"),
    });
  });
  afterEach(async () => {
    await test.dispose();
  });

  const publish = (collection: string, values: Record<string, unknown>, extra = {}) =>
    entries.create(collection, { values, status: "published", ...extra }, system);

  it("gives a path to published entries only", async () => {
    const draft = await entries.create("events", { values: { title: "Party" } }, system);
    expect(await pathOf(draft.id)).toBeNull();
    await entries.update("events", draft.id, { status: "published" }, system);
    expect(await pathOf(draft.id)).toBe("/events/party");
    await expect(findRoute(session(), "en", "/events/party")).resolves.toMatchObject({
      entryId: draft.id,
      collection: "events",
    });
    await entries.update("events", draft.id, { status: "draft" }, system);
    expect(await pathOf(draft.id)).toBeNull();

    const trashed = await publish("events", { title: "Gala" });
    await entries.trash("events", trashed.id, system);
    expect(await pathOf(trashed.id)).toBeNull();
    const deleted = await publish("events", { title: "Fair" });
    await entries.deletePermanently("events", deleted.id, system);
    await expect(findRoute(session(), "en", "/events/fair")).resolves.toBeNull();
  });

  it("says where an entry is served, or where it will be once published", async () => {
    const draft = await entries.create("news", { values: { title: "Launch day" } }, system);
    // Not published: today's date, as publishing now would give it.
    expect(await entries.routeOf(draft)).toEqual({
      path: "/news/2026/03/07/launch-day",
      live: false,
    });
    const published = await entries.update("news", draft.id, { status: "published" }, system);
    expect(await entries.routeOf(published)).toEqual({
      path: "/news/2026/03/07/launch-day",
      live: true,
    });
    // In review, it is no longer served.
    const review = await entries.update("news", draft.id, { status: "review" }, system);
    expect(await entries.routeOf(review)).toEqual({
      path: "/news/2026/03/07/launch-day",
      live: false,
    });
  });

  it("plans pages under their parents, suffixes taken paths, and none without routes", async () => {
    const about = await publish("pages", { title: "About" });
    const team = await entries.create(
      "pages",
      { values: { title: "Team" }, parent: about.id },
      system,
    );
    expect(await entries.routeOf(team)).toEqual({ path: "/about/team", live: false });

    await publish("posts", { title: "Hello" });
    const page = await entries.create("pages", { values: { title: "Hello" } }, system);
    expect(await entries.routeOf(page)).toEqual({ path: "/hello-2", live: false });

    const notes = createEntriesService({
      database: test.database,
      registry: await createSchemaRegistry({
        database: test.database,
        collections: [{ ...events, slug: "notes", routing: false }],
      }),
    });
    const note = await notes.create(
      "notes",
      { values: { title: "Private" }, status: "published" },
      system,
    );
    expect(await notes.routeOf(note)).toBeNull();
  });

  it("uses the date of publication and the slug", async () => {
    const item = await publish("news", { title: "Launch day" });
    expect(await pathOf(item.id)).toBe("/news/2026/03/07/launch-day");
    await entries.update("news", item.id, { publishedAt: "2025-12-31T23:00:00.000Z" }, system);
    expect(await pathOf(item.id)).toBe("/news/2025/12/31/launch-day");
    const history = await slugHistory(session(), { type: "entry", id: item.id });
    expect(history.map((change) => change.path)).toEqual(["/news/2026/03/07/launch-day"]);
  });

  it("builds page paths from their ancestors and moves descendants", async () => {
    const about = await publish("pages", { title: "About" });
    const team = await publish("pages", { title: "Team" }, { parent: about.id });
    const ada = await publish("pages", { title: "Ada" }, { parent: team.id });
    expect(await pathOf(ada.id)).toBe("/about/team/ada");

    await entries.update("pages", about.id, { slug: "who-we-are" }, system);
    expect(await pathOf(about.id)).toBe("/who-we-are");
    expect(await pathOf(team.id)).toBe("/who-we-are/team");
    expect(await pathOf(ada.id)).toBe("/who-we-are/team/ada");
    const history = await slugHistory(session(), { type: "entry", id: ada.id });
    expect(history).toMatchObject([{ slug: "ada", path: "/about/team/ada" }]);
    expect(await slugHistory(session(), { type: "entry", id: about.id })).toMatchObject([
      { slug: "about", path: "/about" },
    ]);

    const current = await entries.get("pages", ada.id, system);
    await entries.move(
      "pages",
      ada.id,
      { parentId: null, expectedVersion: current.version },
      { ...system, confirm: true },
    );
    expect(await pathOf(ada.id)).toBe("/ada");
  });

  it("asks to confirm a move that changes published addresses, and keeps the old ones", async () => {
    const about = await publish("pages", { title: "About" });
    const team = await publish("pages", { title: "Team" }, { parent: about.id });
    const ada = await publish("pages", { title: "Ada" }, { parent: team.id });
    const company = await publish("pages", { title: "Company" });
    const move = (confirm?: boolean) =>
      entries.move(
        "pages",
        team.id,
        { parentId: company.id, expectedVersion: team.version },
        { ...system, ...(confirm !== undefined && { confirm }) },
      );

    const error = await move().catch((e: unknown) => e);
    expect(error).toMatchObject({
      code: "migration_needs_confirmation",
      result: {
        routes: {
          changed: 2,
          changes: [
            { entryId: team.id, from: "/about/team", to: "/company/team" },
            { entryId: ada.id, from: "/about/team/ada", to: "/company/team/ada" },
          ],
        },
      },
    });
    // Nothing moved without the confirmation.
    expect(await pathOf(ada.id)).toBe("/about/team/ada");
    expect((await entries.get("pages", team.id, system)).parent).toBe(about.id);

    await move(true);
    expect(await pathOf(ada.id)).toBe("/company/team/ada");
    expect(await slugHistory(session(), { type: "entry", id: ada.id })).toMatchObject([
      { slug: "ada", path: "/about/team/ada" },
    ]);
  });

  it("suffixes a generated slug whose path is taken, in any collection", async () => {
    const page = await publish("pages", { title: "Hello" });
    const post = await publish("posts", { title: "Hello" });
    expect(post.slug).toBe("hello-2");
    expect(await pathOf(post.id)).toBe("/hello-2");
    expect(await pathOf(page.id)).toBe("/hello");
  });

  it("refuses a slug written by hand whose path is taken, naming the owner", async () => {
    const page = await publish("pages", { title: "Contact" });
    const error = await publish("posts", { title: "Write to us" }, { slug: "contact" }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as Error).message).toContain(
      `"/contact" already belongs to entry "${page.id}" of "pages"`,
    );
    // The draft can keep the slug; publishing is what needs the URL.
    const draft = await entries.create(
      "posts",
      { values: { title: "Write" }, slug: "contact" },
      system,
    );
    await expect(
      entries.update("posts", draft.id, { status: "published" }, system),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await pathOf(draft.id)).toBeNull();
  });

  it("refuses to move a page when a descendant's hand-written path is taken", async () => {
    const a = await publish("pages", { title: "A" });
    const child = await publish("pages", { title: "Child" }, { parent: a.id, slug: "x" });
    await publish("docs", { title: "X" }, { slug: "x" });
    await expect(entries.update("pages", a.id, { slug: "b" }, system)).rejects.toThrow(
      /"\/b\/x" already belongs to entry/,
    );
    expect(await pathOf(a.id)).toBe("/a");
    expect(await pathOf(child.id)).toBe("/a/x");
  });
});
