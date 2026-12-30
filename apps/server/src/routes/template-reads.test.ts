import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import type { TemplateReadsResponse } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { writeTestTheme } from "../public/fixture-theme.ts";
import { bootTestServer, signInAdmin, signInAs, testFolder } from "../test-helpers.ts";

/** "This page also shows…" in the editor (0.6.1): what the template of an entry's page reads. */

const system = { actor: SYSTEM_ACTOR };

/** Pages read the contact singleton and the latest posts; the home shows the index, never a page's text. */
const FILES: Record<string, string> = {
  "templates/index.liquid": "<main></main>",
  "templates/404.liquid": "<main></main>",
  "templates/single.liquid": "<main>{{ post.body }}</main>",
  "templates/page.liquid":
    '{% data %}{ "contact": { "singleton": "contact" }, "latest": { "entries": "posts", "limit": 3 }, "more": { "entries": "pages" } }{% enddata %}<main><h1>{{ page.title }}</h1>{{ page.body }}</main>',
  "templates/home.liquid":
    '{% data %}{ "contact": { "singleton": "contact" } }{% enddata %}<main><h1>{{ listing.title }}</h1>{% for item in listing.items %}<p>{{ item.title }}</p>{% endfor %}</main>',
  // Named templates of pages: one shows only the title, one passes the page to a part.
  "templates/pages/bare.liquid": "<main><h1>{{ page.title }}</h1></main>",
  "templates/pages/card.liquid": '<main>{% render "card", entry: page %}</main>',
  "parts/card.liquid": "<article>{{ entry.title }}</article>",
};

async function site(files: Record<string, string> = {}) {
  const folder = testFolder();
  const theme = writeTestTheme(join(folder, "theme"), {
    templates: [],
    files: { ...FILES, ...files },
    namedTemplates: { pages: ["bare", "card"] },
  });
  const contact = {
    slug: "contact",
    label: "Contact",
    fields: [{ name: "phone", label: "Phone", type: "text" }],
  };
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ singletons: [contact], themes: ["./theme"], settings: { "theme.active": theme } })};\n`,
  );
  return bootTestServer({ CMS_SITE_DIR: folder });
}

const readsOf = (id: string) => `/api/collections/pages/entries/${id}/template-reads`;

describe("what an entry's template reads", () => {
  it("lists the singletons and other collections its template queries, and says it shows the text", async () => {
    const server = await site();
    const admin = await signInAdmin(server);
    const about = await server.entries.create("pages", { values: { title: "About" } }, system);
    const res = await admin.get<TemplateReadsResponse>(readsOf(about.id));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      template: "templates/page.liquid",
      singletons: [{ slug: "contact", label: "Contact" }],
      // Pages themselves are left out: the editor is already there.
      collections: [{ slug: "posts", label: "Posts" }],
      showsText: true,
    });
  });

  it("chooses the template as the site does: the posts page shows the index, never its text", async () => {
    const server = await site();
    const admin = await signInAdmin(server);
    const page = (title: string) =>
      server.entries.create("pages", { values: { title }, status: "published" }, system);
    const [front, blog] = [await page("Welcome"), await page("Blog")];
    await server.settings.update(
      { "reading.frontPage": front.id, "reading.postsPage": blog.id },
      system,
    );
    expect((await admin.get<TemplateReadsResponse>(readsOf(blog.id))).body).toEqual({
      template: "templates/home.liquid",
      singletons: [{ slug: "contact", label: "Contact" }],
      collections: [],
      showsText: false,
    });
    // The front page shows its page: `front-page` first, else the page's own templates.
    const shown = await admin.get<TemplateReadsResponse>(readsOf(front.id));
    expect(shown.body).toMatchObject({ template: "templates/page.liquid", showsText: true });
  });

  it("warns only when sure: a part that gets the page, or the layout, may show the text", async () => {
    const server = await site();
    const admin = await signInAdmin(server);
    const bare = await server.entries.create(
      "pages",
      { values: { title: "Bare" }, template: "bare" },
      system,
    );
    const card = await server.entries.create(
      "pages",
      { values: { title: "Card" }, template: "card" },
      system,
    );
    expect((await admin.get<TemplateReadsResponse>(readsOf(bare.id))).body).toEqual({
      template: "templates/pages/bare.liquid",
      singletons: [],
      collections: [],
      showsText: false,
    });
    expect((await admin.get<TemplateReadsResponse>(readsOf(card.id))).body.showsText).toBe(true);

    const layout = await site({
      "layout.liquid":
        "<body>{{ content }}{% if page %}<aside>{{ page.body }}</aside>{% endif %}</body>",
    });
    const shown = await layout.entries.create(
      "pages",
      { values: { title: "Bare" }, template: "bare" },
      system,
    );
    const owner = await signInAdmin(layout);
    expect((await owner.get<TemplateReadsResponse>(readsOf(shown.id))).body.showsText).toBe(true);
  });

  it("needs permission to edit the entry, and links only what the user may edit", async () => {
    const server = await site();
    // Published, so an author sees it, but someone else's: not theirs to edit.
    const others = await server.entries.create(
      "pages",
      { values: { title: "Others" }, status: "published" },
      system,
    );
    const author = await signInAs(server, "author");
    expect((await author.get(readsOf(others.id))).status).toBe(403);
    expect((await server.app.request(readsOf(others.id))).status).toBe(401);
    const created = await author.post<{ id: string }>("/api/collections/pages/entries", {
      values: { title: "Mine" },
    });
    const mine = await author.get<TemplateReadsResponse>(readsOf(created.body.id));
    expect(mine.status).toBe(200);
    // An author edits posts but not singletons.
    expect(mine.body.singletons).toEqual([]);
    expect(mine.body.collections).toEqual([{ slug: "posts", label: "Posts" }]);
  });
});
