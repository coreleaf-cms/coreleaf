import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";

const NAME = "@acme/hook";
const KEY = `plugin.${NAME}.webhookUrl`;

/** A plugin whose http:fetch takes its host from its setting, with a route that tries a URL. */
function hookPlugin(dir: string) {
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
      label: { label: "Hook" },
      permissions: {
        settings: true,
        "api:routes": true,
        "http:fetch": { hosts: { setting: "webhookUrl" } },
      },
      settings: [{ name: "webhookUrl", label: "Webhook URL", type: "url" }],
    }),
  );
  const zod = JSON.stringify(import.meta.resolve("zod"));
  writeFileSync(
    join(dir, "dist", "index.js"),
    `import { z } from ${zod};
export default {
  routes: [
    { method: "POST", path: "/send", summary: "Try a URL", access: { capability: "plugins:manage" },
      body: z.object({ url: z.string() }),
      response: { kind: "json", status: 200, schema: z.object({ error: z.string() }) },
      handler: async ({ body }, context) => {
        try {
          await context.http.fetch(body.url, { timeoutMs: 2000 });
          return { error: "" };
        } catch (error) {
          return { error: error.message };
        }
      } },
  ],
};
`,
  );
}

describe("http:fetch with the host of a setting (ADR 0034)", () => {
  it("reaches only the stored setting's host, which takes only an https: address on a plain host", async () => {
    const folder = testFolder();
    hookPlugin(join(folder, "hook"));
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({ plugins: { packages: ["./hook"] } })};\n`,
    );
    const server = await bootTestServer({ CMS_SITE_DIR: folder });
    const admin = await signInAdmin(server);
    const body = { plugin: NAME };
    await admin.post("/api/plugins/install", body);
    await admin.post("/api/plugins/approve", body);
    await admin.post("/api/plugins/activate", body);
    const send = async (url: string) =>
      JSON.stringify(
        (await admin.post<{ error: string }>(`/api/plugins/${NAME}/send`, { url })).body,
      );

    // What the admin shows: the setting, for the approval.
    const listed = await admin.get<{
      plugins: { name: string; permissions: { permission: string; scope: string[] }[] }[];
    }>("/api/plugins");
    expect(listed.body.plugins.find((one) => one.name === NAME)?.permissions).toContainEqual({
      permission: "http:fetch",
      scope: ["setting webhookUrl"],
    });

    // Empty: nothing is reached.
    expect(await send("https://hooks.example.com/x")).toMatch(/holds no address/);
    // Personal data goes over https: to a plain host only.
    for (const value of [
      "http://hooks.example.com/x",
      "https://127.0.0.1/x",
      "https://localhost/x",
      "https://hooks.example.com:8443/x",
    ]) {
      const refused = await admin.put("/api/settings", { values: { [KEY]: value } });
      expect(refused.status).toBe(400);
      expect(JSON.stringify(refused.body)).toContain("invalid_fetch_address");
    }
    const saved = await admin.put("/api/settings", {
      values: { [KEY]: "https://hooks.cms-tests.invalid/forms" },
    });
    expect(saved.status).toBe(200);
    expect(await send("https://other.example.com/x")).toMatch(
      /takes the host of its setting webhookUrl, hooks\.cms-tests\.invalid/,
    );
    expect(await send("http://hooks.cms-tests.invalid/forms")).toMatch(/over https: only/);
    // The setting's host passes the permission; it then goes through the SSRF checks of 3f.
    expect(await send("https://hooks.cms-tests.invalid/forms")).toMatch(/could not be resolved/);
  });
});
