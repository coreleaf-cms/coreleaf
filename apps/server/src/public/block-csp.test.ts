import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { sessionOf, writeSetting } from "@coreleaf/db";
import type { PluginsResponse } from "@coreleaf/sdk";
import { describe, expect, it, vi } from "vitest";
import { bootTestServer, errorOf, signInAdmin, testFolder } from "../test-helpers.ts";

const system = { actor: SYSTEM_ACTOR };
const PLUGIN = "@acme/maps";
const key = (name: string) => `plugin.${PLUGIN}.${name}`;

/** A plugin whose map block needs the tiles' origin in img-src and the API's in connect-src. */
function mapsSite(defaults: { tileUrl?: string } = {}) {
  const folder = testFolder();
  const dir = join(folder, "maps");
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: PLUGIN, version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name: PLUGIN,
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Maps" },
      namespace: "acme-maps",
      assets: [{ path: "./dist/map.js", uses: { islands: ["acme-maps-map"] } }],
      permissions: {
        settings: true,
        "render:csp": { "img-src": ["tileUrl"], "connect-src": ["apiUrl"] },
      },
      settings: [
        { name: "tileUrl", label: "Tiles", type: "text", default: defaults.tileUrl ?? "" },
        { name: "apiUrl", label: "API", type: "url" },
      ],
      blocks: {
        map: {
          label: { label: "Map" },
          attrs: [{ name: "caption", label: "Caption", type: "text" }],
          csp: { "img-src": ["tileUrl"], "connect-src": ["apiUrl"] },
        },
        note: { label: { label: "Note" }, attrs: [] },
      },
    }),
  );
  writeFileSync(
    join(dir, "dist", "map.js"),
    'import { h } from "preact";\nexport default ({ caption }) => h("figure", { class: "map" }, caption);\n',
  );
  const preact = JSON.stringify(import.meta.resolve("preact"));
  const render = JSON.stringify(import.meta.resolve("@coreleaf/render"));
  writeFileSync(
    join(dir, "dist", "index.js"),
    `import { h } from ${preact};
import { islandComponent } from ${render};
const Map = islandComponent({
  name: "acme-maps-map",
  props: { safeParse: (value) => ({ success: true, data: value }) },
  component: ({ caption }) => h("figure", { class: "map" }, caption),
  load: "visible",
});
export default {
  blocks: {
    map: { render: ({ node }) => h(Map, { caption: node.attrs.caption ?? "" }) },
    note: { render: () => h("aside", null, "Note") },
  },
};
`,
  );
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ plugins: { packages: ["./maps"] } })};\n`,
  );
  return { CMS_SITE_DIR: folder };
}

const body = (...types: string[]) => ({
  type: "doc",
  version: 1,
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Text" }] },
    ...types.map((type) => ({ type, attrs: type.endsWith("/map") ? { caption: "Here" } : {} })),
  ],
});

const directive = (policy: string | null, name: string) =>
  policy
    ?.split("; ")
    .find((part) => part.startsWith(`${name} `))
    ?.split(" ")
    .slice(1);

describe("origins a plugin's block adds to the page's CSP (ADR 0049)", () => {
  it("adds them only on pages that render the block, from the settings' values", async () => {
    const server = await bootTestServer(
      mapsSite({ tileUrl: "https://tile.example.org/{z}/{x}/{y}.png" }),
    );
    for (const step of ["install", "approve", "activate"] as const) {
      await server.plugins[step](PLUGIN, system);
    }
    const page = async (title: string, ...types: string[]) =>
      server.entries.create(
        "pages",
        { values: { title, body: body(...types) }, status: "published" },
        system,
      );
    const withMap = await page("With map", "acme-maps/map");
    const withNote = await page("With note", "acme-maps/note");
    const plain = await page("Plain");
    const policy = async (slug: string) => {
      const response = await server.app.request(`/${slug}`);
      expect(response.status).toBe(200);
      return response.headers.get("content-security-policy");
    };

    // The map's island waits to be seen (ADR 0029): in the import map, not preloaded.
    const html = await (await server.app.request(`/${withMap.slug}`)).text();
    expect(html).toContain('data-cms-island="acme-maps-map"');
    expect(html).toContain('data-cms-load="visible"');
    expect(html).toMatch(/"cms-island\/acme-maps-map":"\/assets\/plugin\/[^"]+\/dist\/map\.js"/);
    expect(html).not.toMatch(/<link rel="modulepreload" href="[^"]*\/dist\/map\.js"/);
    expect(html).toMatch(/<link rel="modulepreload" href="[^"]*islands[^"]*\.js"/);

    const mapPolicy = await policy(withMap.slug);
    expect(directive(mapPolicy, "img-src")).toEqual(["'self'", "https://tile.example.org"]);
    // An empty setting gives no origin.
    expect(directive(mapPolicy, "connect-src")).toEqual(["'self'"]);
    // The rest of the policy is the islands' own: the site's scripts and its import map only.
    expect(directive(mapPolicy, "script-src")?.[0]).toBe("'self'");
    expect(directive(mapPolicy, "script-src")).toHaveLength(2);
    expect(directive(mapPolicy, "style-src")).toEqual(["'self'"]);
    // Cached with the page: the second visit carries the same policy.
    expect(await policy(withMap.slug)).toBe(mapPolicy);

    // A page without the block, even one with another block of the plugin, has no such origin.
    for (const slug of [withNote.slug, plain.slug]) {
      const other = await policy(slug);
      expect(other).not.toContain("tile.example.org");
      expect(directive(other, "img-src")).toEqual(["'self'"]);
    }

    // A new value: checked, then the cached pages follow it.
    const admin = await signInAdmin(server);
    for (const value of [
      "http://tile.example.org/{z}/{x}/{y}.png",
      "https://{s}.tile.example.org/{z}/{x}/{y}.png",
      "https://tile.example.org; script-src *",
      "https://10.0.0.1/{z}/{x}/{y}.png",
    ]) {
      const refused = await admin.put("/api/settings", { values: { [key("tileUrl")]: value } });
      expect(refused.status).toBe(400);
      expect(errorOf(refused).issues?.map((issue) => issue.path)).toEqual([
        ["body", "values", key("tileUrl")],
      ]);
    }
    const changed = await admin.put("/api/settings", {
      values: {
        [key("tileUrl")]: "https://maps.example.net/tiles/{z}/{x}/{y}.png?key=public",
        [key("apiUrl")]: "https://api.example.net/v1",
      },
    });
    expect(changed.status).toBe(200);
    const after = await policy(withMap.slug);
    expect(directive(after, "img-src")).toEqual(["'self'", "https://maps.example.net"]);
    expect(directive(after, "connect-src")).toEqual(["'self'", "https://api.example.net"]);
    expect(after).not.toContain("tile.example.org");

    // The admin lists the permission with what it reaches.
    const listed = await admin.get<PluginsResponse>("/api/plugins");
    expect(listed.body.plugins.find((p) => p.name === PLUGIN)?.permissions).toContainEqual({
      permission: "render:csp",
      scope: ["img-src tileUrl", "connect-src apiUrl"],
    });

    // Deactivated, the block shows its neutral fallback and the policy is the site's.
    const off_ = await admin.post("/api/plugins/deactivate", { plugin: PLUGIN, confirm: true });
    expect(off_.status).toBe(200);
    const off = await policy(withMap.slug);
    expect(off).not.toContain("example.net");
    expect(directive(off, "connect-src")).toEqual(["'self'"]);
  });

  it("leaves out a stored value no policy can take, with a warning", async () => {
    const warn = vi.fn();
    const server = await bootTestServer(mapsSite(), {
      logger: { info: () => {}, warn, error: () => {} },
    });
    for (const step of ["install", "approve", "activate"] as const) {
      await server.plugins[step](PLUGIN, system);
    }
    // Written around the settings' checks, as a value stored before the binding would be.
    await writeSetting(
      sessionOf(server.database),
      key("tileUrl"),
      "https://*.example.org/{z}/{x}/{y}",
    );
    const withMap = await server.entries.create(
      "pages",
      { values: { title: "With map", body: body("acme-maps/map") }, status: "published" },
      system,
    );
    const response = await server.app.request(`/${withMap.slug}`);
    expect(response.status).toBe(200);
    expect(directive(response.headers.get("content-security-policy"), "img-src")).toEqual([
      "'self'",
    ]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(
        `The setting ${key("tileUrl")} is not an address the page's policy can take`,
      ),
    );
  });
});
