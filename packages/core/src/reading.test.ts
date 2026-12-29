import { sessionOf } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { CollectionInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { MigrationError, ValidationError } from "./errors.ts";
import { readingNotices, readReadingSettings, resolvePublicPath } from "./reading.ts";
import { createSchemaRegistry, type SchemaRegistry } from "./registry.ts";
import { createSettingsRegistry, createSettingsService, type SettingsService } from "./settings.ts";

const title = { name: "title", label: "Title", type: "text", required: true } as const;
const pages: CollectionInput = {
  slug: "pages",
  labels: { singular: "Page", plural: "Pages" },
  fields: [title],
  routing: { pattern: "/:path" },
  supports: { hierarchical: true },
  frontPage: true,
  templates: "page",
};
const posts: CollectionInput = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [title],
  routing: { pattern: "/blog/:slug" },
  index: true,
};
const system = { actor: SYSTEM_ACTOR };

describe.each(testDialects())("the Reading settings on %s", (dialect) => {
  let test: TestDatabase;
  let entries: EntriesService;
  let settings: SettingsService;
  let registry: SchemaRegistry;
  const session = () => sessionOf(test.database);
  const resolve = async (path: string) =>
    resolvePublicPath(
      session(),
      path,
      await readReadingSettings((key) => settings.value(key)),
      registry,
    );

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    registry = await createSchemaRegistry({
      database: test.database,
      collections: [pages, posts],
    });
    entries = createEntriesService({ database: test.database, registry });
    settings = createSettingsService({
      database: test.database,
      settings: createSettingsRegistry(),
      env: {},
      canBeFrontPage: (slug) => registry.canBeFrontPage(slug),
    });
  });
  afterEach(async () => {
    await test.dispose();
  });

  const publish = (collection: string, title: string) =>
    entries.create(collection, { values: { title }, status: "published" }, system);
  const issuesOf = async (changes: Record<string, unknown>) => {
    const error = await settings.update(changes, system).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    return (error as ValidationError).issues;
  };

  it("show the posts' index at / by default", async () => {
    const hello = await publish("posts", "Hello");
    await expect(resolve("/")).resolves.toEqual({ kind: "front-page", shows: "index" });
    await expect(resolve("/blog/hello")).resolves.toEqual({
      kind: "entry",
      entryId: hello.id,
      collection: "posts",
    });
    await expect(resolve("/nothing")).resolves.toEqual({ kind: "not-found" });
    expect(await readReadingSettings((key) => settings.value(key))).toEqual({
      "reading.frontPage": "posts",
      "reading.postsPage": null,
      "reading.perPage": 10,
      "reading.discourageSearchEngines": false,
    });
  });

  it("show a chosen front page at /, redirect its own path, and show the posts page as the index", async () => {
    const home = await publish("pages", "Home");
    const blog = await publish("pages", "Blog");
    await settings.update({ "reading.frontPage": home.id, "reading.postsPage": blog.id }, system);
    await expect(resolve("/")).resolves.toEqual({
      kind: "front-page",
      shows: "page",
      entryId: home.id,
      collection: "pages",
    });
    await expect(resolve("/home")).resolves.toEqual({ kind: "redirect", location: "/" });
    await expect(resolve("/blog")).resolves.toEqual({
      kind: "index-page",
      entryId: blog.id,
      collection: "pages",
    });
  });

  it("fall back to the posts' index when the front page is not served", async () => {
    const home = await publish("pages", "Home");
    await settings.update({ "reading.frontPage": home.id }, system);
    await entries.update("pages", home.id, { status: "draft" }, system);
    await expect(resolve("/")).resolves.toEqual({ kind: "front-page", shows: "index" });
    await entries.update("pages", home.id, { status: "published" }, system);
    await expect(resolve("/")).resolves.toMatchObject({ shows: "page" });
    await entries.trash("pages", home.id, system);
    await expect(resolve("/")).resolves.toEqual({ kind: "front-page", shows: "index" });
  });

  it("refuse the same page twice and ids that are not pages", async () => {
    const home = await publish("pages", "Home");
    const post = await publish("posts", "Hello");
    expect(
      await issuesOf({ "reading.frontPage": home.id, "reading.postsPage": home.id }),
    ).toMatchObject([{ path: ["reading.postsPage"], message: expect.stringMatching(/different/) }]);
    expect(await issuesOf({ "reading.frontPage": post.id })).toEqual([
      {
        path: ["reading.frontPage"],
        message: `"${post.id}" is not an entry of a collection that can be the front page`,
      },
    ]);
    expect(await issuesOf({ "reading.frontPage": "nope" })).toMatchObject([
      { path: ["reading.frontPage"] },
    ]);
    // Nothing was stored.
    expect(await settings.value("reading.frontPage")).toBe("posts");
    // The rule reads the stored value of the setting not being changed.
    await settings.update({ "reading.frontPage": home.id }, system);
    expect(await issuesOf({ "reading.postsPage": home.id })).toMatchObject([
      { path: ["reading.postsPage"] },
    ]);
  });

  it("keep a posts page while the front page shows the posts, serving it as a normal page", async () => {
    const home = await publish("pages", "Home");
    const blog = await publish("pages", "Blog");
    // Set first, with the posts at /: stored and ignored.
    await settings.update({ "reading.postsPage": blog.id }, system);
    expect(await settings.value("reading.postsPage")).toBe(blog.id);
    await expect(resolve("/")).resolves.toEqual({ kind: "front-page", shows: "index" });
    await expect(resolve("/blog")).resolves.toEqual({
      kind: "entry",
      entryId: blog.id,
      collection: "pages",
    });
    // Switching the front page to a page needs no other change.
    await settings.update({ "reading.frontPage": home.id }, system);
    await expect(resolve("/blog")).resolves.toEqual({
      kind: "index-page",
      entryId: blog.id,
      collection: "pages",
    });
    // And back.
    await settings.update({ "reading.frontPage": "posts" }, system);
    await expect(resolve("/blog")).resolves.toMatchObject({ kind: "entry" });
  });

  it("notice a combination of cms.config.ts that is not applied", async () => {
    const blog = await publish("pages", "Blog");
    const post = await publish("posts", "Hello");
    const locked = createSettingsService({
      database: test.database,
      settings: createSettingsRegistry({
        locked: { "reading.frontPage": blog.id, "reading.postsPage": blog.id },
      }),
      env: {},
    });
    const reading = await readReadingSettings((key) => locked.value(key));
    await expect(resolvePublicPath(session(), "/blog", reading, registry)).resolves.toEqual({
      kind: "redirect",
      location: "/",
    });
    const isLocked = (key: string) => key.startsWith("reading.");
    expect(await readingNotices(session(), reading, isLocked, registry)).toEqual([
      {
        code: "reading_not_applied",
        subject: "reading.postsPage",
        message:
          "The front page and the posts page must be different pages: the posts page set in cms.config.ts is not applied",
      },
    ]);
    const notPage = { "reading.frontPage": post.id, "reading.postsPage": null };
    expect(await readingNotices(session(), notPage, isLocked, registry)).toMatchObject([
      { subject: "reading.frontPage", message: expect.stringMatching(/can be the front page/) },
    ]);
    expect(await readingNotices(session(), notPage, () => false, registry)).toEqual([]);
  });

  it("clear the setting when its page is deleted for good, after confirmation", async () => {
    const home = await publish("pages", "Home");
    const blog = await publish("pages", "Blog");
    await settings.update({ "reading.frontPage": home.id, "reading.postsPage": blog.id }, system);
    await entries.trash("pages", home.id, system);
    const refused = await entries
      .deletePermanently("pages", home.id, system)
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(MigrationError);
    expect(refused).toMatchObject({
      code: "migration_needs_confirmation",
      result: { reading: ["reading.frontPage"] },
    });
    expect(await settings.value("reading.frontPage")).toBe(home.id);

    await entries.deletePermanently("pages", home.id, { ...system, confirm: true });
    expect(await settings.value("reading.frontPage")).toBe("posts");
    expect(await settings.value("reading.postsPage")).toBe(blog.id);
    // A page that is neither deletes without confirmation.
    const other = await publish("pages", "Other");
    await entries.trash("pages", other.id, system);
    await entries.deletePermanently("pages", other.id, system);
  });

  describe("redirects from the slug history", () => {
    const rename = (collection: string, id: string, slug: string) =>
      entries.update(collection, id, { slug }, system);

    it("send an old path to the current one, a chain in one step", async () => {
      const hello = await publish("posts", "Hello");
      await rename("posts", hello.id, "hi");
      await rename("posts", hello.id, "greetings");
      for (const old of ["/blog/hello", "/blog/hi"]) {
        await expect(resolve(old)).resolves.toEqual({
          kind: "redirect",
          location: "/blog/greetings",
        });
      }
    });

    it("never loop on a cycle, and let a current route win", async () => {
      const hello = await publish("posts", "Hello");
      await rename("posts", hello.id, "hi");
      await rename("posts", hello.id, "hello");
      await expect(resolve("/blog/hello")).resolves.toMatchObject({ kind: "entry" });
      await expect(resolve("/blog/hi")).resolves.toEqual({
        kind: "redirect",
        location: "/blog/hello",
      });
      // Another entry takes the old path: its own route wins.
      await rename("posts", hello.id, "hey");
      const other = await entries.create(
        "posts",
        { values: { title: "Other" }, slug: "hi", status: "published" },
        system,
      );
      await expect(resolve("/blog/hi")).resolves.toEqual({
        kind: "entry",
        entryId: other.id,
        collection: "posts",
      });
    });

    it("answer 404 for a trashed or unpublished holder", async () => {
      const hello = await publish("posts", "Hello");
      await rename("posts", hello.id, "hi");
      await entries.update("posts", hello.id, { status: "draft" }, system);
      await expect(resolve("/blog/hello")).resolves.toEqual({ kind: "not-found" });
      await entries.update("posts", hello.id, { status: "published" }, system);
      await entries.trash("posts", hello.id, system);
      await expect(resolve("/blog/hello")).resolves.toEqual({ kind: "not-found" });
    });

    it("send the front page's old path straight to /", async () => {
      const home = await publish("pages", "Home");
      await settings.update({ "reading.frontPage": home.id }, system);
      await rename("pages", home.id, "start");
      await expect(resolve("/home")).resolves.toEqual({ kind: "redirect", location: "/" });
      await expect(resolve("/start")).resolves.toEqual({ kind: "redirect", location: "/" });
    });
  });

  it("go by the frontPage role, not by a collection's slug (ADR 0046)", async () => {
    await registry.collections.create(
      {
        slug: "landings",
        labels: { singular: "Landing", plural: "Landings" },
        fields: [title],
        routing: { pattern: "/l/:slug" },
        frontPage: true,
      },
      system,
    );
    const launch = await publish("landings", "Launch");
    const hello = await publish("posts", "Hello");
    await settings.update({ "reading.frontPage": launch.id }, system);
    await expect(resolve("/")).resolves.toEqual({
      kind: "front-page",
      shows: "page",
      entryId: launch.id,
      collection: "landings",
    });
    expect(registry.templatesOf("landings")).toBe("single");
    expect(registry.templatesOf("pages")).toBe("page");
    // The index is not a front page: it has no frontPage role.
    expect(await issuesOf({ "reading.postsPage": hello.id })).toMatchObject([
      { path: ["reading.postsPage"], message: expect.stringMatching(/can be the front page/) },
    ]);
  });

  it("checks nothing when other settings change", async () => {
    await settings.update({ siteName: "Shop" }, system);
    expect(await settings.value("siteName")).toBe("Shop");
  });
});
