import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import type { PluginAdminResponse } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { anonymous, bootTestServer, signInAdmin, signInAs, testFolder } from "../test-helpers.ts";

const system = { actor: SYSTEM_ACTOR };
const PAGE =
  'import { jsx } from "react/jsx-runtime";\nexport default () => jsx("p", { children: "Reports" });\n';

/** A plugin with an admin page for admins, one for editors, and a dashboard slot. */
function site() {
  const folder = testFolder();
  const dir = join(folder, "reports");
  mkdirSync(join(dir, "dist"), { recursive: true });
  mkdirSync(join(dir, "admin"));
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "@acme/reports", version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name: "@acme/reports",
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Reports", translations: { es: "Informes" } },
      permissions: { "admin:ui": true },
      admin: {
        pages: [
          {
            name: "settings",
            label: { label: "Report settings" },
            capability: "settings:manage",
            module: "./admin/settings.js",
          },
          {
            name: "reports",
            label: { label: "Reports", translations: { es: "Informes" } },
            capability: "content:edit",
            module: "./admin/reports.js",
          },
        ],
        slots: [{ slot: "dashboard", module: "./admin/reports.js" }],
      },
    }),
  );
  writeFileSync(join(dir, "dist", "index.js"), "export default {};\n");
  writeFileSync(join(dir, "admin", "reports.js"), PAGE);
  writeFileSync(join(dir, "admin", "settings.js"), PAGE);
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ plugins: { packages: ["./reports"] } })};\n`,
  );
  return { CMS_SITE_DIR: folder };
}

describe("plugins' admin code (ADR 0037)", () => {
  it("lists the running plugins' pages by capability, slots and modules, and serves the modules", async () => {
    const server = await bootTestServer(site());
    const admin = await signInAdmin(server);
    // The bundled plugins' admin code is listed too; this test is about its own plugin.
    const listed = async (client: typeof admin) =>
      (await client.get<PluginAdminResponse>("/api/plugins/admin")).body.plugins.filter(
        (plugin) => plugin.name === "@acme/reports",
      );
    expect(await listed(admin)).toEqual([]);
    for (const step of ["install", "approve", "activate"] as const) {
      await server.plugins[step]("@acme/reports", system);
    }

    const all = await listed(admin);
    expect(all).toEqual([
      {
        name: "@acme/reports",
        label: { label: "Reports", translations: { es: "Informes" } },
        pages: [
          {
            name: "settings",
            label: { label: "Report settings", translations: {} },
            url: expect.any(String),
          },
          {
            name: "reports",
            label: { label: "Reports", translations: { es: "Informes" } },
            url: expect.any(String),
          },
        ],
        slots: [{ slot: "dashboard", url: expect.any(String) }],
        blockEditors: {},
      },
    ]);
    // An editor sees only the page its capabilities open; a member none.
    const editor = await signInAs(server, "editor");
    const own = (await listed(editor))[0];
    expect(own?.pages.map((page) => page.name)).toEqual(["reports"]);
    const member = await signInAs(server, "member");
    const none = (await listed(member))[0];
    expect(none?.pages).toEqual([]);
    // The forms plugin's pages are the admin's; its block's editor is whoever edits a page's.
    const forms = (await editor.get<PluginAdminResponse>("/api/plugins/admin")).body.plugins.find(
      (plugin) => plugin.name === "@coreleaf/plugin-forms",
    );
    expect([forms?.pages, Object.keys(forms?.blockEditors ?? {})]).toEqual([[], ["forms/form"]]);
    expect((await anonymous(server).get("/api/plugins/admin")).status).toBe(401);

    // The module, as a script, immutable.
    const url = all[0]?.pages[1]?.url ?? "";
    expect(url).toMatch(/^\/assets\/plugin\/[^/]+\/[0-9a-f]{16}\/admin\/reports\.js$/);
    const res = await server.app.request(url);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/javascript/);
    expect(await res.text()).toBe(PAGE);

    // Deactivated: gone at once.
    await server.plugins.deactivate("@acme/reports", system);
    expect(await listed(admin)).toEqual([]);
  });
});
