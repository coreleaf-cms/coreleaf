import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import type { PluginContext } from "@coreleaf/plugin-kit";
import { describe, expect, it } from "vitest";
import { bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";

/** What the fixture plugin leaves for the test: its context and the errors of its rules. */
interface Probe {
  context: PluginContext;
  errors: { source: string; code: unknown; message: string }[];
}
const probe = () => (globalThis as { cmsRedirectProbe?: Probe }).cmsRedirectProbe;

function redirectsPlugin(dir: string, permission = true) {
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "@acme/moved", version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name: "@acme/moved",
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Moved" },
      permissions: permission ? { redirects: true } : {},
    }),
  );
  writeFileSync(
    join(dir, "dist", "index.js"),
    `const rules = [
  { source: "/old-about", destination: "/about" },
  { source: "/about", destination: "/elsewhere" },
  { source: "/legacy", match: "prefix", destination: "/about" },
  { source: "/later", destination: "/about", status: 302 },
];
export default {
  async activate(context) {
    const errors = [];
    if ((await context.redirects.list()).length === 0) {
      for (const rule of rules) {
        try {
          await context.redirects.add(rule);
        } catch (error) {
          errors.push({ source: rule.source, code: error.issues?.[0]?.code ?? error.code, message: error.message });
        }
      }
    }
    globalThis.cmsRedirectProbe = { context, errors };
  },
};
`,
  );
}

describe("plugins' redirect rules on the public site (redirects, ADR 0038)", () => {
  it("redirects paths no route holds, refuses a published page's, and marks one a page took later", async () => {
    const folder = testFolder();
    redirectsPlugin(join(folder, "moved"));
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({ plugins: { packages: ["./moved"] } })};\n`,
    );
    const server = await bootTestServer({ CMS_SITE_DIR: folder });
    const system = { actor: SYSTEM_ACTOR };
    await server.entries.create(
      "pages",
      { values: { title: "About" }, status: "published" },
      system,
    );
    const admin = await signInAdmin(server);
    for (const step of ["install", "approve", "activate"]) {
      await admin.post(`/api/plugins/${step}`, { plugin: "@acme/moved" });
    }
    expect(probe()?.errors).toEqual([
      {
        source: "/about",
        code: "redirect_live_path",
        message: 'Invalid input: source: "/about" is a published page',
      },
    ]);

    const visit = (path: string) => server.app.request(path, { redirect: "manual" });
    // The rule's destination, never the request's query string.
    const moved = await visit("/old-about?utm_source=x");
    expect(moved.status).toBe(301);
    expect(moved.headers.get("location")).toBe("http://localhost:3000/about");
    const deep = await visit("/legacy/a/b");
    expect(deep.status).toBe(301);
    expect(deep.headers.get("location")).toBe("http://localhost:3000/about/a/b");
    expect((await visit("/later")).status).toBe(302);
    expect((await visit("/about")).status).toBe(200);

    // A page published later takes the path: the route wins, the rule is shadowed.
    await server.entries.create(
      "pages",
      { values: { title: "Later" }, status: "published" },
      system,
    );
    expect((await visit("/later")).status).toBe(200);
    const listed = await probe()?.context.redirects.list();
    expect(listed?.map((rule) => [rule.source, rule.shadowed])).toEqual([
      ["/later", true],
      ["/legacy", false],
      ["/old-about", false],
    ]);

    // Kept while the plugin is deactivated, but not applied.
    await admin.post("/api/plugins/deactivate", { plugin: "@acme/moved" });
    expect((await visit("/old-about")).status).toBe(404);
    await admin.post("/api/plugins/activate", { plugin: "@acme/moved" });
    expect((await visit("/old-about")).status).toBe(301);

    // Deleted with the plugin's data, after the dry run counts them.
    await admin.post("/api/plugins/deactivate", { plugin: "@acme/moved" });
    const dry = await admin.post("/api/plugins/uninstall", {
      plugin: "@acme/moved",
      deleteData: true,
    });
    expect(dry.body).toMatchObject({ status: "needsConfirmation", redirects: 3 });
  });

  it("is refused without the redirects permission", async () => {
    const folder = testFolder();
    redirectsPlugin(join(folder, "moved"), false);
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({ plugins: { packages: ["./moved"] } })};\n`,
    );
    const server = await bootTestServer({ CMS_SITE_DIR: folder });
    const admin = await signInAdmin(server);
    await admin.post("/api/plugins/install", { plugin: "@acme/moved" });
    await admin.post("/api/plugins/approve", { plugin: "@acme/moved" });
    const activated = await admin.post("/api/plugins/activate", { plugin: "@acme/moved" });
    expect(JSON.stringify(activated.body)).toMatch(/has no permission \\"redirects\\"/);
    expect((await server.app.request("/old-about")).status).toBe(404);
  });
});
