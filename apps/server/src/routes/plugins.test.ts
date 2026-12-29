import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  ActivatePluginResponse,
  DeactivatePluginResponse,
  PluginsResponse,
  RestorePluginDataResponse,
  SettingsResponse,
  SystemStatusResponse,
  UninstallPluginResponse,
} from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { bootTestServer, errorOf, signInAdmin, signInAs, testFolder } from "../test-helpers.ts";

function writePlugin(dir: string, name: string, manifest: Record<string, unknown>, module: string) {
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
      label: { label: "Notes", translations: { es: "Notas" } },
      ...manifest,
    }),
  );
  writeFileSync(join(dir, "dist", "index.js"), module);
}

async function site() {
  const folder = testFolder();
  writePlugin(
    join(folder, "notes"),
    "@acme/notes",
    {
      permissions: { tables: true, "content:read": { collections: ["posts"] } },
      tables: {
        notes: {
          columns: { id: { type: "uuid", notNull: true }, body: { type: "text" } },
          primaryKey: ["id"],
        },
      },
    },
    'export default { async activate(context) { await context.tables.insert("notes", { id: crypto.randomUUID(), body: "hi" }); } };\n',
  );
  writePlugin(join(folder, "broken"), "broken", {}, 'throw new Error("<script>no</script>");\n');
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ plugins: { packages: ["./notes", "./broken"], allowUploads: false } })};\n`,
  );
  return bootTestServer({ CMS_SITE_DIR: folder });
}

describe("/api/plugins", () => {
  it("lists, installs, approves, activates, deactivates and uninstalls a plugin", async () => {
    const server = await site();
    const admin = await signInAdmin(server);
    const listed = await admin.get<PluginsResponse>("/api/plugins");
    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject({ safeMode: false, allowUploads: false, snapshots: [] });
    expect(listed.body.plugins.map((p) => [p.name, p.status])).toEqual([
      ["@acme/notes", "available"],
      // Bundled: on by default (phase 4 decision 8, ADR 0045).
      ["@coreleaf/plugin-forms", "active"],
      ["@coreleaf/plugin-map", "active"],
      ["@coreleaf/plugin-pages", "active"],
      ["@coreleaf/plugin-posts", "active"],
      ["@coreleaf/plugin-sections", "active"],
      ["@coreleaf/plugin-seo", "active"],
      ["broken", "available"],
    ]);
    expect(listed.body.plugins[0]).toMatchObject({
      label: { label: "Notes", translations: { es: "Notas" } },
      permissions: [
        { permission: "content:read", scope: ["posts"] },
        { permission: "tables", scope: [] },
      ],
      tables: ["notes"],
    });

    const body = { plugin: "@acme/notes" };
    expect(
      (await admin.post<PluginsResponse>("/api/plugins/install", body)).body.plugins[0],
    ).toMatchObject({
      status: "inactive",
      unapproved: ["content:read", "tables"],
    });
    expect((await admin.post<ActivatePluginResponse>("/api/plugins/activate", body)).body).toEqual({
      status: "needsApproval",
      permissions: ["content:read", "tables"],
    });
    await admin.post("/api/plugins/approve", body);
    const activated = await admin.post<ActivatePluginResponse>("/api/plugins/activate", body);
    expect(activated.status).toBe(200);
    expect(activated.body.status).toBe("active");

    const deactivated = await admin.post<DeactivatePluginResponse>("/api/plugins/deactivate", body);
    expect(deactivated.body.status).toBe("inactive");
    if (deactivated.body.status !== "inactive") throw new Error("not deactivated");
    expect(deactivated.body.plugins.plugins[0]).toMatchObject({
      status: "inactive",
      running: false,
    });

    const dryRun = await admin.post<UninstallPluginResponse>("/api/plugins/uninstall", {
      ...body,
      deleteData: true,
    });
    expect(dryRun.body).toEqual({
      status: "needsConfirmation",
      tables: [{ table: "cms_p_acme_notes_notes", rows: 1 }],
      settings: [],
      jobs: 0,
      redirects: 0,
      content: [],
    });
    const removed = await admin.post<UninstallPluginResponse>("/api/plugins/uninstall", {
      ...body,
      deleteData: true,
      confirm: true,
    });
    expect(removed.body.status).toBe("uninstalled");
    if (removed.body.status !== "uninstalled") return;
    const [copy] = removed.body.plugins.snapshots;
    expect(copy).toMatchObject({ plugin: "@acme/notes", kind: "drop", version: "1.0.0" });

    // Installed again: the copy is offered, its rows counted, and restored on confirmation.
    const again = await admin.post<PluginsResponse>("/api/plugins/install", body);
    expect(again.body.plugins.find((p) => p.name === "@acme/notes")?.restorable).toMatchObject({
      version: "1.0.0",
    });
    const offer = await admin.post<RestorePluginDataResponse>("/api/plugins/restore-data", body);
    expect(offer.body).toMatchObject({
      status: "needsConfirmation",
      version: "1.0.0",
      tables: [{ table: "cms_p_acme_notes_notes", rows: 1 }],
    });
    const restored = await admin.post<RestorePluginDataResponse>("/api/plugins/restore-data", {
      ...body,
      confirm: true,
    });
    expect(restored.body.status).toBe("restored");
    if (restored.body.status !== "restored") return;
    expect(
      restored.body.plugins.plugins.find((p) => p.name === "@acme/notes")?.restorable,
    ).toBeNull();
    const uninstalledAgain = await admin.post<UninstallPluginResponse>(
      "/api/plugins/uninstall",
      body,
    );
    expect(uninstalledAgain.body.status).toBe("uninstalled");
    const afterDelete = await admin.post<PluginsResponse>("/api/plugins/snapshots/delete", {
      id: copy?.id,
    });
    expect(afterDelete.body.snapshots).toEqual([]);
  });

  it("answers a plugin that fails with its failure as plain text, and shows it in System", async () => {
    const server = await site();
    const admin = await signInAdmin(server);
    await admin.post("/api/plugins/install", { plugin: "broken" });
    const res = await admin.post("/api/plugins/activate", { plugin: "broken" });
    expect(res.status).toBe(422);
    expect(errorOf(res)).toMatchObject({
      code: "plugin_failed",
      message:
        'The plugin "broken" failed to activate. The module failed to load: <script>no</script>',
    });
    const system = await admin.get<SystemStatusResponse>("/api/system/status");
    expect(system.body.safeMode).toBe(false);
    expect(system.body.notices.map((n) => [n.code, n.subject])).toEqual([
      ["plugin_failed", "plugin:broken"],
    ]);
  });

  it("is only for admins, and refuses an unknown plugin", async () => {
    const server = await site();
    const editor = await signInAs(server, "editor");
    expect((await editor.get("/api/plugins")).status).toBe(403);
    expect((await editor.post("/api/plugins/install", { plugin: "@acme/notes" })).status).toBe(403);
    const admin = await signInAdmin(server);
    const missing = await admin.post("/api/plugins/install", { plugin: "@acme/missing" });
    expect(missing.status).toBe(404);
  });

  it("gives a plugin's settings and secrets the site's settings API, locks and export (ADR 0039)", async () => {
    const folder = testFolder();
    writePlugin(
      join(folder, "mailer"),
      "@acme/mailer",
      {
        permissions: { settings: true },
        settings: [
          { name: "sender", label: "Sender", type: "email", default: "site@example.com" },
          { name: "region", label: "Region", type: "text" },
        ],
        secrets: [{ name: "apiKey", label: "API key", env: "ACME_MAILER_KEY" }],
        settingLabels: { sender: { es: "Remitente" } },
      },
      "export default {};\n",
    );
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({
        plugins: { packages: ["./mailer"] },
        settings: { "plugin.@acme/mailer.region": "eu" },
      })};\n`,
    );
    const server = await bootTestServer({ CMS_SITE_DIR: folder });
    const admin = await signInAdmin(server);
    const key = (name: string) => `plugin.@acme/mailer.${name}`;

    // The admin builds the form from the declaration, before the plugin is even installed.
    const listed = await admin.get<PluginsResponse>("/api/plugins");
    expect(listed.body.plugins.find((p) => p.name === "@acme/mailer")).toMatchObject({
      status: "available",
      settings: [{ name: "sender", type: "email" }, { name: "region" }],
      secrets: [{ name: "apiKey", label: "API key", env: "ACME_MAILER_KEY" }],
      settingLabels: { sender: { es: "Remitente" } },
    });

    const settings = await admin.get<SettingsResponse>("/api/settings");
    const byKey = new Map(settings.body.settings.map((setting) => [setting.key, setting]));
    expect(byKey.get(key("sender"))).toMatchObject({ value: "site@example.com", locked: false });
    expect(byKey.get(key("region"))).toMatchObject({ value: "eu", locked: true });
    expect(byKey.get(key("apiKey"))).toMatchObject({ value: null, secret: { available: false } });

    const refused = await admin.put("/api/settings", { values: { [key("sender")]: "nope" } });
    expect(refused.status).toBe(400);
    expect(errorOf(refused).issues?.map((issue) => issue.path)).toEqual([
      ["body", "values", key("sender")],
    ]);
    expect((await admin.put("/api/settings", { values: { [key("region")]: "us" } })).status).toBe(
      400,
    );
    await admin.put("/api/settings", {
      values: { [key("sender")]: "news@example.com", [key("apiKey")]: { $env: "ACME_MAILER_KEY" } },
    });

    // Exported as the core's: values, a reference for the secret, nothing locked.
    await admin.post("/api/config/export");
    const exported = JSON.parse(readFileSync(join(server.configDir, "settings.json"), "utf8"))
      .settings as Record<string, unknown>;
    expect(exported[key("sender")]).toBe("news@example.com");
    expect(exported[key("apiKey")]).toEqual({ $env: "ACME_MAILER_KEY" });
    expect(exported).not.toHaveProperty(key("region"));
  });
});
