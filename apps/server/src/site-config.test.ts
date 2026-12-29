import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readLocaleSettings, SYSTEM_ACTOR } from "@coreleaf/core";
import { sessionOf } from "@coreleaf/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "./boot.ts";
import { loadConfig } from "./config.ts";
import { loadSiteConfig } from "./site-config.ts";

const SECRET = "a-test-secret-with-at-least-32-characters";

/** Inside the package, so the config can import `@coreleaf/plugin-kit` like a site does. */
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(import.meta.dirname, "..", ".test-site-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

let written = 0;
/** A new file name each time: imported modules are cached by URL. */
function writeSite(config: string, extra: Record<string, string> = {}): string {
  for (const [name, content] of Object.entries(extra)) writeFileSync(join(dir, name), content);
  written += 1;
  const file = join(dir, `cms.config.${written}.ts`);
  writeFileSync(file, config);
  return file;
}

const SITE = `import { defineConfig } from "@coreleaf/plugin-kit";
import { events } from "./events.ts";

export default defineConfig({
  collections: [events],
  settings: { "posts.permalink": "/blog/:slug" },
});
`;
const EVENTS = `import { defineCollection } from "@coreleaf/plugin-kit";

type Label = string;
const label: Label = "Events";

export const events = defineCollection({
  slug: "events",
  labels: { singular: "Event", plural: label },
  fields: [{ name: "title", label: "Title", type: "text", required: true }],
});
`;

describe("loadSiteConfig", () => {
  const logger = { info: vi.fn(), warn: vi.fn() };

  it("loads cms.config.ts and the local .ts files it imports, warning about what it says the old way", async () => {
    const file = writeSite(SITE, { "events.ts": EVENTS });
    const config = await loadSiteConfig(file, logger);
    expect(config.collections.map((c) => c.slug)).toEqual(["events"]);
    expect(config.settings).toEqual({ "plugin.@coreleaf/plugin-posts.permalink": "/blog/:slug" });
    expect(logger.warn).toHaveBeenCalledWith(
      `${file}: The setting "posts.permalink" is deprecated: use "plugin.@coreleaf/plugin-posts.permalink" in cms.config.ts`,
    );
  });

  /** Loads a config with the server's loader in plain Node, as `pnpm dev` and `start` do. */
  function inNode(file: string): string {
    const loader = join(import.meta.dirname, "site-config.ts");
    try {
      return execFileSync(
        process.execPath,
        [
          "--conditions=development",
          "--input-type=module",
          "-e",
          `const { loadSiteConfig } = await import(${JSON.stringify(loader)});
           const config = await loadSiteConfig(${JSON.stringify(file)}, { info() {}, warn() {} });
           console.log(config.collections.map((c) => c.slug).join(","));`,
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ).trim();
    } catch (error) {
      return String((error as { stderr?: unknown }).stderr);
    }
  }

  it("loads it in plain Node, with type stripping", () => {
    expect(inNode(writeSite(SITE, { "events.ts": EVENTS }))).toBe("events");
  });

  it("explains what Node cannot run", () => {
    const file = writeSite(`enum Color { Red }\nexport default { collections: [] };\n`);
    expect(inNode(file)).toMatch(/erasable TypeScript/);
  });

  it("works without the file and refuses invalid configs", async () => {
    const missing = await loadSiteConfig(join(dir, "nope.ts"), logger);
    expect(missing.collections).toEqual([]);
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringMatching(/the bundled plugins' content types only/),
    );
    await expect(loadSiteConfig(writeSite("export const x = 1;\n"), logger)).rejects.toThrow(
      /no default export/,
    );
    await expect(
      loadSiteConfig(writeSite("export default { pages: false };\n"), logger),
    ).rejects.toThrow(/declared by the bundled plugin @coreleaf\/plugin-pages/);
  });
});

describe("boot with cms.config.ts", () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.close()));
  });

  async function boot(file: string, env: Record<string, string> = {}) {
    const logger = { info: vi.fn(), warn: vi.fn() };
    const config = loadConfig({
      CMS_DATA_DIR: join(dir, "data"),
      CMS_DATABASE_URL: `sqlite:${join(dir, "cms.db")}`,
      CMS_AUTH_SECRET: SECRET,
      CMS_UPLOADS_DIR: join(dir, "uploads"),
      CMS_CONFIG_FILE: file,
      ...env,
    });
    const server = await createServer(config, { logger });
    servers.push(server);
    return { server, logger };
  }

  it("registers the site's collections and reports shared patterns and disabled posts", async () => {
    const shared = `export default {
  collections: [{
    slug: "notes",
    labels: { singular: "Note", plural: "Notes" },
    fields: [{ name: "title", label: "Title", type: "text" }],
    routing: { pattern: "/:slug" },
  }],
};
`;
    const { server, logger } = await boot(writeSite(shared));
    expect(
      server.registry.collections
        .list()
        .map((c) => c.collection.slug)
        .sort(),
    ).toEqual(["notes", "pages", "posts"]);
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringMatching(/Collections notes, posts share the URL pattern \/:slug/),
    );
    await server.close();
    servers.splice(0);

    const offFile = writeSite("export default { posts: false };\n");
    const { server: off, logger: offLogger } = await boot(offFile);
    // posts: false turns the posts plugin off (ADR 0045): its content types are kept, not served.
    expect(off.registry.collections.get("posts")).toMatchObject({
      source: "plugin",
      owner: "@coreleaf/plugin-posts",
    });
    expect(off.registry.isServed("collection", "posts")).toBe(false);
    expect(offLogger.warn).toHaveBeenCalledWith(
      `${offFile}: posts: false is deprecated: use plugins: { disabled: ["@coreleaf/plugin-posts"] } in cms.config.ts`,
    );
    const [posts] = (await off.plugins.list({ actor: SYSTEM_ACTOR })).filter(
      (plugin) => plugin.name === "@coreleaf/plugin-posts",
    );
    expect(posts).toMatchObject({ status: "inactive", locked: "config", running: false });
    await expect(
      off.plugins.activate("@coreleaf/plugin-posts", { actor: SYSTEM_ACTOR }),
    ).rejects.toThrow(/turned off in cms.config.ts/);
    // No collection is the site's index (ADR 0046): no feed, and no link to one.
    expect(off.registry.indexCollection()).toBeNull();
    expect((await off.app.request("http://localhost:3000/feed.xml")).status).toBe(404);
    // Nor a front page until one is chosen in Reading: the theme's 404 (ADR 0046).
    const home = await off.app.request("http://localhost:3000/");
    expect(home.status).toBe(404);
    expect(await home.text()).not.toContain("application/rss+xml");
  });

  it("passes the media limits of the site to the media service", async () => {
    const site = `export default {
  settings: { "media.allowedMimeTypes": ["application/pdf"], "media.pdfDisposition": "inline" },
};
`;
    const { server } = await boot(writeSite(site));
    const pdf = new TextEncoder().encode("%PDF-1.7\n...");
    const item = await server.media.upload(
      { filename: "menu.pdf", mime: "application/pdf", body: pdf },
      { actor: SYSTEM_ACTOR },
    );
    const served = await server.media.serve(item.storageKey);
    expect(served.disposition).toBe("inline");
    let size = 0;
    for await (const chunk of served.body) size += chunk.byteLength;
    expect(size).toBe(pdf.byteLength);
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    await expect(
      server.media.upload(
        { filename: "a.png", mime: "image/png", body: png },
        { actor: SYSTEM_ACTOR },
      ),
    ).rejects.toThrow(/not accepted/);
  });

  it("reads the media limits on each upload, as the admin changes them", async () => {
    const { server } = await boot(writeSite("export default {};\n"));
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    const upload = () =>
      server.media.upload(
        { filename: "a.png", mime: "image/png", body: png },
        { actor: SYSTEM_ACTOR },
      );
    await expect(upload()).resolves.toBeDefined();
    await server.settings.update({ "media.maxBytes": 4 }, { actor: SYSTEM_ACTOR });
    await expect(upload()).rejects.toThrow(/larger than the maximum of 4 bytes/);
  });

  it("refuses invalid media limits, and says where the retired keys moved", async () => {
    const site = 'export default { settings: { "media.maxBytes": 0 } };\n';
    await expect(boot(writeSite(site))).rejects.toThrow(/settings\.media\.maxBytes/);
    const retired = "export default { media: { limits: { maxBytes: 1 } } };\n";
    await expect(boot(writeSite(retired))).rejects.toThrow(/"media\.maxBytes"/);
  });

  it("keeps media.maxBytes under the hard limit, CMS_MAX_UPLOAD_BYTES", async () => {
    const above = 'export default { settings: { "media.maxBytes": 2000 } };\n';
    await expect(boot(writeSite(above), { CMS_MAX_UPLOAD_BYTES: "1000" })).rejects.toThrow(
      /settings\.media\.maxBytes.*up to 1000 bytes/s,
    );
    const { server } = await boot(writeSite("export default {};\n"), {
      CMS_MAX_UPLOAD_BYTES: "1000",
    });
    // The default (10 MB) is above it: the limit wins.
    expect(await server.settings.value("media.maxBytes")).toBe(1000);
    await expect(
      server.settings.update({ "media.maxBytes": 1001 }, { actor: SYSTEM_ACTOR }),
    ).rejects.toMatchObject({ issues: [{ path: ["media.maxBytes"] }] });
  });

  it("needs CMS_CONFIRM_DESTRUCTIVE to move published posts", async () => {
    const first = await boot(writeSite("export default {};\n"));
    const { createEntriesService } = await import("@coreleaf/core");
    const entries = createEntriesService({
      database: first.server.database,
      registry: first.server.registry,
    });
    await entries.create(
      "posts",
      { values: { title: "Hello" }, status: "published" },
      { actor: SYSTEM_ACTOR },
    );
    await first.server.close();
    servers.splice(0);

    // The permalink locked in cms.config.ts moves published posts only with CMS_CONFIRM_DESTRUCTIVE.
    const moved = writeSite(
      'export default { settings: { "plugin.@coreleaf/plugin-posts.permalink": "/blog/:slug" } };\n',
    );
    const waiting = await boot(moved);
    expect(waiting.server.registry.isServed("collection", "posts")).toBe(false);
    expect(waiting.logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(/"@coreleaf\/plugin-posts" is not loaded: .*CMS_CONFIRM_DESTRUCTIVE/),
    );
    await waiting.server.close();
    servers.splice(0);
    const confirmed = await boot(moved, { CMS_CONFIRM_DESTRUCTIVE: "1" });
    expect(confirmed.server.registry.isServed("collection", "posts")).toBe(true);
    const page = await confirmed.server.app.request("http://localhost:3000/blog/hello");
    expect(page.status).toBe(200);
  });

  it("locks the settings of cms.config.ts and stores them", async () => {
    const site = writeSite(
      'export default { settings: { siteName: "Shop", defaultLocale: "es", enabledLocales: ["es"] } };\n',
    );
    const { server } = await boot(site);
    const views = await server.settings.list({ actor: SYSTEM_ACTOR });
    expect(views.find((v) => v.key === "siteName")).toMatchObject({ locked: true, value: "Shop" });
    expect(await readLocaleSettings(sessionOf(server.database))).toEqual({
      defaultLocale: "es",
      enabledLocales: ["es"],
    });
  });

  it("refuses unknown or invalid settings, naming the file", async () => {
    const site = writeSite(
      'export default { settings: { siteNam: "Shop", defaultLocale: "EN" } };\n',
    );
    await expect(boot(site)).rejects.toThrow(
      /Invalid settings in .*cms\.config\.\d+\.ts:\n- settings\.defaultLocale: .*\n- settings\.siteNam: Unknown setting/,
    );
  });
});
