import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createTermsService, SYSTEM_ACTOR } from "@coreleaf/core";
import { describe, expect, it } from "vitest";
import { bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";

/**
 * What the public site does with the content of a plugin that does not run
 * (ADR 0044), beyond the core's readers: its filters and redirect rules.
 */
const system = { actor: SYSTEM_ACTOR };
const title = { name: "title", label: "Title", type: "text" } as const;

function plugin(dir: string, name: string, manifest: Record<string, unknown>, code: string) {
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
      ...manifest,
    }),
  );
  writeFileSync(join(dir, "dist", "index.js"), code);
}

describe("the public site and a plugin that does not run (ADR 0044)", () => {
  it("offers no filter terms of its taxonomies", async () => {
    const server = await bootTestServer();
    const brands = { slug: "brands", labels: { singular: "Brand", plural: "Brands" } };
    const set = { collections: [], taxonomies: [brands], singletons: [] };
    await server.registry.plugins.claim("@acme/shop", set);
    await server.registry.plugins.apply("@acme/shop", set, "expand", { confirm: false });
    server.registry.plugins.setRunning("@acme/shop", true);
    await server.registry.collections.create(
      {
        slug: "reviews",
        labels: { singular: "Review", plural: "Reviews" },
        archive: true,
        fields: [
          title,
          { name: "brand", label: "Brand", type: "term", taxonomy: "brands", filterable: true },
        ],
      },
      system,
    );
    const terms = createTermsService({ database: server.database, registry: server.registry });
    const acme = await terms.create("brands", { name: "Acme Brand" }, system);
    await server.entries.create(
      "reviews",
      { status: "published", values: { title: "Great", brand: acme.id } },
      system,
    );
    const archive = async () => (await server.app.request("/reviews")).text();
    expect(await archive()).toContain("Acme Brand");
    server.registry.plugins.setRunning("@acme/shop", false);
    server.pageCache.clear();
    const html = await archive();
    // The listing still shows; its brand filter offers no terms.
    expect(html).toContain('class="entry-list"');
    expect(html).not.toContain("Acme Brand");
  });

  it("applies no redirect rule to its paths, nor one that points to them", async () => {
    const folder = testFolder();
    plugin(
      join(folder, "shop"),
      "@acme/shop",
      {
        permissions: { "content:define": { slugs: ["products"] } },
        collections: [
          {
            slug: "products",
            labels: { singular: "Product", plural: "Products" },
            fields: [title],
          },
        ],
      },
      "export default {};\n",
    );
    plugin(
      join(folder, "moved"),
      "@acme/moved",
      { permissions: { redirects: true } },
      `export default {
  async activate(context) {
    if ((await context.redirects.list()).length === 0) {
      await context.redirects.add({ source: "/old-shirt", destination: "/products/shirt" });
    }
  },
};
`,
    );
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({ plugins: { packages: ["./shop", "./moved"] } })};\n`,
    );
    const server = await bootTestServer({ CMS_SITE_DIR: folder });
    const admin = await signInAdmin(server);
    for (const name of ["@acme/shop", "@acme/moved"]) {
      for (const step of ["install", "approve", "activate"]) {
        await admin.post(`/api/plugins/${step}`, { plugin: name });
      }
    }
    await server.entries.create(
      "products",
      { slug: "shirt", status: "published", values: { title: "Shirt" } },
      system,
    );
    const visit = (path: string) => server.app.request(path, { redirect: "manual" });
    expect((await visit("/old-shirt")).status).toBe(301);
    expect((await visit("/products/shirt")).status).toBe(200);

    await admin.post("/api/plugins/deactivate", { plugin: "@acme/shop", confirm: true });
    // Not a redirect to a page that is a 404.
    expect((await visit("/old-shirt")).status).toBe(404);
    expect((await visit("/products/shirt")).status).toBe(404);
    // Its path stays its own: no rule takes it meanwhile.
    const routes = await server.registry.plugins.owned("@acme/shop");
    expect(routes).toEqual([{ kind: "collection", slug: "products", detached: false }]);

    await admin.post("/api/plugins/activate", { plugin: "@acme/shop" });
    expect((await visit("/products/shirt")).status).toBe(200);
    expect((await visit("/old-shirt")).status).toBe(301);
  });
});
