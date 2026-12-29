import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { describe, expect, it } from "vitest";
import { bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";

/** A plugin that adds to the head (ADR 0038), and one whose head is broken. */
function headPlugin(
  dir: string,
  name: string,
  head: string,
  permission = true,
  declaration: Record<string, unknown> = {
    meta: ["twitter:*"],
    jsonLd: true,
    links: ["alternate"],
  },
) {
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name, version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name,
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: name },
      ...(permission ? { permissions: { "render:head": true }, head: declaration } : {}),
    }),
  );
  writeFileSync(join(dir, "dist", "index.js"), `export default { head: ${head} };\n`);
}

const SEO = `(page) => [
  { kind: "meta", name: "twitter:card", content: "summary" },
  { kind: "link", rel: "alternate", href: page.path, hreflang: "es" },
  { kind: "jsonLd", data: { "@context": "https://schema.org", "@type": "Article",
      headline: "</script><script>alert(1)</script>", url: page.url, entry: page.entry } },
]`;

describe("plugins' additions to the head (render:head, ADR 0038)", () => {
  it("adds checked meta, links and JSON-LD to public pages, and leaves out a broken plugin's", async () => {
    const folder = testFolder();
    headPlugin(join(folder, "seo"), "@acme/seo", SEO);
    headPlugin(
      join(folder, "bad"),
      "@acme/bad",
      `() => [{ kind: "link", rel: "stylesheet", href: "/x.css" }]`,
      true,
      { links: ["author"] },
    );
    headPlugin(join(folder, "slow"), "@acme/slow", "() => new Promise(() => {})", true, {
      meta: ["slow:*"],
    });
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({ plugins: { packages: ["./seo", "./bad", "./slow"] } })};\n`,
    );
    const warnings: string[] = [];
    const server = await bootTestServer(
      { CMS_SITE_DIR: folder },
      {
        logger: {
          info: () => {},
          warn: (message: string) => warnings.push(message),
          error: () => {},
        },
      },
    );
    const admin = await signInAdmin(server);
    for (const plugin of ["@acme/seo", "@acme/bad", "@acme/slow"]) {
      await admin.post("/api/plugins/install", { plugin });
      await admin.post("/api/plugins/approve", { plugin });
      await admin.post("/api/plugins/activate", { plugin });
    }
    const post = await server.entries.create(
      "posts",
      { values: { title: "Hello" }, status: "published" },
      { actor: SYSTEM_ACTOR },
    );
    const res = await server.app.request(`/${post.slug}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
    expect(head).toContain('<meta name="twitter:card" content="summary"/>');
    expect(head).toContain(`<link rel="alternate" href="/${post.slug}" hreflang="es"/>`);
    const ld = /<script type="application\/ld\+json">([^<]*)<\/script>/.exec(head)?.[1];
    expect(JSON.parse(ld ?? "null")).toMatchObject({
      headline: "</script><script>alert(1)</script>",
      url: `http://localhost:3000/${post.slug}`,
      entry: { id: post.id, collection: "posts", slug: post.slug },
    });
    expect(head).not.toContain("x.css");
    expect(warnings.join("\n")).toMatch(
      /The head of "@acme\/bad" on \/hello was left out: its elements are out of the contract/,
    );
    expect(warnings.join("\n")).toMatch(
      /The head of "@acme\/slow" on \/hello was left out: it did not answer within 1 s/,
    );
  });

  it("gives a plugin what the page shows, resolved by the core: roles, summary, image and the SEO group (ADR 0048)", async () => {
    const folder = testFolder();
    headPlugin(
      join(folder, "echo"),
      "@acme/echo",
      `(page) => [{ kind: "jsonLd", data: { site: page.site, shown: page.shown } }]`,
    );
    const group = (internal: boolean) => ({
      name: "seo",
      label: "SEO",
      type: "group",
      ...(internal ? { public: false } : {}),
      fields: [
        { name: "title", label: "Title", type: "text" },
        { name: "description", label: "Description", type: "text" },
      ],
    });
    const collection = (slug: string, internal: boolean) => ({
      slug,
      labels: { singular: slug, plural: slug },
      fields: [
        { name: "title", label: "Title", type: "text", required: true },
        { name: "blurb", label: "Blurb", type: "text" },
        group(internal),
      ],
      fieldRoles: { summary: "blurb" },
    });
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({
        collections: [collection("products", false), collection("secrets", true)],
        plugins: { packages: ["./echo"] },
        settings: { siteName: "Shop" },
      })};\n`,
    );
    const server = await bootTestServer({ CMS_SITE_DIR: folder });
    const admin = await signInAdmin(server);
    for (const step of ["install", "approve", "activate"]) {
      await admin.post(`/api/plugins/${step}`, { plugin: "@acme/echo" });
    }
    const shownOn = async (path: string) => {
      const html = await (await server.app.request(path)).text();
      const ld = /<script type="application\/ld\+json">([^<]*)<\/script>/.exec(html)?.[1];
      return JSON.parse(ld ?? "null") as { site: unknown; shown: unknown };
    };
    const create = (collection: string, values: Record<string, unknown>) =>
      server.entries.create(collection, { values, status: "published" }, { actor: SYSTEM_ACTOR });

    const shirt = await create("products", {
      title: "Shirt",
      blurb: "A blue shirt",
      seo: { title: "Blue shirt", description: "" },
    });
    expect(await shownOn(`/products/${shirt.slug}`)).toEqual({
      site: { name: "Shop", tagline: null },
      shown: {
        roles: { index: false, frontPage: false },
        preview: { summary: "A blue shirt", summarySource: "field", image: null },
        seo: { title: "Blue shirt", description: null, image: null },
      },
    });
    // An internal SEO group is never given.
    const secret = await create("secrets", { title: "Secret", seo: { title: "Hidden" } });
    expect((await shownOn(`/secrets/${secret.slug}`)).shown).toMatchObject({ seo: null });
    // The site's index declares its role.
    const post = await create("posts", { title: "Hello", excerpt: "Hi" });
    expect((await shownOn(`/${post.slug}`)).shown).toMatchObject({
      roles: { index: true, frontPage: false },
      preview: { summary: "Hi", summarySource: "field" },
    });
  });

  it("leaves out what a plugin did not declare, and gives a shared key to the plugin activated last (ADR 0048)", async () => {
    const folder = testFolder();
    headPlugin(
      join(folder, "a"),
      "@acme/seo-a",
      `() => [
        { kind: "meta", property: "og:title", content: "From A" },
        { kind: "meta", property: "og:type", content: "article" },
        { kind: "meta", name: "twitter:card", content: "summary" },
      ]`,
      true,
      { meta: ["og:*"] },
    );
    headPlugin(
      join(folder, "b"),
      "@acme/seo-b",
      `() => [{ kind: "meta", property: "og:title", content: "From B" }]`,
      true,
      { meta: ["og:title"] },
    );
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({ plugins: { packages: ["./a", "./b"] } })};\n`,
    );
    const warnings: string[] = [];
    const server = await bootTestServer(
      { CMS_SITE_DIR: folder },
      { logger: { info: () => {}, warn: (m: string) => warnings.push(m), error: () => {} } },
    );
    const admin = await signInAdmin(server);
    for (const plugin of ["@acme/seo-a", "@acme/seo-b"]) {
      await admin.post("/api/plugins/install", { plugin });
      await admin.post("/api/plugins/approve", { plugin });
    }
    // The bundled seo plugin writes og:* too: the first replaces it.
    const first = await admin.post("/api/plugins/activate", { plugin: "@acme/seo-a" });
    expect(first.body).toEqual({
      status: "headOverlap",
      overlaps: [
        {
          plugin: "@coreleaf/plugin-seo",
          label: { label: "SEO", translations: { es: "SEO" } },
          keys: ["og:*"],
        },
      ],
    });
    const replaced = await admin.post("/api/plugins/activate", {
      plugin: "@acme/seo-a",
      overlap: "replace",
    });
    expect(replaced.body).toMatchObject({ status: "active" });
    // The second writes og:title too: the admin is told, and chooses.
    const asked = await admin.post("/api/plugins/activate", { plugin: "@acme/seo-b" });
    expect(asked.body).toEqual({
      status: "headOverlap",
      overlaps: [
        {
          plugin: "@acme/seo-a",
          label: { label: "@acme/seo-a", translations: {} },
          keys: ["og:title"],
        },
      ],
    });
    await admin.post("/api/plugins/activate", { plugin: "@acme/seo-b", overlap: "keep" });

    const post = await server.entries.create(
      "posts",
      { values: { title: "Hello" }, status: "published" },
      { actor: SYSTEM_ACTOR },
    );
    const headOf = async () => {
      const html = await (await server.app.request(`/${post.slug}`)).text();
      return html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
    };
    let head = await headOf();
    expect(head).toContain('<meta property="og:title" content="From B"/>');
    expect(head).not.toContain("From A");
    expect(head).toContain('<meta property="og:type" content="article"/>');
    expect(head).not.toContain("twitter:card");
    expect(warnings).toContainEqual(
      `The head of "@acme/seo-a" on /${post.slug} wrote "twitter:card", which its plugin.json does not declare: it was left out`,
    );
    type Status = { notices: { code: string; subject: string; message: string }[] };
    const status = await admin.get<Status>("/api/system/status");
    expect(status.body.notices).toContainEqual({
      code: "plugin_head_overlap",
      subject: "@acme/seo-a,@acme/seo-b",
      message:
        "@acme/seo-a and @acme/seo-b both write og:title in the head of public pages: @acme/seo-b, activated last, wins",
    });

    // Activating A again makes it the latest: its og:title wins now.
    await admin.post("/api/plugins/deactivate", { plugin: "@acme/seo-a" });
    await admin.post("/api/plugins/activate", { plugin: "@acme/seo-a", overlap: "keep" });
    head = await headOf();
    expect(head).toContain('<meta property="og:title" content="From A"/>');
    expect(head).not.toContain("From B");

    // Replacing deactivates the other in the same step, and the notice goes.
    await admin.post("/api/plugins/deactivate", { plugin: "@acme/seo-b" });
    await admin.post("/api/plugins/activate", { plugin: "@acme/seo-b", overlap: "replace" });
    const list = await admin.get<{ plugins: { name: string; status: string }[] }>("/api/plugins");
    expect(list.body.plugins.find((p) => p.name === "@acme/seo-a")?.status).toBe("inactive");
    const after = await admin.get<Status>("/api/system/status");
    expect(after.body.notices.some((n) => n.code === "plugin_head_overlap")).toBe(false);
  });

  it("is refused at activation without render:head", async () => {
    const folder = testFolder();
    headPlugin(join(folder, "seo"), "@acme/seo", SEO, false);
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({ plugins: { packages: ["./seo"] } })};\n`,
    );
    const server = await bootTestServer({ CMS_SITE_DIR: folder });
    const admin = await signInAdmin(server);
    await admin.post("/api/plugins/install", { plugin: "@acme/seo" });
    await admin.post("/api/plugins/approve", { plugin: "@acme/seo" });
    const activated = await admin.post("/api/plugins/activate", { plugin: "@acme/seo" });
    expect(JSON.stringify(activated.body)).toMatch(/render:head/);
  });

  it("leaves the cache when the plugin is deactivated or activated again", async () => {
    const folder = testFolder();
    const dir = join(folder, "seo");
    const card = (value: string) =>
      `() => [{ kind: "meta", name: "twitter:card", content: "${value}" }]`;
    headPlugin(dir, "@acme/seo", card("summary"));
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({ plugins: { packages: ["./seo"] } })};\n`,
    );
    const rendered: { tags: readonly string[] }[] = [];
    const server = await bootTestServer(
      { CMS_SITE_DIR: folder },
      { onRendered: (page) => rendered.push(page) },
    );
    const admin = await signInAdmin(server);
    for (const step of ["install", "approve", "activate"]) {
      await admin.post(`/api/plugins/${step}`, { plugin: "@acme/seo" });
    }
    const post = await server.entries.create(
      "posts",
      { values: { title: "Cached" }, status: "published" },
      { actor: SYSTEM_ACTOR },
    );
    const card_ = async () =>
      /<meta name="twitter:card" content="([^"]*)"\/>/.exec(
        await (await server.app.request(`/${post.slug}`)).text(),
      )?.[1] ?? null;

    expect(await card_()).toBe("summary");
    expect(await card_()).toBe("summary");
    expect(rendered).toHaveLength(1);
    expect(rendered[0]?.tags).toContain("plugin:@acme/seo");

    await admin.post("/api/plugins/deactivate", { plugin: "@acme/seo" });
    expect(await card_()).toBeNull();
    expect(rendered).toHaveLength(2);

    // An update needs a restart until task 4 (D6), and a restart starts with an empty cache.
    await admin.post("/api/plugins/activate", { plugin: "@acme/seo" });
    expect(await card_()).toBe("summary");
    expect(rendered).toHaveLength(3);
  });
});
