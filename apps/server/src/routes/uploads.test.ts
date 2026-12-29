import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import type {
  AppearanceThemesResponse,
  DeletePluginVersionsResponse,
  DeleteThemeVersionsResponse,
  PluginsResponse,
  RollbackPluginResponse,
  SystemStatusResponse,
  ThemeVersionResponse,
  UpdatePluginResponse,
  UploadPluginResponse,
  UploadThemeResponse,
} from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { zipOf } from "../test-data/zip.ts";
import { bootTestServer, errorOf, signInAdmin, signInAs, testFolder } from "../test-helpers.ts";

function pluginFiles(name: string, version: string, code = "export default {};\n") {
  return {
    "package.json": JSON.stringify({ name, version, type: "module" }),
    "plugin.json": JSON.stringify({
      name,
      version,
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Notes", translations: { es: "Notas" } },
      permissions: { tables: true },
      tables: { notes: { columns: { id: { type: "uuid", notNull: true } }, primaryKey: ["id"] } },
    }),
    "dist/index.js": code,
  };
}

/** A Liquid theme (ADR 0058): its files, nothing to run. */
const themeFiles = (name: string) => ({
  "package.json": JSON.stringify({ name, version: "2.0.0" }),
  "theme.json": JSON.stringify({ engines: { cms: ">=0.0.0" } }),
  "templates/index.liquid": "<main></main>",
});

/** A site whose data directory outlives one server, as a restart keeps it. */
function site(config: Record<string, unknown> = {}) {
  const folder = testFolder();
  const dataDir = join(folder, "data");
  let boots = 0;
  const boot = (extra: Record<string, unknown> = config) => {
    // A file per boot: a module once imported is not read again.
    const file = join(folder, `cms.config.${boots++}.ts`);
    writeFileSync(file, `export default ${JSON.stringify(extra)};\n`);
    return bootTestServer({
      CMS_SITE_DIR: folder,
      CMS_CONFIG_FILE: file,
      CMS_DATA_DIR: dataDir,
      // The same database too: a restart, not a new site.
      CMS_DATABASE_URL: `sqlite:${join(folder, "cms.db")}`,
    });
  };
  return { folder, dataDir, boot };
}

const upload = <T>(
  client: Awaited<ReturnType<typeof signInAdmin>>,
  path: string,
  zip: Uint8Array,
) => client.request<T>("POST", path, zip, { "content-type": "application/zip" });

