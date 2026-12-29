import { SYSTEM_ACTOR } from "@coreleaf/core";
import type { DeactivatePluginResponse, SystemStatusResponse } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { bootTestServer, signInAdmin } from "../test-helpers.ts";

/**
 * What `/` shows (ADR 0046): the chosen page, else the site's index, else
 * nothing at all, as on a landing site without posts: then a 404 with the
 * theme's template, never cached, and a notice in System and Reading.
 */
const system = { actor: SYSTEM_ACTOR };
const POSTS = { plugin: "@coreleaf/plugin-posts" };

const notices = async (admin: Awaited<ReturnType<typeof signInAdmin>>) =>
  (await admin.get<SystemStatusResponse>("/api/system/status")).body.notices.filter(
    (notice) => notice.code === "front_page_missing",
  );

describe("the front page", () => {
  it("shows the index, a chosen page, or a 404 with the theme's template and a notice: never a 500", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    await server.entries.create(
      "posts",
      { values: { title: "Hello" }, status: "published" },
      system,
    );
    const landing = await server.entries.create(
      "pages",
      { values: { title: "Landing" }, status: "published" },
      system,
    );
    // With posts: `/` shows the index.
    const index = await server.app.request("/");
    expect(index.status).toBe(200);
    expect(await index.text()).toContain("Hello");
    expect(await notices(admin)).toEqual([]);

    // Deactivating posts says how many paths stop being served, and that `/` is left empty.
    const dryRun = await admin.post<DeactivatePluginResponse>("/api/plugins/deactivate", POSTS);
    expect(dryRun.body).toEqual({
      status: "needsConfirmation",
      blockUses: 0,
      routes: [
        { kind: "collection", slug: "posts", paths: 1 },
        { kind: "taxonomy", slug: "categories", paths: 0 },
        { kind: "taxonomy", slug: "tags", paths: 0 },
      ],
      frontPage: "emptied",
    });
    await admin.post("/api/plugins/deactivate", { ...POSTS, confirm: true });

    // Nothing to show: the theme's 404, not cached, and the notice.
    const before = server.pageCache.stats().entries;
    for (let i = 0; i < 2; i++) {
      const empty = await server.app.request("/");
      expect(empty.status).toBe(404);
      expect(await empty.text()).toContain("</html>");
    }
    expect(server.pageCache.stats().entries).toBe(before);
    await expect
      .poll(() => notices(admin))
      .toEqual([
        expect.objectContaining({ code: "front_page_missing", subject: "reading.frontPage" }),
      ]);

    // Choosing a page in Reading fixes it, and the notice goes.
    await admin.put("/api/settings", { values: { "reading.frontPage": landing.id } });
    const page = await server.app.request("/");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Landing");
    await expect.poll(() => notices(admin)).toEqual([]);

    // With a front page chosen, deactivating posts again would keep `/`.
    await admin.post("/api/plugins/activate", POSTS);
    const kept = await admin.post<DeactivatePluginResponse>("/api/plugins/deactivate", POSTS);
    expect(kept.body).toMatchObject({ status: "needsConfirmation", frontPage: "kept" });
  });

  it("shows the posts page as a normal page while the site has no index", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    await server.entries.create(
      "posts",
      { values: { title: "A post" }, status: "published" },
      system,
    );
    const home = await server.entries.create(
      "pages",
      { values: { title: "Home" }, status: "published" },
      system,
    );
    const blog = await server.entries.create(
      "pages",
      {
        values: {
          title: "Blog",
          body: {
            type: "doc",
            version: 1,
            content: [{ type: "paragraph", content: [{ type: "text", text: "Our own words" }] }],
          },
        },
        status: "published",
      },
      system,
    );
    await admin.put("/api/settings", {
      values: { "reading.frontPage": home.id, "reading.postsPage": blog.id },
    });
    const listed = await (await server.app.request(`/${blog.slug}`)).text();
    expect(listed).toContain("A post");
    expect(listed).not.toContain("Our own words");

    await admin.post("/api/plugins/deactivate", { ...POSTS, confirm: true });
    const own = await server.app.request(`/${blog.slug}`);
    expect(own.status).toBe(200);
    const html = await own.text();
    expect(html).toContain("Our own words");
    expect(html).not.toContain("A post");
  });
});
