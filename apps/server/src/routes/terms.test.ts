import { describe, expect, it } from "vitest";
import { anonymous, bootTestServer, errorOf, signInAdmin, signInAs } from "../test-helpers.ts";

const CATEGORIES = "/api/taxonomies/categories/terms";
type Term = { id: string; slug: string; name: string; parent: string | null };
type Page<T> = { items: T[]; total: number };

describe("term routes", () => {
  it("creates, lists, changes and deletes terms", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const news = await admin.post<Term>(CATEGORIES, { name: "News" });
    expect(news.status).toBe(201);
    expect(news.body).toMatchObject({ slug: "news", name: "News", parent: null });
    const local = await admin.post<Term>(CATEGORIES, { name: "Local", parent: news.body.id });

    const all = await anonymous(server).get<Page<Term>>(CATEGORIES);
    expect(all.body.total).toBe(2);
    const top = await anonymous(server).get<Page<Term>>(`${CATEGORIES}?parent=none`);
    expect(top.body.items.map((t) => t.slug)).toEqual(["news"]);
    const children = await admin.get<Page<Term>>(`${CATEGORIES}?parent=${news.body.id}`);
    expect(children.body.items.map((t) => t.id)).toEqual([local.body.id]);

    const renamed = await admin.patch<Term>(`${CATEGORIES}/${local.body.id}`, { name: "City" });
    expect(renamed.body.name).toBe("City");
    expect((await admin.delete(`${CATEGORIES}/${local.body.id}`)).status).toBe(204);
    expect((await admin.get(`${CATEGORIES}/${local.body.id}`)).status).toBe(404);
  });

  it("needs ?confirm=true to delete a term in use, with its usage", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const { body: news } = await admin.post<Term>(CATEGORIES, { name: "News" });
    await admin.post("/api/collections/posts/entries", {
      values: { title: "Hello" },
      terms: { categories: [news.id] },
    });
    const usage = await admin.get<{ entries: number }>(`${CATEGORIES}/${news.id}/usage`);
    expect(usage.body.entries).toBe(1);
    const refused = await admin.delete(`${CATEGORIES}/${news.id}`);
    expect(refused.status).toBe(409);
    expect(errorOf(refused)).toMatchObject({
      code: "conflict",
      details: { usage: { entries: 1 } },
    });
    expect((await admin.delete(`${CATEGORIES}/${news.id}?confirm=true`)).status).toBe(204);
  });

  it("needs terms:manage to change terms", async () => {
    const server = await bootTestServer();
    const contributor = await signInAs(server, "contributor");
    const res = await contributor.post(CATEGORIES, { name: "Mine" });
    expect(res.status).toBe(403);
    expect((await anonymous(server).post(CATEGORIES, { name: "X" })).status).toBe(401);
    expect((await contributor.get("/api/taxonomies/nope/terms")).status).toBe(404);
  });
});
