import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bootTestServer, signInAdmin, signInAs, testFolder } from "../test-helpers.ts";

const NAME = "@acme/inbox";

interface Fixture {
  capabilities?: unknown[];
  routeCapability?: string;
}

/** A plugin with its own capability, and a route that needs it. */
function inboxPlugin(dir: string, fixture: Fixture = {}) {
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: NAME, version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name: NAME,
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Forms" },
      namespace: "inbox",
      permissions: { "api:routes": true },
      capabilities: fixture.capabilities ?? [
        {
          name: "inbox:submissions",
          label: {
            label: "See and delete submissions",
            translations: { es: "Ver y borrar envíos" },
          },
        },
      ],
    }),
  );
  const zod = JSON.stringify(import.meta.resolve("zod"));
  writeFileSync(
    join(dir, "dist", "index.js"),
    `import { z } from ${zod};
export default {
  routes: [
    { method: "GET", path: "/submissions", summary: "Submissions",
      access: { capability: ${JSON.stringify(fixture.routeCapability ?? "inbox:submissions")} },
      response: { kind: "json", status: 200, schema: z.object({ count: z.number() }) },
      handler: () => ({ count: 3 }) },
  ],
};
`,
  );
}

async function site(fixture?: Fixture) {
  const folder = testFolder();
  inboxPlugin(join(folder, "inbox"), fixture);
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ plugins: { packages: ["./inbox"] } })};\n`,
  );
  const server = await bootTestServer({ CMS_SITE_DIR: folder });
  const admin = await signInAdmin(server);
  const body = { plugin: NAME };
  await admin.post("/api/plugins/install", body);
  await admin.post("/api/plugins/approve", body);
  const activated = await admin.post("/api/plugins/activate", body);
  return { server, admin, activated };
}

type PluginsBody = {
  plugins: { name: string; capabilities: { name: string; label: { label: string } }[] }[];
};

describe("a plugin's own capabilities (ADR 0009)", () => {
  it("exist while it runs, held by the admin only", async () => {
    const { server, admin } = await site();
    const editor = await signInAs(server, "editor");
    expect((await admin.get("/api/plugins/@acme/inbox/submissions")).body).toEqual({ count: 3 });
    expect((await editor.get("/api/plugins/@acme/inbox/submissions")).status).toBe(403);
    const me = async () =>
      ((await admin.get<{ capabilities: string[] }>("/api/me")).body.capabilities ?? []).filter(
        (capability) => capability.startsWith("inbox:"),
      );
    expect(await me()).toEqual(["inbox:submissions"]);
    const view = async () =>
      (await admin.get<PluginsBody>("/api/plugins")).body.plugins.find((one) => one.name === NAME)
        ?.capabilities;
    expect(await view()).toEqual([
      {
        name: "inbox:submissions",
        label: { label: "See and delete submissions", translations: { es: "Ver y borrar envíos" } },
      },
    ]);

    // Deactivated: the capability is gone from the admin, and its routes are not served.
    await admin.post("/api/plugins/deactivate", { plugin: NAME, confirm: true });
    expect(await me()).toEqual([]);
    expect(await view()).toEqual([]);
    expect((await admin.get("/api/plugins/@acme/inbox/submissions")).status).toBe(404);
    // Active again: back.
    await admin.post("/api/plugins/activate", { plugin: NAME });
    expect(await me()).toEqual(["inbox:submissions"]);
  });

  it("are the only names a route may need besides the core's", async () => {
    const { activated } = await site({ routeCapability: "inbox:export" });
    expect(activated.status).toBe(422);
    expect(JSON.stringify(activated.body)).toContain(
      'The route GET /submissions needs \\"inbox:export\\": declare it in plugin.json capabilities',
    );
  });
});
