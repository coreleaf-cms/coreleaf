import { SYSTEM_ACTOR } from "@coreleaf/core";
import { sessionOf } from "@coreleaf/db";
import { PREVIEW_FORM_FIELD } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import type { Server } from "../boot.ts";
import { DEFAULT_MAX_JSON_BYTES } from "../config.ts";
import {
  bootTestServer,
  type Client,
  changeDefinition,
  SITE,
  signInAdmin,
  signInAs,
} from "../test-helpers.ts";

/** The preview of an entry with unsaved values (phase 3 task 7, ADR 0027). */
const system = { actor: SYSTEM_ACTOR };

const doc = (...nodes: unknown[]) => ({ type: "doc", version: 1, content: nodes });
const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

/** The admin's request: a form whose `entry` field holds the JSON, as a submitted form sends it. */
function preview(client: Client, collection: string, id: string, input: unknown) {
  const form = new URLSearchParams({ [PREVIEW_FORM_FIELD]: JSON.stringify(input) });
  return client.request(
    "POST",
    `/api/preview/collections/${collection}/entries/${id}`,
    new TextEncoder().encode(form.toString()),
    { "content-type": "application/x-www-form-urlencoded" },
  );
}

const publishedPost = (server: Server) =>
  server.entries.create(
    "posts",
    { values: { title: "Saved title", body: doc(paragraph("Saved body")) }, status: "published" },
    system,
  );

describe("the preview of an entry", () => {
  it("renders the unsaved values at the entry's path with the core's bar, and changes nothing", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const post = await publishedPost(server);
    const before = await (await server.app.request(`${SITE}/saved-title`)).text();

    const res = await preview(admin, "posts", post.id, {
      values: { title: "Unsaved title", body: doc(paragraph("Unsaved body")) },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(res.headers.get("etag")).toBeNull();
    const policy = res.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("default-src 'none'");
    const html = String(res.body);
    expect(html).toContain("Unsaved title");
    expect(html).toContain("Unsaved body");
    expect(html).toMatch(/<body><div class="cms-preview-bar" role="status">/);
    expect(html).toContain("Preview — unpublished changes");
    expect(html).toMatch(
      /<link rel="stylesheet" href="\/assets\/core\/[0-9a-f]{16}\/preview\.css"\/>/,
    );
    expect(html).toMatch(
      /<script type="module" src="\/assets\/core\/[0-9a-f]{16}\/preview\.js"><\/script>/,
    );

    // The stored entry, the public page and its cache did not change.
    expect((await server.entries.get("posts", post.id, system)).values["title"]).toBe(
      "Saved title",
    );
    expect(await (await server.app.request(`${SITE}/saved-title`)).text()).toBe(before);
  });

  it("serves the bar's files from the core", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const post = await publishedPost(server);
    const html = String((await preview(admin, "posts", post.id, { values: {} })).body);
    for (const [, url, type] of [
      [null, /href="(\/assets\/core\/[^"]+\/preview\.css)"/.exec(html)?.[1], "text/css"],
      [null, /src="(\/assets\/core\/[^"]+\/preview\.js)"/.exec(html)?.[1], "text/javascript"],
    ] as const) {
      const file = await server.app.request(`${SITE}${url}`);
      expect(file.status).toBe(200);
      expect(file.headers.get("content-type")).toContain(type);
    }
  });

  it("speaks the admin's language, and shows a notice where a block has no component", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const post = await publishedPost(server);
    // A block of a plugin removed since: stored, but no longer registered.
    const posts = server.registry.collections.get("posts");
    await posts?.repository.update(
      sessionOf(server.database),
      post.id,
      {},
      { body: doc({ type: "acme/poll", attrs: { poll: "contact" } }) },
      new Date().toISOString(),
    );
    const res = await preview(admin, "posts", post.id, {
      values: { title: "Unsaved title" },
      language: "es-MX",
    });
    expect(res.status).toBe(200);
    const html = String(res.body);
    expect(html).toContain("Vista previa — cambios sin publicar");
    expect(html).toContain("Cerrar pestaña");
    expect(html).toContain(
      '<p class="cms-preview-unknown" role="note">Bloque desconocido: acme/poll</p>',
    );
    // The public page renders nothing there, and System counts it only from visits.
    expect(server.unknownTypes.entries()).toEqual([]);
  });

  it("previews a draft at the path it will have, and the static front page at /", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const draft = await server.entries.create("posts", { values: { title: "Not yet" } }, system);
    const res = await preview(admin, "posts", draft.id, { values: {} });
    expect(res.status).toBe(200);
    expect(String(res.body)).toContain(`<link rel="canonical" href="${SITE}/not-yet"/>`);

    const home = await server.entries.create(
      "pages",
      { values: { title: "Home" }, status: "published" },
      system,
    );
    await server.settings.update({ "reading.frontPage": home.id }, system);
    const front = await preview(admin, "pages", home.id, { values: { title: "New home" } });
    expect(String(front.body)).toContain(`<link rel="canonical" href="${SITE}/"/>`);
  });

  it("answers 404 to whoever cannot read the entry, and 401 without a session", async () => {
    const server = await bootTestServer();
    const draft = await server.entries.create("posts", { values: { title: "Private" } }, system);
    const author = await signInAs(server, "author");
    expect((await preview(author, "posts", draft.id, { values: {} })).status).toBe(404);
    const contributor = await signInAs(server, "contributor");
    const own = await contributor.post<{ id: string }>("/api/collections/posts/entries", {
      values: { title: "Mine" },
    });
    expect((await preview(contributor, "posts", own.body.id, { values: {} })).status).toBe(200);
    const res = await server.app.request(`/api/preview/collections/posts/entries/${draft.id}`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/x-www-form-urlencoded" },
      body: `entry=${encodeURIComponent("{}")}`,
    });
    expect(res.status).toBe(401);
  });

  it("refuses a request from another origin", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const post = await publishedPost(server);
    const res = await admin.request(
      "POST",
      `/api/preview/collections/posts/entries/${post.id}`,
      new TextEncoder().encode(`entry=${encodeURIComponent('{"values":{}}')}`),
      { "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example" },
    );
    expect(res.status).toBe(403);
  });

  it("answers 404 for a collection without routes", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const created = await changeDefinition(admin, "POST", "/api/schema/collections", {
      slug: "notes",
      labels: { singular: "Note", plural: "Notes" },
      fields: [{ name: "title", label: "Title", type: "text" }],
      routing: false,
    });
    expect(created.status).toBe(201);
    const note = await server.entries.create("notes", { values: { title: "Inner" } }, system);
    expect((await preview(admin, "notes", note.id, { values: {} })).status).toBe(404);
  });

  it("checks the values in draft mode, and the form's shape", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const post = await publishedPost(server);
    expect((await preview(admin, "posts", post.id, { values: { title: 42 } })).status).toBe(400);
    const res = await admin.request(
      "POST",
      `/api/preview/collections/posts/entries/${post.id}`,
      new TextEncoder().encode("entry=not-json"),
      { "content-type": "application/x-www-form-urlencoded" },
    );
    expect(res.status).toBe(400);
  });

  it("is under the limit of request bodies", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const post = await publishedPost(server);
    const res = await preview(admin, "posts", post.id, {
      values: { excerpt: "x".repeat(DEFAULT_MAX_JSON_BYTES) },
    });
    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({
      error: { code: "payload_too_large", details: { maxBytes: DEFAULT_MAX_JSON_BYTES } },
    });
  });
});
