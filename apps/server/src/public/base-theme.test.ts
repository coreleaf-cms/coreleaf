import { SYSTEM_ACTOR } from "@coreleaf/core";
import { describe, expect, it } from "vitest";
import { bootTestServer, signInAdmin } from "../test-helpers.ts";
import type { RenderedPage } from "./pipeline.ts";

/**
 * The base theme as a site serves it (phase 3 task 4): every level of the
 * hierarchy answers with its markup, its menus and its stylesheet, and no
 * query notice nor template error.
 */
const system = { actor: SYSTEM_ACTOR };

describe("the base theme", () => {
  it("serves every level of the hierarchy, its menus and its stylesheet, with nothing to report", async () => {
    const rendered: RenderedPage[] = [];
    const server = await bootTestServer({}, { onRendered: (page) => rendered.push(page) });
    expect(server.themes.active()?.name).toBe("@coreleaf/theme-base");
    const admin = await signInAdmin(server);
    const news = await admin.request<{ id: string; slug: string }>(
      "POST",
      "/api/taxonomies/categories/terms",
      { name: "News" },
    );
    const post = await server.entries.create(
      "posts",
      {
        values: { title: "Hello", excerpt: "The first words" },
        terms: { categories: [news.body.id] },
        status: "published",
        publishedAt: "2026-12-09T10:00:00.000Z",
      },
      system,
    );
    const about = await server.entries.create(
      "pages",
      { values: { title: "About" }, status: "published" },
      system,
    );
    const menu = await server.menus.create(
      { name: "Main", items: [{ key: "a", target: { kind: "entry", entryId: about.id } }] },
      system,
    );
    await server.menus.setLocations({ header: menu.id }, system);

    const visit = async (path: string, status = 200) => {
      const res = await server.app.request(path);
      expect(res.status, path).toBe(status);
      // The theme's files are indented to be read: the white space between tags means nothing.
      const html = (await res.text()).replace(/>\s+</g, "><");
      expect(html, path).toContain('<a class="skip-link" href="#content">Skip to content</a>');
      expect(html, path).toMatch(
        /<link rel="stylesheet" href="\/assets\/theme\/@coreleaf\/theme-base\/[0-9a-f]+\/styles\.css"\/>/,
      );
      // The header menu is the theme's island, mounted by the core's loader.
      expect(html, path).toContain('<nav class="menu menu-header" aria-label="Main">');
      expect(html, path).toContain('<details class="nav-mobile"><summary>Menu</summary>');
      expect(html, path).toMatch(
        /<script type="module" src="\/assets\/core\/[0-9a-f]{16}\/islands\.js">/,
      );
      return html;
    };

    expect(await visit("/")).toContain("<h1>Blog</h1>");
    const single = await visit(`/${post.slug}`);
    expect(single).toContain("<h1>Hello</h1>");
    // Its category, linked to the category's archive: the way from a post to its archive.
    expect(single).toContain(
      `<dt>Categories</dt><dd><ul><li><a href="/categories/${news.body.slug}">News</a></li></ul></dd>`,
    );
    expect(single).toContain('<time datetime="2026-12-09T10:00:00.000Z">December 9, 2026</time>');
    expect(await visit(`/${about.slug}`)).toContain(
      `<a href="/${about.slug}" aria-current="page">About</a>`,
    );
    // Its named template: a page in Full width.
    const wide = await server.entries.create(
      "pages",
      { values: { title: "Wide" }, template: "full-width", status: "published" },
      system,
    );
    expect(await visit(`/${wide.slug}`)).toContain('<article class="entry entry-full">');
    expect(await visit(`/categories/${news.body.slug}`)).toContain(
      '<p class="eyebrow">Category</p><h1>News</h1>',
    );
    expect(await visit("/no-such-page", 404)).toContain("<h1>Page not found</h1>");

    // A static front page: the posts page's own title heads the index.
    const journal = await server.entries.create(
      "pages",
      { values: { title: "Journal" }, status: "published" },
      system,
    );
    await server.settings.update(
      { "reading.frontPage": about.id, "reading.postsPage": journal.id },
      system,
    );
    const index = await visit(`/${journal.slug}`);
    expect(index).toContain("<h1>Journal</h1>");
    expect(index).toContain("<title>Journal · localhost:3000</title>");
    // Renaming the posts page changes the index.
    expect(rendered.at(-1)?.tags).toContain(`entry:${journal.id}`);

    // The stylesheet is served, and nothing went wrong on the way.
    const css = /href="(\/assets\/theme\/[^"]+\.css)"/.exec(await visit("/"))?.[1];
    const sheet = await server.app.request(css ?? "");
    expect(sheet.status).toBe(200);
    expect(await sheet.text()).toContain(".skip-link");
    const status = await admin.request<{
      notices: { code: string }[];
      renderErrors: unknown[];
      pageNotices: unknown[];
    }>("GET", "/api/system/status");
    expect(status.body.notices.filter(({ code }) => code.startsWith("theme_"))).toEqual([]);
    expect(status.body.renderErrors).toEqual([]);
    expect(status.body.pageNotices).toEqual([]);
  });
});
