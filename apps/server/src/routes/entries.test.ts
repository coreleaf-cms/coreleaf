import type {
  EntryCountsResponse,
  EntryResponse,
  RecentEntriesResponse,
  SiteResponse,
} from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import {
  anonymous,
  bootTestServer,
  type Client,
  errorOf,
  signInAdmin,
  signInAs,
} from "../test-helpers.ts";

const POSTS = "/api/collections/posts/entries";
type Page<T> = { items: T[]; total: number; limit: number; offset: number };

async function setup() {
  const server = await bootTestServer();
  return { server, admin: await signInAdmin(server) };
}

const create = (client: Client, body: unknown, path = POSTS) =>
  client.post<EntryResponse>(path, body);

describe("entry routes", () => {
  it("creates, reads, updates and lists entries, with the author's public profile", async () => {
    const { server, admin } = await setup();
    const created = await create(admin, { values: { title: "Hello world" } });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      collection: "posts",
      slug: "hello-world",
      status: "draft",
      version: 1,
      author: { id: admin.userId, name: expect.any(String) },
      values: { title: "Hello world" },
    });
    expect(JSON.stringify(created.body)).not.toContain("@example.com");

    const id = created.body.id;
    const changed = await admin.patch<EntryResponse>(`${POSTS}/${id}`, {
      values: { excerpt: "Short" },
      expectedVersion: 1,
    });
    expect(changed.status).toBe(200);
    expect(changed.body.version).toBe(2);

    const stale = await admin.patch(`${POSTS}/${id}`, {
      values: { title: "X" },
      expectedVersion: 1,
    });
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe("conflict");

    expect((await admin.get<EntryResponse>(`${POSTS}/${id}`)).body.values).toMatchObject({
      title: "Hello world",
      excerpt: "Short",
    });
    const page = await admin.get<Page<EntryResponse>>(`${POSTS}?status=draft,review`);
    expect(page.body).toMatchObject({ total: 1, limit: 20, offset: 0 });
    expect(page.body.items[0]?.id).toBe(id);
    expect(server.routes.describe(server.registry).length).toBeGreaterThan(0);
  });

  it("changes the status, trashes, restores and deletes", async () => {
    const { server, admin } = await setup();
    const { body: post } = await create(admin, { values: { title: "Launch" } });
    const one = `${POSTS}/${post.id}`;

    const published = await admin.post<EntryResponse>(`${one}/status`, { status: "published" });
    expect(published.body).toMatchObject({ status: "published", publishedAt: expect.any(String) });
    expect((await anonymous(server).get(one)).status).toBe(200);

    const trashed = await admin.post<EntryResponse>(`${one}/trash`);
    expect(trashed.body.deletedAt).not.toBeNull();
    const restored = await admin.post<EntryResponse>(`${one}/restore`);
    expect(restored.body).toMatchObject({ deletedAt: null, status: "draft" });

    const deleted = await admin.delete(one);
    expect(deleted.status).toBe(204);
    expect(errorOf(await admin.get(one)).code).toBe("not_found");
  });

  it("asks to confirm deleting the front page for good, and clears the setting", async () => {
    const { admin } = await setup();
    const pages = "/api/collections/pages/entries";
    const { body: home } = await create(
      admin,
      { values: { title: "Home" }, status: "published" },
      pages,
    );
    await admin.put("/api/settings", { values: { "reading.frontPage": home.id } });
    const one = `${pages}/${home.id}`;
    await admin.post(`${one}/trash`);

    const refused = await admin.delete(one);
    expect(refused.status).toBe(409);
    expect(errorOf(refused)).toMatchObject({
      code: "migration_needs_confirmation",
      details: { reading: ["reading.frontPage"], menus: [] },
    });
    expect((await admin.delete(`${one}?confirm=true`)).status).toBe(204);
    const listed = await admin.get<{ settings: { key: string; value: unknown }[] }>(
      "/api/settings",
    );
    expect(listed.body.settings.find((s) => s.key === "reading.frontPage")?.value).toBe("posts");
  });

  it("lists and restores revisions", async () => {
    const { admin } = await setup();
    const { body: post } = await create(admin, { values: { title: "First" } });
    const one = `${POSTS}/${post.id}`;
    await admin.patch(one, { values: { title: "Second" } });
    const revisions = await admin.get<Page<{ id: string; author: { id: string } | null }>>(
      `${one}/revisions?limit=1`,
    );
    expect(revisions.body).toMatchObject({ total: 2, limit: 1 });
    expect(revisions.body.items).toHaveLength(1);
    expect(revisions.body.items[0]?.author?.id).toBe(admin.userId);

    const all = await admin.get<Page<{ id: string; data: { values?: { title?: string } } }>>(
      `${one}/revisions`,
    );
    const first = all.body.items.find((r) => r.data.values?.title === "First");
    expect(first).toBeDefined();
    const back = await admin.post<EntryResponse>(`${one}/revisions/${first?.id}/restore`);
    expect(back.body.values).toMatchObject({ title: "First" });
  });

  it("shows anonymous visitors only published entries", async () => {
    const { server, admin } = await setup();
    const { body: draft } = await create(admin, { values: { title: "Draft" } });
    const { body: live } = await create(admin, { values: { title: "Live" }, status: "published" });
    const visitor = anonymous(server);
    const page = await visitor.get<Page<EntryResponse>>(POSTS);
    expect(page.body.items.map((e) => e.id)).toEqual([live.id]);
    expect((await visitor.get(`${POSTS}/${draft.id}`)).status).toBe(404);
    expect(errorOf(await visitor.post(POSTS, { values: { title: "X" } })).code).toBe(
      "unauthenticated",
    );
  });

  it("gives each entry its route: planned until published, then served", async () => {
    const { admin } = await setup();
    const { body: draft } = await create(admin, { values: { title: "Hello world" } });
    expect(draft.route).toEqual({ path: "/hello-world", live: false });
    const published = await admin.post<EntryResponse>(`${POSTS}/${draft.id}/status`, {
      status: "published",
    });
    expect(published.body.route).toEqual({ path: "/hello-world", live: true });
    const page = await admin.get<Page<EntryResponse>>(POSTS);
    expect(page.body.items[0]?.route).toEqual({ path: "/hello-world", live: true });
    const { body: about } = await create(
      admin,
      { values: { title: "About" } },
      "/api/collections/pages/entries",
    );
    expect(about.route).toEqual({ path: "/about", live: false });
  });

  it("counts in the page's total only what the user can see", async () => {
    const { server, admin } = await setup();
    const contributor = await signInAs(server, "contributor");
    await create(admin, { values: { title: "Admin's draft" } });
    await create(admin, { values: { title: "Admin's post" }, status: "published" });
    await create(contributor, { values: { title: "Mine" } });
    const total = async (client: Client) =>
      (await client.get<Page<EntryResponse>>(`${POSTS}?limit=1`)).body.total;
    expect(await total(admin)).toBe(3);
    // Their own draft and the published post; never the admin's draft.
    expect(await total(contributor)).toBe(2);
    expect(await total(anonymous(server))).toBe(1);
  });

  it("counts by status and lists the last edited across collections, as each user may see them", async () => {
    const { server, admin } = await setup();
    const contributor = await signInAs(server, "contributor");
    const { body: draft } = await create(admin, { values: { title: "Admin's draft" } });
    const { body: post } = await create(admin, {
      values: { title: "Admin's post" },
      status: "published",
    });
    const { body: mine } = await create(contributor, { values: { title: "Mine" } });
    const { body: trashed } = await create(admin, { values: { title: "Gone" } });
    expect((await admin.delete(`${POSTS}/${trashed.id}`)).status).toBe(204);

    const counts = async (client: Client) =>
      (await client.get<EntryCountsResponse>("/api/entries/counts")).body.items
        .filter((row) => row.collection === "posts")
        .map((row) => `${row.status}:${row.count}`)
        .sort();
    // Never the trash; a contributor reads their own draft, never the admin's.
    expect(await counts(admin)).toEqual(["draft:2", "published:1"]);
    expect(await counts(contributor)).toEqual(["draft:1", "published:1"]);

    const recent = async (client: Client, query = "") => {
      const response = await client.get<RecentEntriesResponse>(`/api/entries/recent${query}`);
      return response.body.items
        .filter((item) => item.collection === "posts")
        .map((item) => item.entry.id);
    };
    expect(await recent(admin)).toEqual([mine.id, post.id, draft.id]);
    expect(await recent(contributor)).toEqual([mine.id, post.id]);
    // With its author's public profile, as the entry routes answer it.
    const [first] = (await admin.get<RecentEntriesResponse>("/api/entries/recent?limit=1")).body
      .items;
    expect(first?.entry.author).toMatchObject({ name: expect.any(String) });

    // A capped limit; signed-in only.
    expect((await admin.get("/api/entries/recent?limit=51")).status).toBe(400);
    expect((await admin.get("/api/entries/recent?limit=0")).status).toBe(400);
    expect((await anonymous(server).get("/api/entries/counts")).status).toBe(401);
    expect((await anonymous(server).get("/api/entries/recent")).status).toBe(401);
  });

  it("enforces the role's capabilities", async () => {
    const { server, admin } = await setup();
    const contributor = await signInAs(server, "contributor");
    const { body: own } = await create(contributor, { values: { title: "Mine" } });
    const publish = await contributor.post(`${POSTS}/${own.id}/status`, { status: "published" });
    expect(publish.status).toBe(403);
    expect(errorOf(publish).code).toBe("forbidden");
    // Others' drafts are invisible (404); their published entries are read-only (403).
    const { body: draft } = await create(admin, { values: { title: "Admin's draft" } });
    expect((await contributor.get(`${POSTS}/${draft.id}`)).status).toBe(404);
    const { body: others } = await create(admin, {
      values: { title: "Admin's" },
      status: "published",
    });
    expect(
      (await contributor.patch(`${POSTS}/${others.id}`, { values: { title: "X" } })).status,
    ).toBe(403);
  });

  it("validates input and unknown collections", async () => {
    const { admin } = await setup();
    const invalid = await admin.post(POSTS, { values: { title: 3 } });
    expect(invalid.status).toBe(400);
    expect(errorOf(invalid).issues?.length).toBeGreaterThan(0);
    expect((await admin.post(POSTS, { nope: 1 })).status).toBe(400);
    expect((await admin.get(`${POSTS}?limit=101`)).status).toBe(400);
    expect((await admin.get(`${POSTS}?status=gone`)).status).toBe(400);
    const missing = await admin.get("/api/collections/unknown/entries");
    expect(missing.status).toBe(404);
    expect(errorOf(missing).code).toBe("not_found");
  });

  it("filters top-level entries and orders them", async () => {
    const { admin } = await setup();
    const pages = "/api/collections/pages/entries";
    const { body: parent } = await create(admin, { values: { title: "About" } }, pages);
    await create(admin, { values: { title: "Team" }, parent: parent.id }, pages);
    const top = await admin.get<Page<EntryResponse>>(`${pages}?parent=none`);
    expect(top.body.items.map((e) => e.slug)).toEqual(["about"]);
    const children = await admin.get<Page<EntryResponse>>(`${pages}?parent=${parent.id}`);
    expect(children.body.items.map((e) => e.slug)).toEqual(["team"]);
    const ordered = await admin.get<Page<EntryResponse>>(`${pages}?orderBy=slug&direction=asc`);
    expect(ordered.body.items.map((e) => e.slug)).toEqual(["about", "team"]);
  });

  it("searches the slug and the title, ignoring case and accents, with wildcards as text", async () => {
    const { admin } = await setup();
    await create(admin, { values: { title: "Sea VIEW flat" } });
    await create(admin, { values: { title: "Prices up 100%" }, slug: "news" });
    await create(admin, { values: { title: "La receta de José" }, slug: "receta" });
    const search = async (q: string) =>
      (await admin.get<Page<EntryResponse>>(`${POSTS}?q=${encodeURIComponent(q)}`)).body.items
        .map((e) => e.slug)
        .sort();
    expect(await search("sea view")).toEqual(["sea-view-flat"]);
    expect(await search("NEWS")).toEqual(["news"]);
    expect(await search("0%")).toEqual(["news"]);
    expect(await search("_")).toEqual([]);
    expect(await search("jose")).toEqual(["receta"]);
    expect(await search("JOSÉ")).toEqual(["receta"]);
    expect(await search("  ")).toEqual(["news", "receta", "sea-view-flat"]);
  });

  it("names a stale version in the conflict's details", async () => {
    const { admin } = await setup();
    const { body: post } = await create(admin, { values: { title: "Draft" } });
    await admin.patch(`${POSTS}/${post.id}`, { values: { title: "Theirs" }, expectedVersion: 1 });
    const stale = await admin.patch(`${POSTS}/${post.id}`, {
      values: { title: "Mine" },
      expectedVersion: 1,
    });
    expect(stale.status).toBe(409);
    expect(errorOf(stale).details).toEqual({ reason: "stale_version", currentVersion: 2 });
  });

  it("moves pages only through move, confirming changed addresses", async () => {
    const { admin } = await setup();
    const pages = "/api/collections/pages/entries";
    const page = async (title: string, parent?: string) =>
      (
        await create(
          admin,
          { values: { title }, status: "published", ...(parent && { parent }) },
          pages,
        )
      ).body;
    const about = await page("About");
    const team = await page("Team", about.id);
    const company = await page("Company");

    const patched = await admin.patch(`${pages}/${team.id}`, { parent: company.id });
    expect(patched.status).toBe(400);
    expect(errorOf(patched).issues?.[0]).toMatchObject({ path: ["body", "parent"] });
    expect(errorOf(patched).message).toMatch(/only by moving the entry/);

    const body = { parentId: company.id, expectedVersion: team.version };
    const asked = await admin.post(`${pages}/${team.id}/move`, body);
    expect(asked.status).toBe(409);
    expect(errorOf(asked)).toMatchObject({
      code: "migration_needs_confirmation",
      details: { routes: { changed: 1, changes: [{ from: "/about/team", to: "/company/team" }] } },
    });
    const moved = await admin.post<EntryResponse>(`${pages}/${team.id}/move?confirm=true`, body);
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ parent: company.id, position: 0 });
  });
});

describe("site route", () => {
  it("gives any signed-in user the site's name, URL and language", async () => {
    const { server, admin } = await setup();
    const contributor = await signInAs(server, "contributor");
    const site = await contributor.get<SiteResponse>("/api/site");
    expect(site.status).toBe(200);
    expect(site.body).toEqual({ name: null, url: expect.any(String), locale: "en" });
    expect(site.body.url).not.toMatch(/\/$/);
    expect((await admin.put("/api/settings", { values: { siteName: "Shop" } })).status).toBe(200);
    expect((await contributor.get<SiteResponse>("/api/site")).body.name).toBe("Shop");
    expect((await anonymous(server).get("/api/site")).status).toBe(401);
  });
});
