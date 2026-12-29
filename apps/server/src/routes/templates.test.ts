import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import type { EntryResponse, NamedTemplatesResponse } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { writeTestTheme } from "../public/fixture-theme.ts";
import { bootTestServer, errorOf, signInAs, testFolder } from "../test-helpers.ts";

/**
 * A site whose active theme offers two named templates for pages, and one for
 * books, a collection with a field named `template` of its own.
 */
async function site() {
  const folder = testFolder();
  writeTestTheme(join(folder, "theme"), {
    name: "theme-named",
    templates: ["index", "page", "single"],
    namedTemplates: { pages: ["wide", "contact"], books: ["wide"] },
  });
  const books = {
    slug: "books",
    labels: { singular: "Book", plural: "Books" },
    fields: [
      { name: "title", label: "Title", type: "text" },
      { name: "template", label: "Template", type: "text" },
    ],
  };
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ collections: [books], themes: ["./theme"], settings: { "theme.active": "theme-named" } })};\n`,
  );
  return bootTestServer({ CMS_SITE_DIR: folder });
}

describe("named templates of entries", () => {
  it("lists what the active theme offers for a collection, to any signed-in user", async () => {
    const server = await site();
    const author = await signInAs(server, "author");
    const pages = await author.get<NamedTemplatesResponse>("/api/collections/pages/templates");
    expect(pages.body.items).toEqual([
      { name: "wide", label: "Wide layout", translations: {} },
      { name: "contact", label: "Contact layout", translations: {} },
    ]);
    const posts = await author.get<NamedTemplatesResponse>("/api/collections/posts/templates");
    expect(posts.body.items).toEqual([]);
    expect((await author.get("/api/collections/nope/templates")).status).toBe(404);
    expect((await server.app.request("/api/collections/pages/templates")).status).toBe(401);
  });

  it("refuses a template the theme does not offer as an error of the field", async () => {
    const server = await site();
    const editor = await signInAs(server, "editor");
    const created = await editor.post<EntryResponse>("/api/collections/pages/entries", {
      values: { title: "About" },
    });
    const res = await editor.patch(`/api/collections/pages/entries/${created.body.id}`, {
      template: "wdie",
      expectedVersion: created.body.version,
    });
    expect(res.status).toBe(400);
    expect(errorOf(res).issues).toMatchObject([
      { path: ["body", "template"], code: "template_not_offered" },
    ]);
  });

  it("renders a published page with its named template, at once", async () => {
    const server = await site();
    const page = await server.entries.create(
      "pages",
      { values: { title: "About" }, slug: "about", status: "published" },
      { actor: SYSTEM_ACTOR },
    );
    expect(await (await server.app.request("/about")).text()).toContain('data-template="page"');
    const editor = await signInAs(server, "editor");
    const changed = await editor.patch<EntryResponse>(`/api/collections/pages/entries/${page.id}`, {
      template: "contact",
      expectedVersion: page.version,
    });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ template: "contact", version: page.version + 1 });
    expect(await (await server.app.request("/about")).text()).toContain(
      'data-template="pages/contact"',
    );
  });

  it("keeps a field named template apart from the entry's named template", async () => {
    const server = await site();
    const editor = await signInAs(server, "editor");
    const created = await editor.post<EntryResponse>("/api/collections/books/entries", {
      values: { title: "Dune", template: "contact" },
      template: "wide",
      slug: "dune",
      status: "published",
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ template: "wide", values: { template: "contact" } });
    const read = await editor.get<EntryResponse>(
      `/api/collections/books/entries/${created.body.id}`,
    );
    expect(read.body).toMatchObject({ template: "wide", values: { template: "contact" } });
    // Changing one leaves the other alone.
    const changed = await editor.patch<EntryResponse>(
      `/api/collections/books/entries/${created.body.id}`,
      { values: { template: "anything" }, expectedVersion: read.body.version },
    );
    expect(changed.body).toMatchObject({ template: "wide", values: { template: "anything" } });
    // The field's value is not a template name: the page renders with the column's.
    const path = changed.body.route?.path ?? "";
    expect(path).not.toBe("");
    expect(await (await server.app.request(path)).text()).toContain('data-template="books/wide"');
  });
});
