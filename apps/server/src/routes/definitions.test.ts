import { DefinitionInUseDetailsSchema } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import {
  anonymous,
  bootTestServer,
  changeDefinition,
  errorOf,
  signInAdmin,
  signInAs,
} from "../test-helpers.ts";

const events = {
  slug: "events",
  labels: { singular: "Event", plural: "Events" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "venue", label: "Venue", type: "text" },
  ],
};
type Page<T> = { items: T[]; total: number };
type Described = { definition: { slug: string }; source: string; owner: string | null };

async function setup() {
  const server = await bootTestServer();
  return { server, admin: await signInAdmin(server) };
}

describe("definition routes", () => {
  it("lists the code definitions and gates changes to collections:manage", async () => {
    const { server, admin } = await setup();
    const list = await admin.get<Page<Described>>("/api/schema/collections");
    // The bundled plugins declare them (ADR 0045).
    expect(list.body.items.map((d) => [d.definition.slug, d.source, d.owner])).toEqual([
      ["pages", "plugin", "@coreleaf/plugin-pages"],
      ["posts", "plugin", "@coreleaf/plugin-posts"],
    ]);
    expect((await admin.get<Described>("/api/schema/taxonomies/tags")).body).toMatchObject({
      source: "plugin",
      owner: "@coreleaf/plugin-posts",
    });
    expect((await anonymous(server).get("/api/schema/collections")).status).toBe(401);
    const editor = await signInAs(server, "editor");
    expect((await editor.get("/api/schema/collections")).status).toBe(200);
    const refused = await changeDefinition(editor, "POST", "/api/schema/collections", events);
    expect(refused.status).toBe(403);
    expect(errorOf(refused).details).toEqual({ capability: "collections:manage" });
  });

  it("creates a collection whose entry routes work at once", async () => {
    const { admin } = await setup();
    const created = await changeDefinition<{ status: string; definition: { slug: string } }>(
      admin,
      "POST",
      "/api/schema/collections",
      events,
    );
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: "applied", definition: { slug: "events" } });
    const entry = await admin.post("/api/collections/events/entries", {
      values: { title: "Launch party", venue: "Club" },
    });
    expect(entry.status).toBe(201);
    expect(
      (await changeDefinition(admin, "POST", "/api/schema/collections", { ...events, slug: "Bad" }))
        .status,
    ).toBe(400);
  });

  it("asks for confirmation before destructive changes, with the dry run", async () => {
    const { admin } = await setup();
    await changeDefinition(admin, "POST", "/api/schema/collections", events);
    await admin.post("/api/collections/events/entries", {
      values: { title: "Launch", venue: "Club" },
      status: "published",
    });
    const next = { ...events, fields: [events.fields[0]], routing: { pattern: "/e/:slug" } };
    const dry = await changeDefinition(admin, "PUT", "/api/schema/collections/events", {
      definition: next,
    });
    expect(dry.status).toBe(409);
    expect(errorOf(dry)).toMatchObject({
      code: "migration_needs_confirmation",
      details: {
        status: "needsConfirmation",
        preview: { destructive: true },
        routes: { changed: 1, suffixed: 0, conflicts: [] },
      },
    });
    const applied = await changeDefinition<{ status: string }>(
      admin,
      "PUT",
      "/api/schema/collections/events",
      {
        definition: next,
        confirm: true,
      },
    );
    expect(applied.status).toBe(200);
    expect(applied.body.status).toBe("applied");
    const unchanged = await changeDefinition<{ status: string }>(
      admin,
      "PUT",
      "/api/schema/collections/events",
      {
        definition: next,
      },
    );
    expect(unchanged.body.status).toBe("unchanged");
  });

  it("renames fields through the API, keeping their data", async () => {
    const { admin } = await setup();
    await changeDefinition(admin, "POST", "/api/schema/collections", events);
    const { body: entry } = await admin.post<{ id: string }>("/api/collections/events/entries", {
      values: { title: "Launch", venue: "Club" },
    });
    const renamed = {
      ...events,
      fields: [events.fields[0], { name: "place", label: "Place", type: "text" }],
    };
    const result = await changeDefinition(admin, "PUT", "/api/schema/collections/events", {
      definition: renamed,
      renames: [{ from: "venue", to: "place" }],
      confirm: true,
    });
    expect(result.status).toBe(200);
    const read = await admin.get<{ values: Record<string, unknown> }>(
      `/api/collections/events/entries/${entry.id}`,
    );
    expect(read.body.values).toMatchObject({ title: "Launch", place: "Club" });
  });

  describe("plan, then apply (phase 2 task 9, D1)", () => {
    const withYear = {
      ...events,
      fields: [...events.fields, { name: "year", label: "Year", type: "number" }],
    };
    type Change = { status: string; planHash: string; result: unknown; definition: unknown };

    it("plans without changing anything, with the result that applying gives", async () => {
      const { admin } = await setup();
      await changeDefinition(admin, "POST", "/api/schema/collections", events);
      const dry = await admin.put<Change>("/api/schema/collections/events?dryRun=true", {
        definition: withYear,
      });
      expect(dry.status).toBe(200);
      expect(dry.body).toMatchObject({ status: "planned", planHash: expect.any(String) });
      const stored = await admin.get<Described & { definition: { fields: unknown[] } }>(
        "/api/schema/collections/events",
      );
      expect(stored.body.definition.fields).toHaveLength(2);

      const applied = await admin.put<Change>(
        `/api/schema/collections/events?expectedPlanHash=${dry.body.planHash}`,
        { definition: withYear },
      );
      expect(applied.body).toMatchObject({ status: "applied", planHash: dry.body.planHash });
      const steps = (result: unknown) => (result as { preview: { steps: unknown } }).preview.steps;
      expect(steps(applied.body.result)).toEqual(steps(dry.body.result));
    });

    it("refuses to apply a change that was not planned", async () => {
      const { admin } = await setup();
      const res = await admin.post("/api/schema/collections", events);
      expect(res.status).toBe(400);
      expect(errorOf(res).issues).toEqual([
        {
          code: "custom",
          path: ["query", "expectedPlanHash"],
          message: expect.stringContaining("dryRun=true"),
        },
      ]);
      const removal = await admin.delete("/api/schema/collections/posts?confirm=true");
      expect(removal.status).toBe(400);
    });

    it("refuses a stale plan with the new one in details", async () => {
      const { admin } = await setup();
      await changeDefinition(admin, "POST", "/api/schema/collections", events);
      await admin.post("/api/collections/events/entries", { values: { title: "A", venue: "X" } });
      const smaller = { ...events, fields: [events.fields[0]] };
      const dry = await admin.put<Change>("/api/schema/collections/events?dryRun=true", {
        definition: smaller,
      });
      // One more value would be lost than the dry run said.
      await admin.post("/api/collections/events/entries", { values: { title: "B", venue: "Y" } });
      const stale = await admin.put(
        `/api/schema/collections/events?expectedPlanHash=${dry.body.planHash}`,
        { definition: smaller, confirm: true },
      );
      expect(stale.status).toBe(409);
      const error = errorOf(stale);
      expect(error.code).toBe("plan_changed");
      expect(error.details).toMatchObject({
        status: "planChanged",
        planHash: expect.any(String),
        preview: { steps: [{ step: { op: "dropColumn" }, rows: 2 }] },
      });
      const fresh = (error.details as { planHash: string }).planHash;
      expect(fresh).not.toBe(dry.body.planHash);
      const applied = await admin.put<Change>(
        `/api/schema/collections/events?expectedPlanHash=${fresh}`,
        { definition: smaller, confirm: true },
      );
      expect(applied.body.status).toBe("applied");
    });

    it("refuses to remove a collection that others refer to, naming them", async () => {
      const { admin } = await setup();
      await changeDefinition(admin, "POST", "/api/schema/collections", events);
      await changeDefinition(admin, "POST", "/api/schema/collections", {
        slug: "tickets",
        labels: { singular: "Ticket", plural: "Tickets" },
        fields: [{ name: "event", label: "Event", type: "relation", to: "events" }],
      });
      const refused = await admin.delete("/api/schema/collections/events?dryRun=true");
      expect(refused.status).toBe(409);
      const error = errorOf(refused);
      expect(error.code).toBe("conflict");
      expect(DefinitionInUseDetailsSchema.parse(error.details)).toEqual({
        reason: "in_use",
        dependents: [{ kind: "collection", slug: "tickets", field: "event" }],
      });
    });

    it("lets one of two applies of the same plan win", async () => {
      const { admin } = await setup();
      await changeDefinition(admin, "POST", "/api/schema/collections", events);
      const dry = await admin.put<Change>("/api/schema/collections/events?dryRun=true", {
        definition: withYear,
      });
      const path = `/api/schema/collections/events?expectedPlanHash=${dry.body.planHash}`;
      const both = await Promise.all([
        admin.put(path, { definition: withYear }),
        admin.put(path, { definition: withYear }),
      ]);
      expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
      const loser = both.find((res) => res.status === 409);
      expect(loser === undefined ? null : errorOf(loser).code).toBe("plan_changed");
    });
  });

  it("refuses to change code definitions through the API", async () => {
    const { admin } = await setup();
    const { body } = await admin.get<Described>("/api/schema/collections/posts");
    const res = await changeDefinition(admin, "PUT", "/api/schema/collections/posts", {
      definition: body.definition,
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it("removes a runtime collection only with ?confirm=true", async () => {
    const { admin } = await setup();
    await changeDefinition(admin, "POST", "/api/schema/collections", events);
    const dry = await changeDefinition(admin, "DELETE", "/api/schema/collections/events");
    expect(dry.status).toBe(409);
    expect(errorOf(dry).code).toBe("migration_needs_confirmation");
    const removed = await changeDefinition<{ status: string; definition: unknown }>(
      admin,
      "DELETE",
      "/api/schema/collections/events?confirm=true",
    );
    expect(removed.body).toMatchObject({ status: "applied", definition: null });
    expect((await admin.get("/api/collections/events/entries")).status).toBe(404);
    expect((await admin.get("/api/schema/collections/events")).status).toBe(404);
  });

  it("creates taxonomies and singletons, and serves singleton data", async () => {
    const { server, admin } = await setup();
    const genres = { slug: "genres", labels: { singular: "Genre", plural: "Genres" } };
    expect((await changeDefinition(admin, "POST", "/api/schema/taxonomies", genres)).status).toBe(
      201,
    );
    expect((await admin.post("/api/taxonomies/genres/terms", { name: "Jazz" })).status).toBe(201);

    const contact = {
      slug: "contact",
      label: "Contact",
      fields: [{ name: "email", label: "Email", type: "text" }],
    };
    expect((await changeDefinition(admin, "POST", "/api/schema/singletons", contact)).status).toBe(
      201,
    );
    const empty = await anonymous(server).get("/api/singletons/contact");
    expect(empty.body).toMatchObject({ slug: "contact", exists: false });
    const saved = await admin.put("/api/singletons/contact", { values: { email: "hi@site.test" } });
    expect(saved.body).toMatchObject({ exists: true, values: { email: "hi@site.test" } });
    expect((await anonymous(server).get("/api/singletons/contact")).body).toMatchObject({
      values: { email: "hi@site.test" },
    });
    expect((await anonymous(server).put("/api/singletons/contact", { values: {} })).status).toBe(
      401,
    );
    const contributor = await signInAs(server, "contributor");
    expect((await contributor.put("/api/singletons/contact", { values: {} })).status).toBe(403);
    expect((await admin.get("/api/singletons/nope")).status).toBe(404);
  });
});
