import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { sessionOf, writeSetting } from "@coreleaf/db";
import { THEME_ERROR_VARIABLES, ThemeErrorDataSchema } from "@coreleaf/schema";
import { type ActivateThemeResponse, PREVIEW_FORM_FIELD } from "@coreleaf/sdk";
import { describe, expect, it, vi } from "vitest";
import type { Server } from "../boot.ts";
import { bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";
import { themeErrorData } from "./liquid-page.ts";

const system = { actor: SYSTEM_ACTOR };

/** A Liquid theme in a site's folder, active (ADR 0058): its files over a small default. */
function liquidSite(
  files: Readonly<Record<string, string>> = {},
  active = true,
): Record<string, string> {
  const folder = testFolder();
  const theme = join(folder, "theme");
  const all: Record<string, string> = {
    "package.json": JSON.stringify({ name: "theme-dusk", version: "1.0.0" }),
    "theme.json": JSON.stringify({
      engines: { cms: ">=0.1.0" },
      menuLocations: { primary: { label: "Primary" } },
    }),
    "layout.liquid":
      '<header>{{ site.name }}<nav>{% for item in menus.primary %}<a href="{{ item.url }}">{{ item.label }}</a>{% endfor %}</nav></header><main>{{ content }}</main>',
    "templates/index.liquid": '<h1 data-template="index">{{ page.title }}</h1>{{ page.body }}',
    "templates/home.liquid": [
      '{% data %}{ "latest": { "entries": "posts", "limit": 2 } }{% enddata %}',
      '<ul data-template="home">{% for post in latest %}<li><a href="{{ post.url }}">{{ post.title }}</a></li>{% endfor %}</ul>',
    ].join(""),
    "templates/single-posts.liquid":
      '<article data-template="single-posts"><h1>{{ post.title }}</h1><time>{{ post.published_at | date: "long" }}</time>{{ post.body }}</article>',
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(theme, path)), { recursive: true });
    writeFileSync(join(theme, path), text);
  }
  const config = join(folder, "cms.config.ts");
  writeFileSync(
    config,
    `export default ${JSON.stringify({
      themes: ["./theme"],
      ...(active && { settings: { "theme.active": "theme-dusk" } }),
    })};\n`,
  );
  return { CMS_SITE_DIR: folder };
}

async function boot(files: Readonly<Record<string, string>> = {}, active = true) {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const server = await bootTestServer(liquidSite(files, active), { logger });
  await server.settings.update({ siteName: "Dusk" }, system);
  return { server, logger };
}

async function visit(server: Server, path: string) {
  const res = await server.app.request(path);
  return { status: res.status, headers: res.headers, html: await res.text() };
}

/** A PNG of one colour, written by hand: the server has no image library of its own. */
function solidPng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x40)]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A PNG's width and height, from its header; `null` when it is not one. */
const pngSize = (bytes: Uint8Array) => {
  const view = Buffer.from(bytes);
  return view.toString("latin1", 12, 16) === "IHDR"
    ? [view.readUInt32BE(16), view.readUInt32BE(20)]
    : null;
};

const doc = (...content: unknown[]) => ({ type: "doc", version: 1, content });
const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

// A minute apart, in the order published: "newest first" never ties.
let published = 0;
const publish = (server: Server, title: string, values: Record<string, unknown> = {}) =>
  server.entries.create(
    "posts",
    {
      values: { title, ...values },
      status: "published",
      publishedAt: new Date(Date.UTC(2026, 2, 4, 12, published++)).toISOString(),
    },
    system,
  );