describe("uploading themes and plugins (ADR 0044)", () => {
  it("keeps an uploaded plugin, nothing of it running, ready to install", async () => {
    const { dataDir, boot } = site();
    const server = await boot();
    const admin = await signInAdmin(server);
    const zip = zipOf(pluginFiles("@acme/notes", "1.0.0"));
    const stored = await upload<UploadPluginResponse>(admin, "/api/plugins/upload", zip);
    expect(stored.status).toBe(201);
    expect(stored.body).toMatchObject({
      status: "stored",
      plugin: "@acme/notes",
      version: "1.0.0",
    });
    const listed = stored.body.plugins.plugins.find((plugin) => plugin.name === "@acme/notes");
    expect(listed).toMatchObject({
      uploaded: true,
      bundled: false,
      source: "upload:@acme/notes@1.0.0",
      status: "available",
      running: false,
      problem: null,
      tables: ["notes"],
    });
    expect(
      existsSync(join(dataDir, "plugins", "@acme", "notes", "1.0.0", "dist", "index.js")),
    ).toBe(true);

    // The same files again: nothing changes. Other files under that version: refused.
    const again = await upload<UploadPluginResponse>(admin, "/api/plugins/upload", zip);
    expect(again.body).toMatchObject({ status: "alreadyStored", version: "1.0.0" });
    const changed = await upload(
      admin,
      "/api/plugins/upload",
      zipOf(pluginFiles("@acme/notes", "1.0.0", "export default { changed: true };\n")),
    );
    expect(changed.status).toBe(409);
    expect(errorOf(changed).issues?.[0]).toMatchObject({ code: "version_exists" });

    const installed = await admin.post<PluginsResponse>("/api/plugins/install", {
      plugin: "@acme/notes",
    });
    expect(installed.body.plugins.find((plugin) => plugin.name === "@acme/notes")).toMatchObject({
      status: "inactive",
      installedVersion: "1.0.0",
    });
    // Nothing is left in the temporary folder.
    expect(readdirSync(join(dataDir, "tmp", "packages"))).toEqual([]);

    // After a restart, the site still has it.
    const restarted = await signInAdmin(await boot());
    const after = await restarted.get<PluginsResponse>("/api/plugins");
    expect(after.body.plugins.find((plugin) => plugin.name === "@acme/notes")).toMatchObject({
      uploaded: true,
      status: "inactive",
      version: "1.0.0",
    });
  });

  it("keeps an uploaded theme, listed in Appearance to activate", async () => {
    const { boot } = site();
    const admin = await signInAdmin(await boot());
    const stored = await upload<UploadThemeResponse>(
      admin,
      "/api/appearance/themes/upload",
      zipOf(themeFiles("theme-dusk")),
    );
    expect(stored.status).toBe(201);
    expect(stored.body).toMatchObject({ status: "stored", theme: "theme-dusk", version: "2.0.0" });
    expect(stored.body.themes.themes.find((theme) => theme.name === "theme-dusk")).toMatchObject({
      uploaded: true,
      active: false,
      problem: null,
    });
    const listed = await admin.get<AppearanceThemesResponse>("/api/appearance/themes");
    expect(listed.body.themes.map((theme) => theme.name)).toContain("theme-dusk");
  });

  it("needs plugins:install, and allowUploads", async () => {
    const { dataDir, boot } = site();
    const server = await boot();
    const zip = zipOf(pluginFiles("@acme/notes", "1.0.0"));
    const editor = await signInAs(server, "editor");
    expect((await upload(editor, "/api/plugins/upload", zip)).status).toBe(403);
    expect((await upload(editor, "/api/appearance/themes/upload", zip)).status).toBe(403);

    const closed = await signInAdmin(await boot({ plugins: { allowUploads: false } }));
    const refused = await upload(closed, "/api/plugins/upload", zip);
    expect(refused.status).toBe(403);
    expect(errorOf(refused).message).toMatch(/allowUploads/);
    const theme = await upload(closed, "/api/appearance/themes/upload", zipOf(themeFiles("t")));
    expect(theme.status).toBe(403);
    expect(readdirSync(join(dataDir, "plugins"))).toEqual([]);
  });

  it("refuses a zip over 50 MB by its length, before reading it", async () => {
    const { boot } = site();
    const admin = await signInAdmin(await boot());
    const res = await admin.request("POST", "/api/plugins/upload", new Uint8Array(10), {
      "content-type": "application/zip",
      "content-length": String(50 * 1024 * 1024 + 1),
    });
    expect(res.status).toBe(413);
  });

  it("refuses what the deployment declares, and a theme uploaded as a plugin", async () => {
    const { folder, boot } = site();
    mkdirSync(join(folder, "notes", "dist"), { recursive: true });
    for (const [path, data] of Object.entries(pluginFiles("@acme/notes", "1.0.0"))) {
      writeFileSync(join(folder, "notes", path), data);
    }
    const admin = await signInAdmin(await boot({ plugins: { packages: ["./notes"] } }));
    const declared = await upload(
      admin,
      "/api/plugins/upload",
      zipOf(pluginFiles("@acme/notes", "2.0.0")),
    );
    expect(declared.status).toBe(409);
    expect(errorOf(declared).issues?.[0]).toMatchObject({ code: "package_declared" });
    const bundled = await upload(
      admin,
      "/api/plugins/upload",
      zipOf(pluginFiles("@coreleaf/plugin-sections", "9.0.0")),
    );
    expect(bundled.status).toBe(409);
    const theme = await upload(admin, "/api/plugins/upload", zipOf(themeFiles("theme-dusk")));
    expect(theme.status).toBe(400);
    expect(errorOf(theme).issues?.[0]).toMatchObject({ code: "package_kind" });
    const invalid = await upload(admin, "/api/plugins/upload", new Uint8Array([1, 2, 3]));
    expect(invalid.status).toBe(400);
  });

  it("uses the plugin of cms.config.ts when it later declares an uploaded one, and says so", async () => {
    const { folder, dataDir, boot } = site();
    const first = await boot();
    const admin = await signInAdmin(first);
    await upload(admin, "/api/plugins/upload", zipOf(pluginFiles("@acme/notes", "1.0.0")));
    await admin.post("/api/plugins/install", { plugin: "@acme/notes" });

    mkdirSync(join(folder, "notes", "dist"), { recursive: true });
    for (const [path, data] of Object.entries(pluginFiles("@acme/notes", "1.0.0"))) {
      writeFileSync(join(folder, "notes", path), data);
    }
    const server = await boot({ plugins: { packages: ["./notes"] } });
    const again = await signInAdmin(server);
    const listed = await again.get<PluginsResponse>("/api/plugins");
    expect(listed.body.plugins.find((plugin) => plugin.name === "@acme/notes")).toMatchObject({
      uploaded: false,
      source: "./notes",
      status: "inactive",
    });
    const system = await again.get<SystemStatusResponse>("/api/system/status");
    expect(system.body.notices).toContainEqual(
      expect.objectContaining({ code: "package_upload_ignored", subject: "plugin:@acme/notes" }),
    );
    // The uploaded versions are kept, unused.
    expect(existsSync(join(dataDir, "plugins", "@acme", "notes", "1.0.0"))).toBe(true);
  });

  it("updates an uploaded plugin to a newer uploaded version without a restart", async () => {
    const { boot } = site();
    const admin = await signInAdmin(await boot());
    await upload(admin, "/api/plugins/upload", zipOf(pluginFiles("@acme/notes", "1.0.0")));
    await admin.post("/api/plugins/install", { plugin: "@acme/notes" });
    await admin.post("/api/plugins/approve", { plugin: "@acme/notes" });
    expect((await admin.post("/api/plugins/activate", { plugin: "@acme/notes" })).status).toBe(200);

    const next = pluginFiles("@acme/notes", "1.1.0");
    const manifest = JSON.parse(next["plugin.json"]) as Record<string, unknown>;
    next["plugin.json"] = JSON.stringify({
      ...manifest,
      permissions: { tables: true, "content:read": { collections: ["posts"] } },
    });
    const stored = await upload<UploadPluginResponse>(admin, "/api/plugins/upload", zipOf(next));
    const listed = stored.body.plugins.plugins.find((plugin) => plugin.name === "@acme/notes");
    // The installed plugin keeps its version until it is updated.
    expect(listed).toMatchObject({ version: "1.0.0", updates: ["1.1.0"], running: true });

    const body = { plugin: "@acme/notes", version: "1.1.0" };
    const dry = await admin.post<UpdatePluginResponse>("/api/plugins/update", body);
    expect(dry.body).toEqual({
      status: "needsConfirmation",
      version: "1.1.0",
      permissions: [{ permission: "content:read", scope: ["posts"] }],
      steps: [],
      content: [],
    });
    const done = await admin.post<UpdatePluginResponse>("/api/plugins/update", {
      ...body,
      confirm: true,
    });
    expect(done.status).toBe(200);
    expect(
      done.body.status === "updated" &&
        done.body.plugins.plugins.find((plugin) => plugin.name === "@acme/notes"),
    ).toMatchObject({
      version: "1.1.0",
      installedVersion: "1.1.0",
      status: "active",
      running: true,
      unapproved: [],
      updates: [],
    });
    const system = await admin.get<SystemStatusResponse>("/api/system/status");
    expect(system.body.notices).toContainEqual(
      expect.objectContaining({ code: "restart_recommended", subject: "plugin:@acme/notes" }),
    );
    // Rolled back: its tables did not change, so nothing is restored and nothing is lost.
    const back = await admin.post<RollbackPluginResponse>("/api/plugins/rollback", {
      plugin: "@acme/notes",
    });
    expect(back.body).toEqual({
      status: "needsConfirmation",
      version: "1.0.0",
      tables: "plan",
      lost: [],
      steps: [],
      content: [],
    });
    const rolled = await admin.post<RollbackPluginResponse>("/api/plugins/rollback", {
      plugin: "@acme/notes",
      confirm: true,
    });
    expect(
      rolled.body.status === "rolledBack" &&
        rolled.body.plugins.plugins.find((plugin) => plugin.name === "@acme/notes"),
    ).toMatchObject({ version: "1.0.0", running: true, rollback: null, updates: ["1.1.0"] });
    const versions = await admin.post<DeletePluginVersionsResponse>(
      "/api/plugins/delete-versions",
      { plugin: "@acme/notes" },
    );
    expect(versions.body).toEqual({
      status: "needsConfirmation",
      versions: [],
      endsRollback: false,
    });
    // The bundled plugin is the deployment's: it is not updated from here.
    const bundled = await admin.post("/api/plugins/update", {
      plugin: "@coreleaf/plugin-sections",
      version: "9.0.0",
    });
    expect(bundled.status).toBe(409);
  });

  describe("the versions of an uploaded theme", () => {
    /** A version of theme-aurora: 1.0.0 offers the "landing" template and an accent token. */
    const aurora = (version: string, css: string) => {
      const old = version === "1.0.0";
      return {
        "package.json": JSON.stringify({ name: "theme-aurora", version }),
        "theme.json": JSON.stringify({
          engines: { cms: ">=0.0.0" },
          tokens: { colors: old ? { accent: "#123456" } : {} },
          ...(old && { namedTemplates: { pages: { landing: { label: "Landing" } } } }),
          ...(!old && { menuLocations: { footer: { label: "Footer" } } }),
          assets: [{ path: "./style.css" }],
        }),
        "templates/index.liquid": `<main>${version}</main>`,
        ...(old && { "templates/pages/landing.liquid": "<main></main>" }),
        "style.css": css,
      };
    };
    const THEMES = "/api/appearance/themes";

    /** The stylesheet of the theme on the home page, as an anonymous visitor gets it. */
    async function stylesheet(server: Awaited<ReturnType<ReturnType<typeof site>["boot"]>>) {
      const res = await server.app.request("/");
      const html = await res.text();
      return /href="([^"]*style[^"]*\.css)"/.exec(html)?.[1] ?? null;
    }

    it("updates the active theme after a dry run, empties the cache, and rolls back", async () => {
      const { boot } = site();
      const server = await boot();
      const admin = await signInAdmin(server);
      await upload(admin, `${THEMES}/upload`, zipOf(aurora("1.0.0", "a{}")));
      const first = await admin.post(`${THEMES}/activate`, {
        theme: "theme-aurora",
        confirm: true,
      });
      expect(first.status).toBe(200);
      await server.entries.create(
        "pages",
        { values: { title: "Home" }, slug: "home", template: "landing" },
        { actor: SYSTEM_ACTOR },
      );
      await admin.put("/api/appearance/tokens", { overrides: { colors: { accent: "#654321" } } });
      const before = await stylesheet(server);
      expect(before).not.toBeNull();

      const stored = await upload<UploadThemeResponse>(
        admin,
        `${THEMES}/upload`,
        zipOf(aurora("1.1.0", "b{}")),
      );
      const listed = stored.body.themes.themes.find((theme) => theme.name === "theme-aurora");
      // The active theme keeps its version until it is updated.
      expect(listed).toMatchObject({
        version: "1.0.0",
        versions: { pinned: true, updates: ["1.1.0"], rollback: null },
      });

      const body = { theme: "theme-aurora", version: "1.1.0" };
      const dry = await admin.post<ThemeVersionResponse>(`${THEMES}/update`, body);
      expect(dry.body).toEqual({
        status: "preview",
        from: "1.0.0",
        to: "1.1.0",
        templates: [{ collection: "pages", template: "landing", count: 1 }],
        unassignedLocations: [{ name: "footer", label: "Footer", translations: {} }],
        tokens: ["colors.accent"],
      });
      expect(await stylesheet(server)).toBe(before);
      const done = await admin.post<ThemeVersionResponse>(`${THEMES}/update`, {
        ...body,
        confirm: true,
      });
      expect(done.status).toBe(200);
      const after = await stylesheet(server);
      expect(after).not.toBe(before);
      // The old file's URL is gone, with nothing to do by hand.
      expect((await server.app.request(before ?? "")).status).toBe(404);
      expect(await (await server.app.request("/")).text()).toContain("1.1.0");
      // A theme is files (ADR 0058): its new version needs no restart.
      const system = await admin.get<SystemStatusResponse>("/api/system/status");
      expect(system.body.notices.map((notice) => notice.code)).not.toContain("restart_recommended");
      expect(system.body.theme.restartRequired).toBe(false);

      // The token override is kept: it is used again with the version that has it.
      const back = await admin.post<ThemeVersionResponse>(`${THEMES}/rollback`, {
        theme: "theme-aurora",
        confirm: true,
      });
      expect(back.status).toBe(200);
      expect(await (await server.app.request("/")).text()).toContain("1.0.0");
      const rolledBack = await admin.get<AppearanceThemesResponse>(THEMES);
      expect(
        rolledBack.body.themes.find((theme) => theme.name === "theme-aurora")?.versions,
      ).toMatchObject({ updates: ["1.1.0"], rollback: null });
      const tokens = await admin.get<{ tokens: { name: string; override: unknown }[] }>(
        "/api/appearance/tokens",
      );
      expect(tokens.body.tokens.find((token) => token.name === "accent")?.override).toBe("#654321");
    });

    it("keeps its fixed version across a restart", async () => {
      const { boot } = site();
      const admin = await signInAdmin(await boot());
      await upload(admin, `${THEMES}/upload`, zipOf(aurora("1.0.0", "a{}")));
      await admin.post(`${THEMES}/activate`, { theme: "theme-aurora", confirm: true });
      await upload(admin, `${THEMES}/upload`, zipOf(aurora("1.1.0", "b{}")));
      const restarted = await boot();
      expect(await (await restarted.app.request("/")).text()).toContain("1.0.0");
    });

    it("needs plugins:install, and refuses a theme the deployment installs", async () => {
      const { boot } = site();
      const server = await boot();
      const admin = await signInAdmin(server);
      const editor = await signInAs(server, "editor");
      await upload(admin, `${THEMES}/upload`, zipOf(aurora("1.0.0", "a{}")));
      const body = { theme: "theme-aurora", version: "1.0.0" };
      expect((await editor.post(`${THEMES}/update`, body)).status).toBe(403);
      expect((await editor.post(`${THEMES}/rollback`, body)).status).toBe(403);
      expect(
        (await editor.post(`${THEMES}/delete-versions`, { theme: "theme-aurora" })).status,
      ).toBe(403);
      const bundled = await admin.post(`${THEMES}/update`, {
        theme: "@coreleaf/theme-base",
        version: "9.0.0",
      });
      expect(bundled.status).toBe(409);
    });

    it("deletes its previous versions after saying which, and that it ends the rollback", async () => {
      const { dataDir, boot } = site();
      const admin = await signInAdmin(await boot());
      await upload(admin, `${THEMES}/upload`, zipOf(aurora("1.0.0", "a{}")));
      await upload(admin, `${THEMES}/upload`, zipOf(aurora("1.1.0", "b{}")));
      await admin.post(`${THEMES}/activate`, { theme: "theme-aurora", confirm: true });
      const dry = await admin.post<DeleteThemeVersionsResponse>(`${THEMES}/delete-versions`, {
        theme: "theme-aurora",
      });
      expect(dry.body).toEqual({
        status: "needsConfirmation",
        versions: ["1.0.0"],
        endsRollback: true,
      });
      const done = await admin.post<DeleteThemeVersionsResponse>(`${THEMES}/delete-versions`, {
        theme: "theme-aurora",
        confirm: true,
      });
      expect(done.body.status).toBe("deleted");
      expect(readdirSync(join(dataDir, "themes", "theme-aurora")).sort()).toEqual([
        "1.1.0",
        "1.1.0.json",
      ]);
    });
  });
});
