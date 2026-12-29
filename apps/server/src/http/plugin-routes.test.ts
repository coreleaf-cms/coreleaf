import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN_ROUTE_RESERVED_NAMES } from "@coreleaf/schema/manifests";
import { pluginsApi } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import {
  anonymous,
  bootTestServer,
  errorOf,
  signInAdmin,
  signInAs,
  testFolder,
} from "../test-helpers.ts";

/** A plugin with an API (ADR 0038), written as a site would have it. */
function apiPlugin(dir: string) {
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "@acme/api", version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name: "@acme/api",
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "API" },
      permissions: { "api:routes": true },
    }),
  );
  const zod = JSON.stringify(import.meta.resolve("zod"));
  writeFileSync(
    join(dir, "dist", "index.js"),
    `import { z } from ${zod};
const json = (schema, status = 200) => ({ kind: "json", status, schema });
export default {
  routes: [
    { method: "GET", path: "/ping", summary: "Ping", access: "public",
      response: json(z.object({ ok: z.boolean(), user: z.string().nullable() })),
      handler: ({ user }) => ({ ok: true, user: user?.role ?? null }) },
    { method: "POST", path: "/notes/:id", summary: "A note", access: "session",
      params: z.object({ id: z.string().min(3) }),
      body: z.object({ text: z.string().max(5) }),
      response: json(z.object({ id: z.string(), text: z.string(), plugin: z.string() }), 201),
      handler: ({ params, body }, context) => ({ id: params.id, text: body.text, plugin: context.plugin.name }) },
    { method: "GET", path: "/admin-only", summary: "Admins", access: { capability: "settings:manage" },
      query: z.object({ n: z.coerce.number().int() }),
      response: json(z.object({ n: z.number() })),
      handler: ({ query }) => ({ n: query.n * 2 }) },
    { method: "GET", path: "/leak", summary: "Extra keys", access: "public",
      response: json(z.object({ ok: z.boolean() })),
      handler: () => ({ ok: true, secret: "x" }) },
    { method: "GET", path: "/bad", summary: "Out of its schema", access: "public",
      response: json(z.object({ ok: z.boolean() })),
      handler: () => ({ ok: "yes" }) },
    { method: "DELETE", path: "/notes/:id", summary: "Deletes", access: "session",
      params: z.object({ id: z.string() }),
      response: { kind: "empty" },
      handler: () => undefined },
  ],
};
`,
  );
}

async function site() {
  const folder = testFolder();
  apiPlugin(join(folder, "api"));
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ plugins: { packages: ["./api"] } })};\n`,
  );
  return bootTestServer({ CMS_SITE_DIR: folder });
}

describe("plugins' API routes (ADR 0038)", () => {
  it("serves a running plugin's routes under its prefix, with the core's checks", async () => {
    const server = await site();
    const admin = await signInAdmin(server);
    const visitor = anonymous(server);
    const base = "/api/plugins/@acme/api";

    // Not active: nothing there.
    expect((await visitor.get(`${base}/ping`)).status).toBe(404);
    const body = { plugin: "@acme/api" };
    await admin.post("/api/plugins/install", body);
    await admin.post("/api/plugins/approve", body);
    expect((await admin.post<{ status: string }>("/api/plugins/activate", body)).body.status).toBe(
      "active",
    );

    expect((await visitor.get(`${base}/ping`)).body).toEqual({ ok: true, user: null });
    expect((await admin.get(`${base}/ping`)).body).toEqual({ ok: true, user: "admin" });
    // An encoded scope reaches it too.
    expect((await visitor.get("/api/plugins/%40acme/api/ping")).status).toBe(200);
    // A plugin's data is never kept by a browser or a proxy.
    const ping = await server.app.request(`${base}/ping`);
    expect(ping.headers.get("cache-control")).toBe("no-store");

    // Access: a session, then a capability.
    expect((await visitor.post(`${base}/notes/abc`, { text: "hi" })).status).toBe(401);
    const created = await admin.post(`${base}/notes/abc`, { text: "hi" });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ id: "abc", text: "hi", plugin: "@acme/api" });
    const editor = await signInAs(server, "editor");
    expect((await editor.get(`${base}/admin-only?n=2`)).status).toBe(403);
    expect((await admin.get(`${base}/admin-only?n=2`)).body).toEqual({ n: 4 });

    // Input checked by its schemas, issues located in the request.
    const badBody = await admin.post(`${base}/notes/abc`, { text: "too long" });
    expect(badBody.status).toBe(400);
    expect(errorOf(badBody).issues?.map((issue) => issue.path)).toEqual([["body", "text"]]);
    const badParam = await admin.post(`${base}/notes/ab`, { text: "hi" });
    expect(errorOf(badParam).issues?.map((issue) => issue.path)).toEqual([["params", "id"]]);
    expect((await admin.get(`${base}/admin-only?n=x`)).status).toBe(400);

    // The origin check of /api/* applies to a session's writes.
    expect(await admin.withoutOrigin("POST", `${base}/notes/abc`, { text: "hi" })).toBe(403);

    // Its answer: only what its schema declares, or a 500 when it does not match.
    expect((await visitor.get(`${base}/leak`)).body).toEqual({ ok: true });
    expect((await visitor.get(`${base}/bad`)).status).toBe(500);
    expect((await admin.delete(`${base}/notes/abc`)).status).toBe(204);

    // Unknown paths and methods are 404; the core's routes stay the core's.
    expect((await visitor.get(`${base}/nope`)).status).toBe(404);
    expect((await visitor.get(`${base}/notes/abc`)).status).toBe(404);
    expect((await visitor.get("/api/plugins/@acme/other/ping")).status).toBe(404);
    expect((await admin.get("/api/plugins")).status).toBe(200);

    // Deactivated: gone, without a restart.
    await admin.post("/api/plugins/deactivate", body);
    expect((await visitor.get(`${base}/ping`)).status).toBe(404);
  });

  it("reserves the names of the core's own routes under /api/plugins", () => {
    const own = Object.values(pluginsApi)
      .map((route) => route.path.split("/")[3])
      .filter((segment): segment is string => segment !== undefined);
    expect(new Set(own)).toEqual(new Set(PLUGIN_ROUTE_RESERVED_NAMES));
  });
});
