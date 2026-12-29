// Phase 1 exit criterion: collections and entries are created through the
// API alone, on SQLite and on Postgres, with the real pages of task 0 as
// content. Only HTTP is used, except to read the stored URLs, which the API
// does not expose until the render engine (phase 3).
import { findRoute, sessionOf, slugHistory } from "@coreleaf/db";
import { createTestDatabaseUrl, testDialects } from "@coreleaf/db/testing";
import {
  blogPost,
  createFixtureRegistry,
  eventHotels,
  landingHome,
  shopContact,
  syntheticRichText,
} from "@coreleaf/schema/fixtures";
import { afterEach, describe, expect, it } from "vitest";
import {
  type ApiResponse,
  anonymous,
  bootTestServer,
  type Client,
  changeDefinition,
  errorOf,
  signInAdmin,
  signInAs,
  testFolder,
} from "./test-helpers.ts";

type Entry = {
  id: string;
  slug: string;
  status: string;
  version: number;
  values: Record<string, unknown> & { body?: unknown; excerpt?: unknown };
  terms: Record<string, string[]>;
  author: { id: string; name: string } | null;
};
type Page<T> = { items: T[]; total: number; limit: number; offset: number };

/** The blog post fixture without its placeholder image id, for entries that upload none. */
const blogText = Object.fromEntries(
  Object.entries(blogPost).filter(([key]) => key !== "featuredImage"),
);

/**
 * A fixture with its images pointing at an uploaded media item: its own ids are
 * placeholders, and images inside rich text are checked references (ADR 0022).
 */
function withImages<T>(value: T, media: string): T {
  if (Array.isArray(value)) return value.map((item) => withImages(item, media)) as T;
  if (value === null || typeof value !== "object") return value;
  const out = Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, withImages(item, media)]),
  ) as { type?: unknown; attrs?: object };
  if (out.type === "image") out.attrs = { ...out.attrs, media };
  return out as T;
}

/** A valid 1×1 PNG, without metadata. */
const PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
);

const events = {
  slug: "events",
  labels: { singular: "Event", plural: "Events" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "venue", label: "Venue", type: "text" },
    {
      name: "kind",
      label: "Kind",
      type: "select",
      options: [
        { value: "talk", label: "Talk" },
        { value: "workshop", label: "Workshop" },
      ],
    },
    { name: "speaker", label: "Speaker", type: "relation", to: "posts" },
    { name: "poster", label: "Poster", type: "media", accept: ["image/*"] },
    {
      name: "schedule",
      label: "Schedule",
      type: "group",
      multiple: true,
      fields: [{ name: "time", label: "Time", type: "text", required: true }],
    },
  ],
  supports: { taxonomies: ["topics"] },
};

const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0)) await dispose();
});

