import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";

const SECRET = "whsec_test";

/** A plugin with webhooks (ADR 0040), written as a site would have it. */
function hooksPlugin(dir: string, withPermission: boolean) {
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "@acme/pay", version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name: "@acme/pay",
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Pay" },
      permissions: withPermission ? { "webhooks:incoming": true } : {},
    }),
  );
  writeFileSync(
    join(dir, "dist", "index.js"),
    `export default {
  webhooks: [
    { path: "/stripe", summary: "Payments", maxBytes: 64,
      rateLimit: { max: 10, windowMs: 60000 },
      replay: { timestamp: "x-time", id: "x-id" },
      handler: (request) => {
        const signature = request.headers["x-signature"] ?? "";
        if (!request.verifyHmac({ secret: ${JSON.stringify(SECRET)}, signature })) {
          return { status: 401, body: { error: "bad signature" } };
        }
        return { body: { bytes: request.rawBody.length, text: request.text(), event: request.json().type } };
      } },
    { path: "/ping", summary: "Ping", handler: () => undefined },
  ],
};
`,
  );
}

async function site(withPermission = true) {
  const folder = testFolder();
  hooksPlugin(join(folder, "pay"), withPermission);
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ plugins: { packages: ["./pay"] } })};\n`,
  );
  const server = await bootTestServer({ CMS_SITE_DIR: folder });
  const admin = await signInAdmin(server);
  const body = { plugin: "@acme/pay" };
  await admin.post("/api/plugins/install", body);
  await admin.post("/api/plugins/approve", body);
  const activated = await admin.post<{ status: string; message?: string }>(
    "/api/plugins/activate",
    body,
  );
  return { server, admin, activated };
}

const URL_BASE = "http://localhost:3000/api/plugins/@acme/pay/webhooks";

describe("plugins' incoming webhooks (ADR 0040)", () => {
  it("are refused at activation without webhooks:incoming", async () => {
    const { activated } = await site(false);
    expect(JSON.stringify(activated.body)).toMatch(/webhooks:incoming/);
  });

  it("take the raw body without a session or origin, verify its signature, and refuse replays", async () => {
    const { server } = await site();
    let n = 0;
    const send = (
      payload: string,
      options: { signature?: string; time?: string; id?: string; path?: string } = {},
    ) => {
      n += 1;
      const headers: Record<string, string> = {
        "content-type": "application/json",
        "x-time": options.time ?? String(Math.floor(Date.now() / 1000)),
        "x-id": options.id ?? `evt_${n}`,
        "x-signature":
          options.signature ?? createHmac("sha256", SECRET).update(payload).digest("hex"),
      };
      return server.app.request(`${URL_BASE}${options.path ?? "/stripe"}`, {
        method: "POST",
        headers,
        body: payload,
      });
    };

    // The exact bytes, whitespace included: what the signature covers.
    const payload = '{ "type":  "paid" }';
    const ok = await send(payload, { id: "evt_a" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ bytes: payload.length, text: payload, event: "paid" });

    // The same id again: a replay.
    expect((await send(payload, { id: "evt_a" })).status).toBe(409);
    // Too old, or no time.
    const old = String(Math.floor(Date.now() / 1000) - 3600);
    expect((await send(payload, { time: old })).status).toBe(400);
    expect((await send(payload, { time: "" })).status).toBe(400);
    // A bad signature: the plugin's own 401.
    expect((await send(payload, { signature: "00".repeat(32) })).status).toBe(401);
    // Over its body limit.
    expect((await send(JSON.stringify({ type: "x".repeat(100) }))).status).toBe(413);
  });

  it("limit the requests of a source, serve only POST and only declared paths", async () => {
    const { server } = await site();
    const ping = (method = "POST") =>
      server.app.request(`${URL_BASE}/ping`, { method, body: method === "POST" ? "" : null });
    for (let i = 0; i < 60; i += 1) expect((await ping()).status).toBe(204);
    const limited = await ping();
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/);
    expect((await server.app.request(`${URL_BASE}/nope`, { method: "POST" })).status).toBe(404);
    expect((await server.app.request(`${URL_BASE}/stripe`, { method: "GET" })).status).toBe(404);
  });
});
