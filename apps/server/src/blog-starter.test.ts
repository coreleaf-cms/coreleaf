import { cpSync, mkdirSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import type { InstallBody, MeResponse, SampleContentResponse } from "@coreleaf/sdk";
import { describe, expect, it, vi } from "vitest";
import type { Server } from "./boot.ts";
import { anonymous, bootTestServer, Client, testFolder } from "./test-helpers.ts";

const STARTER = resolve(import.meta.dirname, "../../../starters/blog");
const system = { actor: { type: "system" as const } };

/** A site's folder as create-coreleaf writes it from the blog starter, with its pack in content/. */
function blogSite(): string {
  const site = testFolder();
  cpSync(STARTER, site, {
    recursive: true,
    filter: (path) => !/[\\/](content|source)$/.test(path.slice(STARTER.length)),
  });
  cpSync(join(STARTER, "content", "default"), join(site, "content"), { recursive: true });
  // As an installed site has it: its cms.config.ts imports defineConfig from coreleaf.
  mkdirSync(join(site, "node_modules"));
  symlinkSync(resolve(import.meta.dirname, ".."), join(site, "node_modules", "coreleaf"), "dir");
  return site;
}

/** Installs a fresh blog site in a language, with its sample content, and waits for the load. */
async function installed(locale: "en" | "es"): Promise<Server> {
  const warn = vi.fn();
  const server = await bootTestServer(
    { CMS_SITE_DIR: blogSite(), CMS_ADMIN_EMAIL: "", CMS_ADMIN_PASSWORD: "" },
    { logger: { info: vi.fn(), warn, error: vi.fn() } },
  );
  const logged = warn.mock.calls.map(([message]) => String(message)).join("\n");
  const token = /\/admin\/install#token=([\w-]+)/.exec(logged)?.[1] ?? "";
  const body: InstallBody = {
    token,
    siteName: "Field Notes",
    locale,
    admin: { name: "Ana", email: "ana@example.com", password: "correct horse battery" },
    sampleContent: true,
  };
  const res = await anonymous(server).post<MeResponse>("/api/install", body);
  expect(res.status).toBe(201);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const admin = new Client(server, cookie);
  for (let i = 0; i < 400; i += 1) {
    const state = (await admin.get<SampleContentResponse>("/api/system/sample-content")).body;
    if (state.status !== "loading") {
      expect(state).toMatchObject({ status: "loaded", error: null, problems: [] });
      return server;
    }
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error("The sample content is still loading");
}

async function page(server: Server, path: string): Promise<{ status: number; html: string }> {
  const res = await server.app.request(path);
  return { status: res.status, html: await res.text() };
}

// Each test installs a site and processes the pack's six images: seconds on
// a loaded CI runner, past the default 5 s.
describe("the blog starter", { timeout: 30_000 }, () => {
  it("loads its English pack into its own theme, with the logo, menu, topics and footer", async () => {
    const server = await installed("en");
    expect(server.themes.active()?.name).toBe("field-notes");
    const posts = await server.entries.list("posts", {}, system);
    expect(posts.items.map((e) => [e.slug, e.status])).toEqual(
      expect.arrayContaining([
        ["welcome", "published"],
        ["edit-this-post", "published"],
        ["change-the-colors", "published"],
        ["create-a-menu", "published"],
        ["images-everyone-can-read", "published"],
      ]),
    );
    expect(posts.total).toBe(5);
    expect(await server.settings.value("site.tagline")).toBe("Notes from a new CoreLeaf site");
    expect(await server.settings.value("site.logo")).not.toBeNull();
    expect(await server.settings.value("site.icon")).not.toBeNull();
    const media = (await server.media.list({}, system)).items;
    expect(media).toHaveLength(7);
    expect(media.filter((m) => m.alt === null || m.alt === "")).toHaveLength(1);

    const home = await page(server, "/");
    expect(home.status).toBe(200);
    // The newest post leads; the rest make the index; the About page has its band.
    expect(home.html).toContain('<a href="/welcome">Welcome to your new site</a>');
    expect(home.html).toContain("More notes");
    expect(home.html).toContain('class="about-band"');
    expect(home.html).toContain('class="brand-mark"');
    expect(home.html).toContain("Notes from a new CoreLeaf site");
    expect(home.html).toContain("Pictures: The Metropolitan Museum of Art, public domain");
    // The menu has no Topics: a listing of topics is not a page yet. Each post shows its topic.
    expect(home.html).toMatch(/<nav class="menu menu-header"[^>]*>[\s\S]*>About</);
    const menu = /<nav class="menu menu-header"[\s\S]*?<\/nav>/.exec(home.html)?.[0] ?? "";
    expect(menu).toContain(">About<");
    expect(menu).not.toContain(">Topics<");
    expect(home.html.match(/class="kicker">(Getting started|Design)</g)?.length).toBe(5);
    // Every topic, linked, in the posts' listing.
    expect(home.html).toContain(
      '<a class="chip" href="/categories/getting-started">Getting started</a>',
    );
    expect(home.html).toContain('<a class="chip" href="/categories/design">Design</a>');

    const post = await page(server, "/edit-this-post");
    expect(post.status).toBe(200);
    expect(post.html).toContain('class="standfirst"');
    // Its cover is the page's main image: asked for first.
    expect(post.html).toMatch(
      /<figure class="post-cover[^"]*"><img [^>]*loading="eager" fetchpriority="high"/,
    );
    expect(post.html).toMatch(/\d+ min read|1 min read/);
    // Its previous and next posts by date, in place of the newest ones.
    expect(post.html).toMatch(/<a class="pager-link" href="\/[a-z-]+" rel="prev"><small>Previous</);
    expect(post.html).toMatch(/<a class="pager-link" href="\/[a-z-]+" rel="next"><small>Next</);
    const newest = await page(server, "/welcome");
    expect(newest.html).toContain('rel="prev"');
    expect(newest.html).not.toContain('rel="next"');
    // Back to every post: the front page lists them.
    expect(post.html).toContain('<p class="all-posts"><a href="/">All posts</a></p>');
    // A link to another post of the pack points at its address on the site.
    const welcome = await page(server, "/welcome");
    expect(welcome.html).toContain('href="/edit-this-post"');
    expect(welcome.html).not.toContain("entry:");

    const topic = await page(server, "/categories/getting-started");
    expect(topic.status).toBe(200);
    // Its description, from the pack.
    expect(topic.html).toContain("The first things to try on a new site");
    expect(topic.html).toContain("3 posts");

    expect((await page(server, "/about")).status).toBe(200);
    expect((await page(server, "/no-such-page")).status).toBe(404);
  });

  it("loads its Spanish pack on a site in Spanish", async () => {
    const server = await installed("es");
    const slugs = (await server.entries.list("posts", {}, system)).items.map((e) => e.slug);
    expect(slugs).toContain("te-damos-la-bienvenida");
    const home = await page(server, "/");
    expect(home.html).toContain("Te damos la bienvenida a tu nuevo sitio");
    expect(home.html).toContain("Más notas");
    expect(home.html).toContain(
      '<a class="chip" href="/categories/primeros-pasos">Primeros pasos</a>',
    );
    expect(home.html).toContain("Acerca de");
    expect(home.html).toContain("Imágenes: The Metropolitan Museum of Art, dominio público");
    const topic = await page(server, "/categories/primeros-pasos");
    expect(topic.html).toContain("Lo primero que conviene probar");
    expect(topic.html).toContain("3 artículos");
  });
});
