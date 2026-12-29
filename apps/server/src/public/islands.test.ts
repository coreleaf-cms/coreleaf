import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { createTestDatabaseUrl, testDialects } from "@coreleaf/db/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "../boot.ts";
import { bootTestServer, testFolder } from "../test-helpers.ts";
import { writeTestTheme } from "./fixture-theme.ts";

/** Islands on the public site (ADR 0029, phase 3 task 6). */

const system = { actor: SYSTEM_ACTOR };
const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0)) await dispose();
});

/** A theme island's script (ADR 0058): a plain module that mounts over the server's HTML. */
const TOGGLE = "export default function toggle(element) { element.dataset.ready = ''; }\n";

/**
 * Pages show a toggle island, labelled with their title; posts show their
 * body's rich text and no island.
 */
const TEMPLATES = {
  "templates/index.liquid": "<main>index</main>",
  "templates/single.liquid":
    "<main><h1>{{ post.title }}{{ page.title }}</h1>{{ post.body }}{{ page.body }}</main>",
  "templates/page.liquid":
    '<main>{% island "menu-toggle", label: page.title %}<button type="button">{{ page.title }}</button>{% endisland %}</main>',
};

describe.each(testDialects())("islands on %s", (dialect) => {
  async function site() {
    const database = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(database.dispose);
    const folder = testFolder();
    const theme = writeTestTheme(join(folder, "theme"), {
      templates: [],
      manifest: {
        islands: {
          "menu-toggle": { script: "./toggle.js", props: { label: { type: "string" } } },
        },
        assets: [
          { path: "./global.css" },
          { path: "./quote.css", uses: { blocks: ["blockquote"] } },
          { path: "./toggle.css", uses: { islands: ["menu-toggle"] } },
          { path: "./toggle.js" },
        ],
      },
      files: {
        ...TEMPLATES,
        "global.css": "body{}",
        "quote.css": "blockquote{}",
        "toggle.css": "button{}",
        "toggle.js": TOGGLE,
      },
    });
    const file = join(folder, "cms.config.ts");
    writeFileSync(
      file,
      `export default ${JSON.stringify({ themes: ["./theme"], settings: { "theme.active": theme } })};\n`,
    );
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const server = await bootTestServer(
      { CMS_DATABASE_URL: database.url, CMS_SITE_DIR: folder },
      { logger },
    );
    return { server, logger };
  }

  const visit = async (server: Server, path: string) => {
    const res = await server.app.request(path);
    return { status: res.status, headers: res.headers, html: await res.text() };
  };
  const page = (server: Server, title: string) =>
    server.entries.create("pages", { values: { title }, status: "published" }, system);

  it("gives a page with an island its import map, hashed in its CSP, the preloads, the loader and its files", async () => {
    const { server } = await site();
    await page(server, "About");
    const res = await visit(server, "/about");
    expect(res.status).toBe(200);
    const importMap = /<script type="importmap">([^<]*)<\/script>/.exec(res.html)?.[1] ?? "";
    const { imports } = JSON.parse(importMap) as { imports: Record<string, string> };
    expect(Object.keys(imports).sort()).toEqual(
      // Every running island: the theme's, and the bundled map and forms plugins' (steps 5c, 5d).
      [
        "cms-island/forms-form",
        "cms-island/map-map",
        "cms-island/menu-toggle",
        "preact",
        "preact/hooks",
        "preact/jsx-runtime",
      ].sort(),
    );
    const hash = createHash("sha256").update(importMap).digest("base64");
    const policy = res.headers.get("content-security-policy") ?? "";
    expect(policy).toContain(`script-src 'self' 'sha256-${hash}';`);
    // One inline script, the import map; the rest are files.
    expect(res.html.match(/<script/g)).toHaveLength(2);
    const preloads = [...res.html.matchAll(/<link rel="modulepreload" href="([^"]+)"\/>/g)].map(
      ([, href]) => href,
    );
    // A theme island mounts: the loader and its script, never Preact.
    expect(preloads).toEqual([
      expect.stringMatching(/^\/assets\/core\/[0-9a-f]{16}\/islands\.js$/),
      imports["cms-island/menu-toggle"],
    ]);
    expect(res.html).toMatch(
      /<script type="module" src="\/assets\/core\/[0-9a-f]{16}\/islands\.js">/,
    );
    expect(res.html).toContain(
      '<div data-cms-island="menu-toggle" data-cms-mount data-cms-props="{&quot;label&quot;:&quot;About&quot;}"><button type="button">About</button></div>',
    );
    // The island's style, the global one; not the block's.
    const sheets = [...res.html.matchAll(/<link rel="stylesheet" href="([^"]+)"\/>/g)].map(
      ([, href]) => href?.split("/").at(-1),
    );
    expect(sheets).toEqual([expect.stringMatching(/^tokens\./), "global.css", "toggle.css"]);

    // Served from the cache, it keeps its own policy.
    const again = await visit(server, "/about");
    expect(again.headers.get("content-security-policy")).toBe(policy);
  });

  it("serves the core's files: Preact's modules, for the plugins' islands, import preact by its bare name, and the loader", async () => {
    const { server } = await site();
    await page(server, "About");
    const { html } = await visit(server, "/about");
    const { imports } = JSON.parse(
      /<script type="importmap">([^<]*)<\/script>/.exec(html)?.[1] ?? "{}",
    ) as { imports: Record<string, string> };
    for (const specifier of ["preact/hooks", "preact/jsx-runtime"]) {
      const res = await server.app.request(imports[specifier] ?? "");
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
      expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      // The import map resolves it to the core's copy: one Preact for every island.
      expect(await res.text()).toMatch(/from"preact"/);
    }
    const loader = /src="(\/assets\/core\/[0-9a-f]{16}\/islands\.js)"/.exec(html)?.[1] ?? "";
    expect(await (await server.app.request(loader)).text()).toContain("data-cms-island");
    const base = loader.slice(0, loader.lastIndexOf("/") + 1);
    expect((await server.app.request(`${base}compat.mjs`)).status).toBe(404);
    expect((await server.app.request("/assets/core/0000000000000000/preact.mjs")).status).toBe(404);
  });

  it("sends no script and script-src 'none' on a page without islands, and links a block's style where the block is", async () => {
    const { server } = await site();
    const doc = (content: unknown[]) => ({ type: "doc", version: 1, content });
    const text = (value: string) => ({ type: "text", text: value });
    const quote = await server.entries.create(
      "posts",
      {
        values: {
          title: "Quoted",
          body: doc([
            { type: "blockquote", content: [{ type: "paragraph", content: [text("Hi")] }] },
          ]),
        },
        status: "published",
      },
      system,
    );
    const plain = await server.entries.create(
      "posts",
      {
        values: { title: "Plain", body: doc([{ type: "paragraph", content: [text("Hi")] }]) },
        status: "published",
      },
      system,
    );
    const quoted = await visit(server, `/${quote.slug}`);
    expect(quoted.html).not.toContain("<script");
    expect(quoted.headers.get("content-security-policy")).toContain("script-src 'none';");
    expect(quoted.html).toMatch(/href="[^"]+\/quote\.css"/);
    expect((await visit(server, `/${plain.slug}`)).html).not.toContain("quote.css");
  });
});