describe.each(testDialects())("the API end to end on %s", (dialect) => {
  async function boot() {
    const database = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(database.dispose);
    // The fixtures use more nodes than the base ones, as plugins will (phase 4).
    const server = await bootTestServer(
      { CMS_DATABASE_URL: database.url },
      { content: createFixtureRegistry() },
    );
    return { server, admin: await signInAdmin(server) };
  }

  const create = (client: Client, collection: string, body: unknown) =>
    client.post<Entry>(`/api/collections/${collection}/entries`, body);
  const upload = (client: Client, filename: string) =>
    client.request<{ id: string; url: string }>(
      "POST",
      `/api/media?filename=${filename}&alt=Cover`,
      PNG,
      { "content-type": "image/png" },
    );

  it("builds a site through the API with real content", async () => {
    const { server, admin } = await boot();
    expect((await anonymous(server).get("/api/health")).body).toEqual({ status: "ok" });

    // Users: an editor and a contributor, created by the admin.
    const createdEditor = await admin.post<{ id: string }>("/api/users", {
      name: "Eda",
      email: "eda@example.com",
      role: "editor",
      password: "an editor password",
    });
    expect(createdEditor.status).toBe(201);

    // Structure: a taxonomy, a singleton and a collection created at runtime.
    expect(
      (
        await changeDefinition(admin, "POST", "/api/schema/taxonomies", {
          slug: "topics",
          labels: { singular: "Topic", plural: "Topics" },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await changeDefinition(admin, "POST", "/api/schema/singletons", {
          slug: "contact",
          label: "Contact",
          fields: [
            { name: "email", label: "Email", type: "text", required: true },
            { name: "phone", label: "Phone", type: "text" },
          ],
        })
      ).status,
    ).toBe(201);
    expect((await changeDefinition(admin, "POST", "/api/schema/collections", events)).status).toBe(
      201,
    );

    // Media and terms.
    const cover = await upload(admin, "cover.png");
    expect(cover.status).toBe(201);
    const wordpress = await admin.post<{ id: string }>("/api/taxonomies/categories/terms", {
      name: "WordPress",
    });
    const talks = await admin.post<{ id: string }>("/api/taxonomies/topics/terms", {
      name: "Talks",
    });
    expect([wordpress.status, talks.status]).toEqual([201, 201]);

    // Real pages (task 0) as the content of pages and posts, written by an editor.
    const editor = await signInAs(server, "editor", "Editor");
    const pages = [];
    for (const fixture of [landingHome, shopContact, eventHotels]) {
      const values = withImages(fixture, cover.body.id);
      const res = await create(editor, "pages", { values, status: "published" });
      expect(res.status).toBe(201);
      expect(res.body.values.body).toEqual(values.body);
      pages.push(res.body);
    }
    const post = await create(editor, "posts", {
      values: { ...withImages(blogPost, cover.body.id), featuredImage: cover.body.id },
      terms: { categories: [wordpress.body.id] },
    });
    expect(post.status).toBe(201);
    expect(post.body.status).toBe("draft");
    const synthetic = await create(editor, "posts", {
      values: withImages(syntheticRichText, cover.body.id),
      status: "published",
    });
    expect(synthetic.status).toBe(201);

    // Drafts are private: anonymous visitors only see what is published.
    const visible = await anonymous(server).get<Page<Entry>>("/api/collections/posts/entries");
    expect(visible.body.items.map((e) => e.id)).toEqual([synthetic.body.id]);
    expect(
      (await anonymous(server).get(`/api/collections/posts/entries/${post.body.id}`)).status,
    ).toBe(404);

    // Publishing, then an update with the version the editor read.
    const published = await editor.post<Entry>(
      `/api/collections/posts/entries/${post.body.id}/status`,
      { status: "published", expectedVersion: post.body.version },
    );
    expect(published.status).toBe(200);
    const updated = await editor.patch<Entry>(`/api/collections/posts/entries/${post.body.id}`, {
      values: { excerpt: "Famous sites built with WordPress." },
      expectedVersion: published.body.version,
    });
    expect(updated.status).toBe(200);
    expect(updated.body.values.body).toEqual(withImages(blogPost, cover.body.id).body);
    const stale = await editor.patch(`/api/collections/posts/entries/${post.body.id}`, {
      values: { excerpt: "Too late" },
      expectedVersion: published.body.version,
    });
    expect(stale.status).toBe(409);

    // Revisions: the first version can be restored.
    const revisions = await editor.get<Page<{ id: string }>>(
      `/api/collections/posts/entries/${post.body.id}/revisions`,
    );
    expect(revisions.body.total).toBeGreaterThanOrEqual(2);
    const oldest = revisions.body.items.at(-1);
    const restored = await editor.post<Entry>(
      `/api/collections/posts/entries/${post.body.id}/revisions/${oldest?.id}/restore`,
    );
    expect(restored.status).toBe(200);
    expect(restored.body.values.excerpt).toBe(blogPost.excerpt);

    // Trash and back.
    const trashed = await editor.post<Entry>(
      `/api/collections/posts/entries/${synthetic.body.id}/trash`,
    );
    expect(trashed.status).toBe(200);
    expect(
      (await editor.get<Page<Entry>>("/api/collections/posts/entries?trashed=only")).body.total,
    ).toBe(1);
    expect(
      (await editor.post(`/api/collections/posts/entries/${synthetic.body.id}/restore`)).status,
    ).toBe(200);

    // Filters and pagination.
    const byTerm = await admin.get<Page<Entry>>(
      `/api/collections/posts/entries?term=${wordpress.body.id}`,
    );
    expect(byTerm.body.items.map((e) => e.id)).toEqual([post.body.id]);
    const byAuthor = await admin.get<Page<Entry>>(
      `/api/collections/pages/entries?author=${editor.userId}&status=published&limit=2`,
    );
    expect(byAuthor.body).toMatchObject({ total: 3, limit: 2, offset: 0 });
    expect(byAuthor.body.items).toHaveLength(2);
    expect((await admin.get("/api/collections/pages/entries?limit=101")).status).toBe(400);

    // An entry of the runtime collection, with every kind of reference.
    const event = await create(editor, "events", {
      values: {
        title: "WordPress at scale",
        venue: "Main hall",
        kind: "talk",
        speaker: post.body.id,
        poster: cover.body.id,
        schedule: [{ time: "10:00" }, { time: "15:00" }],
      },
      terms: { topics: [talks.body.id] },
      status: "published",
    });
    expect(event.status).toBe(201);
    expect(event.body.terms).toEqual({ topics: [talks.body.id] });

    // A definition change that keeps data: a new field.
    const withCapacity = {
      ...events,
      fields: [...events.fields, { name: "capacity", label: "Capacity", type: "number" }],
    };
    expect(
      (
        await changeDefinition(admin, "PUT", "/api/schema/collections/events", {
          definition: withCapacity,
        })
      ).status,
    ).toBe(200);
    const patched = await editor.patch<Entry>(`/api/collections/events/entries/${event.body.id}`, {
      values: { capacity: 120 },
    });
    expect(patched.body.values).toMatchObject({ venue: "Main hall", capacity: 120 });

    // The singleton.
    expect(
      (
        await admin.put("/api/singletons/contact", {
          values: { email: "hola@example.com", phone: "+34 600 000 000" },
        })
      ).status,
    ).toBe(200);
    const contact = await anonymous(server).get<{ values: Record<string, unknown> }>(
      "/api/singletons/contact",
    );
    expect(contact.body.values).toEqual({ email: "hola@example.com", phone: "+34 600 000 000" });

    // The structure goes to files, without drift and without content.
    const exported = await admin.post<{ written: string[] }>("/api/config/export");
    expect(exported.body.written).toEqual([
      "collections/events.json",
      "settings.json",
      "singletons/contact.json",
      "taxonomies/topics.json",
    ]);
    expect((await admin.get<{ drift: boolean }>("/api/config/status")).body.drift).toBe(false);
    expect(pages.map((p) => p.slug)).toEqual(["estudio", "contacto", "hotels"]);
  });

  it("refuses what the security decisions forbid", async () => {
    const { server, admin } = await boot();
    const contributor = await signInAs(server, "contributor", "Cora");

    // A contributor writes drafts but cannot publish.
    const inline = await upload(admin, "inline.png");
    const text = withImages(blogText, inline.body.id);
    const draft = await create(contributor, "posts", { values: text });
    expect(draft.status).toBe(201);
    const publish = await contributor.post(
      `/api/collections/posts/entries/${draft.body.id}/status`,
      { status: "published" },
    );
    expect(publish.status).toBe(403);
    expect((await create(contributor, "posts", { values: text, status: "published" })).status).toBe(
      403,
    );

    // Anonymous visitors cannot create anything.
    const anonymousCreate = await create(anonymous(server), "posts", { values: text });
    expect(anonymousCreate.status).toBe(401);
    expect(errorOf(anonymousCreate).code).toBe("unauthenticated");

    // A cookie-authenticated write without Origin is refused (CSRF, ADR 0017).
    expect(
      await admin.withoutOrigin("POST", "/api/collections/posts/entries", { values: text }),
    ).toBe(403);

    // Media in use cannot be deleted; the answer lists who uses it.
    const cover = await upload(admin, "cover.png");
    const post = await create(admin, "posts", {
      values: { ...withImages(blogPost, cover.body.id), featuredImage: cover.body.id },
    });
    const inUse = await admin.delete(`/api/media/${cover.body.id}`);
    expect(inUse.status).toBe(409);
    expect(errorOf(inUse).details).toEqual({
      references: {
        entries: [
          {
            id: post.body.id,
            collection: "posts",
            title: post.body.values["title"],
            status: "draft",
            trashed: false,
          },
        ],
        singletons: [],
        settings: [],
      },
    });

    // A destructive definition change shows its plan and needs confirm.
    await changeDefinition(admin, "POST", "/api/schema/taxonomies", {
      slug: "topics",
      labels: { singular: "Topic", plural: "Topics" },
    });
    expect((await changeDefinition(admin, "POST", "/api/schema/collections", events)).status).toBe(
      201,
    );
    await create(admin, "events", { values: { title: "Launch", venue: "Rooftop" } });
    const withoutVenue = { ...events, fields: events.fields.filter((f) => f.name !== "venue") };
    const refused = await changeDefinition(admin, "PUT", "/api/schema/collections/events", {
      definition: withoutVenue,
    });
    expect(refused.status).toBe(409);
    expect(errorOf(refused)).toMatchObject({
      code: "migration_needs_confirmation",
      details: { status: "needsConfirmation", preview: { destructive: true } },
    });
    const confirmed = await changeDefinition(admin, "PUT", "/api/schema/collections/events", {
      definition: withoutVenue,
      confirm: true,
    });
    expect(confirmed.status).toBe(200);
    const after = await admin.get<Page<Entry>>("/api/collections/events/entries");
    expect(after.body.items[0]?.values).not.toHaveProperty("venue");
  });

  it("locates every issue of the services in the request (ADR 0017)", async () => {
    // The test client also checks every error response of every test for a location.
    const { admin } = await boot();
    const issuePaths = (res: ApiResponse) => errorOf(res).issues?.map((issue) => issue.path);

    const unknownField = await create(admin, "posts", { values: { nope: 1 } });
    expect(unknownField.status).toBe(400);
    // Zod reports unknown keys on the object that holds them.
    expect(errorOf(unknownField).issues).toEqual([
      {
        path: ["body", "values"],
        message: expect.stringMatching(/nope/),
        code: "unrecognized_keys",
        params: { keys: ["nope"] },
      },
    ]);

    // A slug in use is a conflict, located on the field that holds it.
    expect((await create(admin, "posts", { slug: "taken", values: { title: "A" } })).status).toBe(
      201,
    );
    const taken = await create(admin, "posts", { slug: "taken", values: { title: "B" } });
    expect(taken.status).toBe(409);
    expect(errorOf(taken)).toMatchObject({
      code: "conflict",
      issues: [{ path: ["body", "slug"], code: "slug_taken" }],
    });

    const badLocale = await admin.get("/api/collections/posts/entries?locale=not_a_locale");
    expect(badLocale.status).toBe(400);
    expect(issuePaths(badLocale)).toEqual([["query", "locale"]]);

    const untyped = await admin.request("POST", "/api/media?filename=cover.png", PNG);
    expect(untyped.status).toBe(400);
    expect(issuePaths(untyped)).toEqual([["header", "content-type"]]);

    const mislabeled = await admin.request("POST", "/api/media?filename=cover.jpg", PNG, {
      "content-type": "image/jpeg",
    });
    expect(mislabeled.status).toBe(400);
    expect(issuePaths(mislabeled)).toEqual([["body"]]);
  });

  it("keeps URLs unique and remembers the old ones", async () => {
    const { server, admin } = await boot();
    const session = sessionOf(server.database);
    const routeAt = async (path: string) => {
      const route = await findRoute(session, "en", path);
      return route?.kind === "entry" ? route.entryId : undefined;
    };

    // A page and a post with the same title: the post gets a free URL.
    const image = await upload(admin, "hotel.png");
    const hotels = withImages(eventHotels, image.body.id);
    const page = await create(admin, "pages", { values: hotels, status: "published" });
    const post = await create(admin, "posts", {
      values: { title: hotels.title, body: hotels.body },
      status: "published",
    });
    expect(page.body.slug).toBe("hotels");
    expect(post.body.slug).toBe("hotels-2");
    expect(await routeAt("/hotels")).toBe(page.body.id);
    expect(await routeAt("/hotels-2")).toBe(post.body.id);

    // A new slug for a published page: the old path stays in the history.
    const contact = await create(admin, "pages", { values: shopContact, status: "published" });
    const renamed = await admin.patch<Entry>(`/api/collections/pages/entries/${contact.body.id}`, {
      slug: "contact",
    });
    expect(renamed.body.slug).toBe("contact");
    expect(await routeAt("/contact")).toBe(contact.body.id);
    expect(await findRoute(session, "en", "/contacto")).toBeNull();
    expect(await slugHistory(session, { type: "entry", id: contact.body.id })).toEqual([
      expect.objectContaining({ slug: "contacto", path: "/contacto" }),
    ]);
  });
});
