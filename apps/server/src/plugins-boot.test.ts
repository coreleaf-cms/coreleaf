import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readSiteNotices, SYSTEM_ACTOR } from "@coreleaf/core";
import { sessionOf } from "@coreleaf/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "./boot.ts";
import { loadConfig } from "./config.ts";

const SECRET = "a-test-secret-with-at-least-32-characters";
const system = { actor: SYSTEM_ACTOR };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(import.meta.dirname, "..", ".test-site-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The plugin `notes` at a version; each version is a new module URL. */
function writeNotes(version: string, module: string): void {
  const root = join(dir, "plugins", "notes");
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "notes", version, type: "module" }),
  );
  writeFileSync(
    join(root, "plugin.json"),
    JSON.stringify({
      name: "notes",
      version,
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Notes" },
    }),
  );
  writeFileSync(join(root, "dist", "index.js"), module);
}

describe("plugins at boot", () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.close()));
  });

  async function boot(env: Record<string, string> = {}) {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const file = join(dir, "cms.config.ts");
    writeFileSync(file, 'export default { plugins: { packages: ["./plugins/notes"] } };\n');
    const config = loadConfig({
      CMS_SITE_DIR: dir,
      CMS_DATABASE_URL: "sqlite:cms.db",
      CMS_AUTH_SECRET: SECRET,
      CMS_UPLOADS_DIR: "uploads",
      ...env,
    });
    const server = await createServer(config, { logger });
    servers.push(server);
    return { server, logger };
  }
  const close = async (server: Server) => {
    servers.splice(servers.indexOf(server), 1);
    await server.close();
  };

  it("boots with a plugin that fails, left deactivated with a notice; safe mode skips the others", async () => {
    writeNotes("1.0.0", "export default {};\n");
    const first = await boot();
    await first.server.plugins.install("notes", system);
    expect(await first.server.plugins.activate("notes", system)).toEqual({ status: "active" });
    await close(first.server);

    writeNotes("1.0.1", 'throw new Error("broken");\n');
    const broken = await boot();
    const state = (await broken.server.plugins.list(system)).find((p) => p.name === "notes");
    expect(state).toMatchObject({ name: "notes", status: "inactive", running: false });
    expect(state?.failure).toMatch(/broken/);
    const notices = await readSiteNotices(sessionOf(broken.server.database));
    expect(notices.map((notice) => notice.code)).toEqual(["plugin_failed"]);
    const response = await broken.server.app.request("/");
    expect(response.status).toBeLessThan(500);

    await close(broken.server);

    // Fixed on disk: a boot finds it, and an admin activates it again.
    writeNotes("1.0.2", "export default {};\n");
    const fixed = await boot();
    expect(await fixed.server.plugins.activate("notes", system)).toEqual({ status: "active" });
    expect(await readSiteNotices(sessionOf(fixed.server.database))).toEqual([]);
    await close(fixed.server);

    const safe = await boot({ CMS_SAFE_MODE: "1" });
    expect(safe.server.plugins.safeMode).toBe(true);
    const listed = await safe.server.plugins.list(system);
    expect(listed.find((p) => p.name === "notes")).toMatchObject({
      status: "active",
      running: false,
    });
    // A bundled plugin still runs in safe mode.
    expect(listed.find((p) => p.name === "@coreleaf/plugin-sections")).toMatchObject({
      status: "active",
      running: true,
    });
    expect(safe.logger.warn).toHaveBeenCalledWith(
      "Safe mode (CMS_SAFE_MODE): only the bundled plugins are loaded",
    );
  });
});
