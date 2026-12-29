import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import type { BlocksResponse, DeactivatePluginResponse, SystemStatusResponse } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";

const system = { actor: SYSTEM_ACTOR };

/** A plugin with a hero block, written to a folder of the site. */
function sectionsSite() {
  const folder = testFolder();
  const dir = join(folder, "sections");
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "@acme/sections", version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name: "@acme/sections",
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Sections" },
      namespace: "acme-sections",
      assets: [
        { path: "./dist/hero.css", uses: { blocks: ["hero"] } },
        { path: "./dist/counter.js", uses: { islands: ["acme-sections-counter"] } },
      ],
      blocks: {
        hero: {
          label: { label: "Hero" },
          attrs: [
            { name: "heading", label: "Heading", type: "text", required: true },
            { name: "link", label: "Link", type: "url" },
          ],
        },
      },
    }),
  );
  writeFileSync(join(dir, "dist", "hero.css"), ".hero { padding: 2rem; }\n");
  writeFileSync(
    join(dir, "dist", "counter.js"),
    'import { h } from "preact";\nexport default ({ start }) => h("button", null, String(start));\n',
  );
  // The server's own preact and render, by URL: a plugin in a temporary folder has no node_modules.
  const preact = JSON.stringify(import.meta.resolve("preact"));
  const render = JSON.stringify(import.meta.resolve("@coreleaf/render"));
  writeFileSync(
    join(dir, "dist", "index.js"),
    `import { h } from ${preact};
import { islandComponent } from ${render};
const Counter = islandComponent({
  name: "acme-sections-counter",
  props: { safeParse: (value) => ({ success: true, data: value }) },
  component: ({ start }) => h("button", null, String(start)),
});
export default {
  blocks: {
    hero: {
      render: ({ node }) =>
        h("section", { class: "hero" }, h("h2", null, node.attrs.heading), h(Counter, { start: 3 })),
    },
  },
};
`,
  );
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ plugins: { packages: ["./sections"] } })};\n`,
  );
  return { CMS_SITE_DIR: folder };
}

describe("a plugin's blocks on the public site", () => {
  it("validates them on save, renders them while the plugin runs, and nothing when it does not", async () => {
    const server = await bootTestServer(sectionsSite());
    const { plugins } = server;
    await plugins.install("@acme/sections", system);

    const body = (attrs: Record<string, unknown>) => ({
      type: "doc",
      version: 1,
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Before" }] },
        { type: "acme-sections/hero", attrs },
      ],
    });
    await expect(
      server.entries.create(
        "pages",
        { values: { title: "Bad", body: body({ link: "javascript:alert(1)" }) }, status: "draft" },
        system,
      ),
    ).rejects.toThrow();
    // Publishing asks for the required heading.
    await expect(
      server.entries.create(
        "pages",
        { values: { title: "Empty", body: body({}) }, status: "published" },
        system,
      ),
    ).rejects.toThrow();
    const page = await server.entries.create(
      "pages",
      { values: { title: "Home", body: body({ heading: "Welcome" }) }, status: "published" },
      system,
    );

    const visit = async () => (await server.app.request(`/${page.slug}`)).text();
    // Installed, not active: its block renders nothing, and is not an unknown type.
    const hidden = await visit();
    expect(hidden).toContain("<p>Before</p>");
    expect(hidden).not.toContain("Welcome");
    expect(server.unknownTypes.entries()).toEqual([]);

    const plain = await server.entries.create(
      "pages",
      { values: { title: "Plain" }, status: "published" },
      system,
    );
    await plugins.activate("@acme/sections", system);
    const shown = await visit();
    expect(shown).toContain('<section class="hero"><h2>Welcome</h2>');
    // Its style and its island, only on a page that uses the block (ADR 0036).
    const style = shown.match(
      /href="(\/assets\/plugin\/acme_sections\/[0-9a-f]+\/dist\/hero\.css)"/,
    )?.[1];
    expect(style).toBeDefined();
    expect(shown).toMatch(
      /"cms-island\/acme-sections-counter":"\/assets\/plugin\/acme_sections\/[0-9a-f]+\/dist\/counter\.js"/,
    );
    expect(shown).toContain('data-cms-island="acme-sections-counter"');
    const css = await server.app.request(style ?? "");
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(await css.text()).toBe(".hero { padding: 2rem; }\n");
    const other = await (await server.app.request(`/${plain.slug}`)).text();
    expect(other).not.toContain("/assets/plugin/");

    // The dry run: one entry uses its blocks, which will not show.
    const admin = await signInAdmin(server);
    // What the editor reads: its blocks, offered while it runs.
    const blocks = await admin.request<BlocksResponse>("GET", "/api/blocks");
    expect(blocks.body.plugins).toContainEqual(
      expect.objectContaining({
        plugin: "@acme/sections",
        running: true,
        namespace: "acme-sections",
        blocks: { hero: expect.objectContaining({ label: { label: "Hero", translations: {} } }) },
      }),
    );
    const target = { plugin: "@acme/sections" };
    const dryRun = await admin.post<DeactivatePluginResponse>("/api/plugins/deactivate", target);
    expect(dryRun.body).toEqual({
      status: "needsConfirmation",
      blockUses: 1,
      routes: [],
      frontPage: "kept",
    });
    expect(
      (await server.plugins.list(system)).find((p) => p.name === "@acme/sections")?.status,
    ).toBe("active");
    const done = await admin.post<DeactivatePluginResponse>("/api/plugins/deactivate", {
      ...target,
      confirm: true,
    });
    expect(done.body.status).toBe("inactive");
    // Locked in the editor, kept in documents.
    const locked = await admin.request<BlocksResponse>("GET", "/api/blocks");
    expect(locked.body.plugins.find((p) => p.plugin === "@acme/sections")?.running).toBe(false);
    // System says why the hero is gone.
    const status = await admin.request<SystemStatusResponse>("GET", "/api/system/status");
    expect(status.body.notices).toContainEqual(
      expect.objectContaining({
        code: "plugin_blocks_hidden",
        subject: "plugin:@acme/sections",
        count: 1,
      }),
    );
    const after = await visit();
    expect(after).not.toContain("Welcome");
    expect(after).not.toContain("/assets/plugin/");
    expect((await server.app.request(style ?? "")).status).toBe(404);
    // The document keeps the block.
    const kept = await server.entries.get("pages", page.id, system);
    expect(JSON.stringify(kept.values["body"])).toContain('"heading":"Welcome"');
  });
});