describe("a Liquid theme's pages (ADR 0058)", () => {
  it("mounts a theme's island: its HTML works without JavaScript, its script in the import map, no Preact", async () => {
    const { server } = await boot({
      "theme.json": JSON.stringify({
        engines: { cms: ">=0.1.0" },
        islands: {
          menu: {
            script: "./islands/menu.js",
            props: { label: { type: "string" }, home: { type: "url" } },
          },
        },
        assets: [
          { path: "./islands/menu.js" },
          { path: "./islands/menu.css", uses: { islands: ["menu"] } },
        ],
      }),
      "islands/menu.js": "export default function menu(element) { element.dataset.ready = ''; }\n",
      "islands/menu.css": "details{}",
      "layout.liquid": "<main>{{ content }}</main>",
      "templates/home.liquid": [
        '{% island "menu", label: site.name, home: "/" %}',
        '<details><summary>{{ site.name }}</summary><a href="/">Home</a></details>',
        "{% endisland %}",
      ].join(""),
    });
    const hello = await publish(server, "Hello");

    const home = await visit(server, "/");
    expect(home.html).toContain(
      '<main><div data-cms-island="menu" data-cms-mount data-cms-props="{&quot;label&quot;:&quot;Dusk&quot;,&quot;home&quot;:&quot;/&quot;}"><details><summary>Dusk</summary><a href="/">Home</a></details></div></main>',
    );
    const map = home.html.match(/<script type="importmap">([^<]+)<\/script>/)?.[1];
    const imports = (JSON.parse(map ?? "{}") as { imports: Record<string, string> }).imports;
    const script = imports["cms-island/menu"];
    expect(script).toMatch(/^\/assets\/theme\/[^"]+\/islands\/menu\.js$/);
    const preloads = [...home.html.matchAll(/<link rel="modulepreload" href="([^"]+)"\/>/g)].map(
      (found) => found[1],
    );
    // The loader and the island's script: Preact is not preloaded, nothing hydrates.
    expect(preloads).toHaveLength(2);
    expect(preloads[0]).toMatch(/\/assets\/core\/[^/]+\/islands\.js$/);
    expect(preloads[1]).toBe(script);
    expect(home.html).toMatch(/<link rel="stylesheet" href="[^"]*\/islands\/menu\.css"/);
    expect(home.headers.get("content-security-policy")).toMatch(/script-src 'self' 'sha256-/);
    expect((await server.app.request(script ?? "")).status).toBe(200);

    // A page without the island has no script, no import map and not its style.
    const post = await visit(server, `/${hello.slug}`);
    expect(post.html).not.toContain("<script");
    expect(post.html).not.toContain("menu.css");
    expect(post.headers.get("content-security-policy")).toContain("script-src 'none'");
  });

  it("renders the island's HTML without its container when a prop fails, and System says why", async () => {
    const { server, logger } = await boot({
      "theme.json": JSON.stringify({
        engines: { cms: ">=0.1.0" },
        islands: { menu: { script: "./islands/menu.js", props: { home: { type: "url" } } } },
        assets: [{ path: "./islands/menu.js" }],
      }),
      "islands/menu.js": "export default function menu() {}\n",
      "templates/home.liquid":
        '{% island "menu", home: "javascript:alert(1)" %}<nav>Home</nav>{% endisland %}',
    });
    const home = await visit(server, "/");
    expect(home.html).toContain("<nav>Home</nav>");
    expect(home.html).not.toContain("data-cms-island");
    expect(home.html).not.toContain("<script");
    expect(home.html).not.toContain("cms-preview-island");
    expect(server.pageNotices.entries()).toContainEqual(
      expect.objectContaining({
        code: "island_props_invalid",
        subject: "home:menu.home",
        message: "not a path of the site nor an http(s) address",
        count: 1,
      }),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      'The island "menu" of "home" on / does not load (prop home): not a path of the site nor an http(s) address; System counts the next times',
    );
  });

  it("counts a failing prop per template, island and prop, logs it once, never with its value, and mounts again once fixed", async () => {
    const { server, logger } = await boot({
      "theme.json": JSON.stringify({
        engines: { cms: ">=0.1.0" },
        islands: {
          menu: {
            script: "./islands/menu.js",
            props: { label: { type: "string", maxLength: 12 } },
          },
        },
        assets: [{ path: "./islands/menu.js" }],
      }),
      "islands/menu.js": "export default function menu() {}\n",
      "templates/home.liquid": [
        '{% data %}{ "latest": { "entries": "posts", "limit": 1 } }{% enddata %}',
        '{% for post in latest %}{% island "menu", label: post.title %}<p>{{ post.title }}</p>{% endisland %}{% endfor %}',
      ].join(""),
    });
    const hostile = '<img src=x onerror="alert(1)">';
    const post = await publish(server, hostile);

    for (const path of ["/", "/?utm=a", "/?utm=b"]) {
      const page = await visit(server, path);
      expect(page.html).toContain("<p>&lt;img src=x onerror=&#34;alert(1)&#34;&gt;</p>");
      expect(page.html).not.toContain("data-cms-island");
    }
    const notices = server.pageNotices
      .entries()
      .filter((notice) => notice.code === "island_props_invalid");
    expect(notices).toEqual([
      expect.objectContaining({ subject: "home:menu.label", count: 1, lastPath: "/" }),
    ]);
    expect(notices[0]?.lastAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const islandLogs = logger.warn.mock.calls.filter(([line]) => String(line).includes("island"));
    expect(islandLogs).toHaveLength(1);
    expect(JSON.stringify([notices, islandLogs])).not.toContain("onerror");

    // Served from the cache until the entry changes: its tags invalidate the page.
    expect((await visit(server, "/")).html).not.toContain("data-cms-island");
    await server.entries.update("posts", post.id, { values: { title: "Short" } }, system);
    const fixed = await visit(server, "/");
    expect(fixed.html).toContain(
      '<div data-cms-island="menu" data-cms-mount data-cms-props="{&quot;label&quot;:&quot;Short&quot;}"><p>Short</p></div>',
    );
    expect(fixed.html).toContain('<script type="importmap">');
  });

  it("marks a degraded island in the admin's preview, in the editor's language, and counts nothing", async () => {
    const { server } = await boot({
      "theme.json": JSON.stringify({
        engines: { cms: ">=0.1.0" },
        islands: {
          menu: {
            script: "./islands/menu.js",
            props: { label: { type: "string", maxLength: 12 } },
          },
        },
        assets: [{ path: "./islands/menu.js" }],
      }),
      "islands/menu.js": "export default function menu() {}\n",
      "templates/single-posts.liquid":
        '{% island "menu", label: post.title %}<h1>{{ post.title }}</h1>{% endisland %}',
    });
    const post = await publish(server, "Fine");
    const admin = await signInAdmin(server);
    const form = new URLSearchParams({
      [PREVIEW_FORM_FIELD]: JSON.stringify({
        values: { title: "A title far too long" },
        language: "es",
      }),
    });
    const res = await admin.request(
      "POST",
      `/api/preview/collections/posts/entries/${post.id}`,
      new TextEncoder().encode(form.toString()),
      { "content-type": "application/x-www-form-urlencoded" },
    );
    const html = String(res.body);
    expect(html).toContain(
      '<p class="cms-preview-island" role="note">La isla «menu» está desactivada en esta página: label: longer than 12 characters</p><h1>A title far too long</h1>',
    );
    expect(
      server.pageNotices.entries().filter((notice) => notice.code === "island_props_invalid"),
    ).toEqual([]);
  });

  it("shows the site's logo and social links, and the theme's settings, through the page cache", async () => {
    const { server } = await boot({
      "theme.json": JSON.stringify({
        engines: { cms: ">=0.1.0" },
        settings: [
          {
            name: "footer_text",
            label: "Footer",
            type: "text",
            admin: { multiline: true },
            default: "Made with care",
          },
          {
            name: "layout",
            label: "Layout",
            type: "select",
            options: [
              { value: "wide", label: "Wide" },
              { value: "narrow", label: "Narrow" },
            ],
            default: "wide",
          },
          { name: "hero", label: "Hero", type: "media", accept: ["image/*"] },
        ],
      }),
      "layout.liquid": [
        '<header>{% if site.logo %}<img src="{{ site.logo.src }}" alt="{{ site.name }}">{% else %}{{ site.name }}{% endif %}</header>',
        '<main class="{{ settings.layout }}">{{ content }}</main>',
        '<footer>{{ settings.footer_text }}{% for link in site.social %}<a data-network="{{ link.network }}" href="{{ link.url }}">{{ link.label | default: link.network }}</a>{% endfor %}</footer>',
      ].join(""),
      "templates/home.liquid":
        '{% if settings.hero %}<img class="hero" src="{{ settings.hero.src }}">{% endif %}',
    });
    const key = (name: string) => `theme.settings.theme-dusk.${name}`;

    const before = await visit(server, "/");
    expect(before.html).toContain("<header>Dusk</header>");
    expect(before.html).toContain('<main class="wide">');
    expect(before.html).toContain("<footer>Made with care</footer>");
    expect(before.html).not.toContain('class="hero"');
    await visit(server, "/");
    expect(server.pageCache.stats()).toMatchObject({ entries: 1, hits: 1 });

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    const logo = await server.media.upload(
      { filename: "logo.png", mime: "image/png", body: png },
      system,
    );
    await server.settings.update(
      {
        "site.logo": logo.id,
        "site.social": [
          { network: "instagram", url: "https://instagram.com/dusk" },
          { network: "other", url: "https://mastodon.social/@dusk", label: "Mastodon" },
        ],
        [key("footer_text")]: "<b>Dusk</b> & co",
        [key("layout")]: "narrow",
        [key("hero")]: logo.id,
      },
      system,
    );
    // The change emptied the cache: the next request renders again.
    expect(server.pageCache.stats()).toMatchObject({ entries: 0 });
    const after = await visit(server, "/");
    expect(after.html).toMatch(/<header><img src="\/media\/[^"]+" alt="Dusk"><\/header>/);
    expect(after.html).toContain('<main class="narrow">');
    expect(after.html).toContain(
      '<footer>&lt;b&gt;Dusk&lt;/b&gt; &amp; co<a data-network="instagram" href="https://instagram.com/dusk">instagram</a><a data-network="other" href="https://mastodon.social/@dusk">Mastodon</a></footer>',
    );
    expect(after.html).toMatch(/<img class="hero" src="\/media\/[^"]+">/);

    // The theme's setting and the logo hold the file: it cannot be deleted.
    await expect(server.media.delete(logo.id, system)).rejects.toThrow(
      `The media item is in use by the settings site.logo, ${key("hero")}.`,
    );

    // A value the theme no longer accepts (a choice its new version dropped) shows the default.
    await writeSetting(sessionOf(server.database), key("layout"), "full");
    server.pageCache.clear();
    const stale = await visit(server, "/");
    expect(stale.html).toContain('<main class="wide">');
    expect(server.pageNotices.entries()).toContainEqual(
      expect.objectContaining({ code: "theme_setting_ignored", subject: key("layout") }),
    );
  });

  it("exports and imports the theme's settings and the site's identity, an unknown image noted", async () => {
    const files = {
      "theme.json": JSON.stringify({
        engines: { cms: ">=0.1.0" },
        settings: [
          { name: "footer_text", label: "Footer", type: "text" },
          { name: "hero", label: "Hero", type: "media", accept: ["image/*"] },
        ],
      }),
      "layout.liquid": "<main>{{ content }}</main><footer>{{ settings.footer_text }}</footer>",
    };
    const { server: from } = await boot(files);
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    const hero = await from.media.upload(
      { filename: "hero.png", mime: "image/png", body: png },
      system,
    );
    await from.settings.update(
      {
        "theme.settings.theme-dusk.footer_text": "From the other site",
        "theme.settings.theme-dusk.hero": hero.id,
        "site.social": [{ network: "x", url: "https://x.com/dusk" }],
      },
      system,
    );
    const { files: exported } = await from.config.snapshot(system);

    const { server: to } = await boot(files);
    const result = await to.config.import(exported, { ...system, confirm: true });
    expect(result.status).toBe("applied");
    expect(result.notices).toContain(
      `theme.settings.theme-dusk.hero: the media item ${hero.id} is not in this site's library; the theme shows nothing for it until another is chosen`,
    );
    expect(await to.settings.value("theme.settings.theme-dusk.footer_text")).toBe(
      "From the other site",
    );
    expect(await to.settings.value("theme.settings.theme-dusk.hero")).toBe(hero.id);
    expect(await to.settings.value("site.social")).toEqual([
      { network: "x", url: "https://x.com/dusk" },
    ]);
    expect((await visit(to, "/")).html).toContain("<footer>From the other site</footer>");
  });

  it("renders the hierarchy's template in the layout, with the data block's results", async () => {
    const { server } = await boot();
    const hello = await publish(server, "Hello <world>", {
      body: doc(paragraph("Some <b>text</b>")),
    });
    await publish(server, "Second");
    await publish(server, "Third");

    const home = await visit(server, "/");
    expect(home.status).toBe(200);
    expect(home.html).toContain("<header>Dusk<nav></nav></header>");
    // The query's limit, newest first; a title is escaped.
    expect(home.html).toMatch(/<ul data-template="home"><li><a href="[^"]+">Third<\/a><\/li><li>/);
    expect(home.html.match(/<li>/g)).toHaveLength(2);

    const { html } = await visit(server, `/${hello.slug}`);
    expect(html).toContain('<article data-template="single-posts"><h1>Hello &lt;world&gt;</h1>');
    expect(html).toContain("<time>March 4, 2026</time>");
    // The body is the core's HTML: rich text prints unescaped, its text escaped.
    expect(html).toContain("<p>Some &lt;b>text&lt;/b></p>");
  });

  it("lists the menu's items, the current one marked, and renders a core node with the theme's part", async () => {
    const { server } = await boot({
      "parts/blocks/heading.liquid":
        '<h{{ node.attrs.level }} class="fancy">{{ node.content }}</h{{ node.attrs.level }}>',
    });
    const about = await server.entries.create(
      "pages",
      { values: { title: "About" }, status: "published" },
      system,
    );
    const menu = await server.menus.create(
      { name: "Main", items: [{ key: "a", target: { kind: "entry", entryId: about.id } }] },
      system,
    );
    await server.menus.setLocations({ primary: menu.id }, system);
    const page = (await visit(server, "/about")).html;
    expect(page).toContain('<nav><a href="/about">About</a></nav>');
    const post = await publish(server, "Styled", {
      body: doc({
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: "A <title>" }],
      }),
    });
    const path = `/${post.slug}`;
    const html = (await visit(server, path)).html;
    expect(html).toContain('<h3 class="fancy">A &lt;title></h3>');
  });

  it("answers its own 500 when a template fails, logs the limit, and the next request is unaffected", async () => {
    const { server, logger } = await boot({
      "templates/500.liquid": '<p class="oops">{{ site.name }}: {{ error.status }}</p>',
      "templates/single-posts.liquid":
        "{% for i in (1..100000000) %}{% for j in (1..1000) %}x{% endfor %}{% endfor %}",
    });
    const post = await publish(server, "Heavy");
    const failed = await visit(server, `/${post.slug}`);
    expect(failed.status).toBe(500);
    expect(failed.headers.get("cache-control")).toBe("no-store");
    expect(failed.html).toContain('<p class="oops">Dusk: 500</p>');
    const [message, error] = logger.error.mock.calls.at(-1) ?? [];
    expect(message).toContain('The template "single-posts" failed');
    expect(String(error)).toMatch(/templates\/single-posts.*(renderLimit|memoryLimit)/);

    const home = await visit(server, "/");
    expect(home.status).toBe(200);
    expect(home.html).toContain('data-template="home"');
  });

  it("gives 500.liquid exactly what its schema declares, and cms check reads", () => {
    const data = themeErrorData(
      {
        name: "Dusk",
        tagline: null,
        url: "https://dusk.example",
        locale: "en",
        timeZone: "UTC",
        logo: null,
        social: [],
      } as Parameters<typeof themeErrorData>[0],
      500,
    );
    // Strict: a key the schema does not declare would be refused.
    expect(ThemeErrorDataSchema.parse(data)).toEqual(data);
    const delivered = Object.entries(data).flatMap(([head, value]) =>
      Object.keys(value).map((name) => `${head}.${name}`),
    );
    expect(delivered).toEqual(THEME_ERROR_VARIABLES);
  });

  it("answers the core's 500 when the theme's own 500 fails too", async () => {
    const { server } = await boot({
      "templates/500.liquid":
        "{% for i in (1..100000000) %}{% for j in (1..1000) %}x{% endfor %}{% endfor %}",
      "templates/single-posts.liquid":
        "{% for i in (1..100000000) %}{% for j in (1..1000) %}x{% endfor %}{% endfor %}",
    });
    const post = await publish(server, "Broken");
    const failed = await visit(server, `/${post.slug}`);
    expect(failed.status).toBe(500);
    expect(failed.html).toContain("This page could not be shown. Try again later.");
  });

  it("previews an entry's unsaved values with the theme, never cached", async () => {
    const { server } = await boot();
    const admin = await signInAdmin(server);
    const post = await publish(server, "Saved title", { body: doc(paragraph("Saved body")) });
    const form = new URLSearchParams({
      [PREVIEW_FORM_FIELD]: JSON.stringify({
        values: { title: "Unsaved title", body: doc(paragraph("Unsaved body")) },
      }),
    });
    const res = await admin.request(
      "POST",
      `/api/preview/collections/posts/entries/${post.id}`,
      new TextEncoder().encode(form.toString()),
      { "content-type": "application/x-www-form-urlencoded" },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const html = String(res.body);
    expect(html).toContain('<article data-template="single-posts"><h1>Unsaved title</h1>');
    expect(html).toContain("<p>Unsaved body</p>");
    expect(html).toMatch(/<body><div class="cms-preview-bar" role="status">/);
    expect((await visit(server, `/${post.slug}`)).html).toContain("<h1>Saved title</h1>");
  });

  it("is previewed before its activation, then renders once activated", async () => {
    const { server } = await boot({}, false);
    const admin = await signInAdmin(server);
    const preview = await admin.post<ActivateThemeResponse>("/api/appearance/themes/activate", {
      theme: "theme-dusk",
    });
    expect(preview.body).toMatchObject({ status: "preview", to: "theme-dusk", templates: [] });
    expect((await visit(server, "/")).html).not.toContain('data-template="home"');
    const applied = await admin.post<ActivateThemeResponse>("/api/appearance/themes/activate", {
      theme: "theme-dusk",
      confirm: true,
    });
    expect(applied.body).toMatchObject({ status: "applied" });
    expect((await visit(server, "/")).html).toContain('data-template="home"');
  });

  it("links the site's icon in every page and serves it as square PNGs at three sizes (ADR 0027)", async () => {
    const { server } = await boot();
    const icon = async (path: string) => {
      const res = await server.app.request(path);
      return { res, bytes: new Uint8Array(await res.arrayBuffer()) };
    };
    // Without an icon: no link, and the paths are 404s, not pages.
    expect((await visit(server, "/")).html).not.toContain('rel="icon"');
    expect((await icon("/favicon.ico")).res.status).toBe(404);

    const wide = solidPng(600, 400);
    const item = await server.media.upload(
      { filename: "icon.png", mime: "image/png", body: wide },
      system,
    );
    await server.settings.update({ "site.icon": item.id }, system);
    const html = (await visit(server, "/")).html;
    const v = `?v=${item.id}`;
    expect(html).toContain(
      `<link rel="icon" type="image/png" sizes="32x32" href="/icon-32.png${v}"/>`,
    );
    expect(html).toContain(
      `<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png${v}"/>`,
    );

    for (const [path, size] of [
      ["/favicon.ico", 32],
      [`/icon-32.png${v}`, 32],
      ["/apple-touch-icon.png", 180],
      [`/icon-512.png${v}`, 512],
    ] as const) {
      const { res, bytes } = await icon(path);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/png");
      expect(pngSize(bytes)).toEqual([size, size]);
      // Kept for a year only at the URL the pages link, with the item's id.
      expect(res.headers.get("cache-control")).toBe(
        path.includes("?v=") ? "public, max-age=31536000, immutable" : "public, max-age=3600",
      );
    }

    // It is a use of the file, and the import of a site without it shows nothing.
    await expect(server.media.delete(item.id, system)).rejects.toThrow("site.icon");
    await server.settings.update({ "site.icon": null }, system);
    expect((await visit(server, "/")).html).not.toContain("apple-touch-icon");
    expect((await icon("/apple-touch-icon.png")).res.status).toBe(404);
  });
});
