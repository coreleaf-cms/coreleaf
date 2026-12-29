import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { CMS_VERSION, SYSTEM_ACTOR, userActor } from "@coreleaf/core";
import { isReservedPath } from "@coreleaf/schema";
import { API_ROUTES, bodySchema, ErrorBodySchema, HealthResponseSchema } from "@coreleaf/sdk";
import { inspectRoutes } from "hono/dev";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { SIGN_IN_LIMIT } from "./auth.ts";
import { createServer, type Server } from "./boot.ts";
import { run } from "./cli.ts";
import { loadConfig } from "./config.ts";

const SECRET = "a-test-secret-with-at-least-32-characters";
const ADMIN = { email: "admin@example.com", password: "correct horse battery" };
const baseEnv = {
  // Never the working directory's data, nor its encryption key file.
  CMS_DATA_DIR: mkdtempSync(join(tmpdir(), "cms-app-")),
  CMS_DATABASE_URL: "sqlite::memory:",
  CMS_AUTH_SECRET: SECRET,
  CMS_ADMIN_EMAIL: ADMIN.email,
  CMS_ADMIN_PASSWORD: ADMIN.password,
};
const quiet = { info: vi.fn(), warn: vi.fn() };
/** In-process requests have no socket: tests give the client address in a header of their own. */
const TEST_IP_HEADER = "x-test-ip";

const servers: Server[] = [];
async function boot(env: Record<string, string> = {}, logger = quiet) {
  const server = await createServer(loadConfig({ ...baseEnv, ...env }), {
    logger,
    clientIp: (c) => c.req.header(TEST_IP_HEADER),
  });
  servers.push(server);
  return server;
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

let clients = 0;
/** A client address of its own: the in-memory rate limit is shared by the process. */
const newIp = () => {
  clients += 1;
  return `10.0.${Math.floor(clients / 250)}.${clients % 250}`;
};

/** A sign-in request as a browser on the site would send it. */
function signIn(server: Server, body: { email: string; password: string }, ip = newIp()) {
  return server.app.request("/api/auth/sign-in/email", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
      [TEST_IP_HEADER]: ip,
    },
    body: JSON.stringify(body),
  });
}

/** `name=value` pairs of the response's cookies, for the next request. */
const cookiesOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

describe("GET /api/health", () => {
  it('responds 200 with { status: "ok" }', async () => {
    const res = await (await boot()).app.request("/api/health");
    expect(res.status).toBe(200);
    expect(HealthResponseSchema.parse(await res.json())).toEqual({ status: "ok" });
  });

  it("names the CMS's version nowhere a visitor can read it: only /api/me, signed in", async () => {
    const server = await boot();
    for (const path of ["/api/health", "/", "/admin/", "/api/me", "/nope"]) {
      const res = await server.app.request(path);
      const headers = [...res.headers].map(([name, value]) => `${name}: ${value}`).join("\n");
      expect(headers, path).not.toContain(CMS_VERSION);
      expect(await res.text(), path).not.toContain(CMS_VERSION);
    }
  });

  it("responds 404 for unknown routes", async () => {
    expect((await (await boot()).app.request("/nope")).status).toBe(404);
  });
});

describe("loadConfig", () => {
  const env = { CMS_AUTH_SECRET: SECRET };

  it("has development defaults", () => {
    // The site's folder is the current directory, and every path starts from it (ADR 0061).
    const here = process.cwd();
    expect(loadConfig(env)).toMatchObject({
      PORT: 3000,
      CMS_SITE_DIR: here,
      CMS_DATA_DIR: join(here, "data"),
      CMS_DATABASE_URL: `sqlite:${join(here, "data", "cms.db")}`,
      CMS_UPLOADS_DIR: join(here, "data", "uploads"),
      CMS_CONFIG_FILE: join(here, "cms.config.ts"),
      CMS_CONFIG_DIR: join(here, "config"),
      production: false,
      baseUrl: "http://localhost:3000",
    });
    expect(loadConfig({ ...env, PORT: "8080", HOST: "127.0.0.1" })).toMatchObject({
      PORT: 8080,
      HOST: "127.0.0.1",
      baseUrl: "http://localhost:8080",
    });
  });

  it("resolves every relative path from CMS_SITE_DIR, and leaves absolute ones as they are", () => {
    const site = "/srv/cms";
    expect(loadConfig({ ...env, CMS_SITE_DIR: site })).toMatchObject({
      CMS_SITE_DIR: site,
      CMS_DATA_DIR: "/srv/cms/data",
      CMS_DATABASE_URL: "sqlite:/srv/cms/data/cms.db",
      CMS_UPLOADS_DIR: "/srv/cms/data/uploads",
      CMS_CONFIG_FILE: "/srv/cms/cms.config.ts",
      CMS_CONFIG_DIR: "/srv/cms/config",
    });
    expect(
      loadConfig({
        ...env,
        CMS_SITE_DIR: site,
        CMS_DATA_DIR: "/var/lib/cms",
        CMS_CONFIG_DIR: "exported",
        CMS_UPLOADS_DIR: "../media",
        CMS_DATABASE_URL: "sqlite:db/site.db",
      }),
    ).toMatchObject({
      CMS_DATA_DIR: "/var/lib/cms",
      CMS_CONFIG_DIR: "/srv/cms/exported",
      CMS_UPLOADS_DIR: "/srv/media",
      CMS_DATABASE_URL: "sqlite:/srv/cms/db/site.db",
    });
    expect(
      loadConfig({ ...env, CMS_SITE_DIR: site, CMS_DATABASE_URL: "sqlite::memory:" }),
    ).toMatchObject({
      CMS_DATABASE_URL: "sqlite::memory:",
    });
    expect(
      loadConfig({ ...env, CMS_SITE_DIR: site, CMS_DATABASE_URL: "postgres://cms@db/cms" }),
    ).toMatchObject({ CMS_DATABASE_URL: "postgres://cms@db/cms" });
  });

  it("derives the database and the uploads from CMS_DATA_DIR, unless they are set", () => {
    expect(loadConfig({ ...env, CMS_DATA_DIR: "/srv/site" })).toMatchObject({
      CMS_DATABASE_URL: "sqlite:/srv/site/cms.db",
      CMS_UPLOADS_DIR: "/srv/site/uploads",
    });
    expect(
      loadConfig({
        ...env,
        CMS_DATA_DIR: "/srv/site",
        CMS_DATABASE_URL: "postgres://db/cms",
        CMS_UPLOADS_DIR: "/mnt/uploads",
      }),
    ).toMatchObject({ CMS_DATABASE_URL: "postgres://db/cms", CMS_UPLOADS_DIR: "/mnt/uploads" });
  });

  it("checks CMS_ENCRYPTION_KEY and says how to generate one", () => {
    const key = Buffer.alloc(32, 7).toString("base64");
    expect(loadConfig({ ...env, CMS_ENCRYPTION_KEY: key }).CMS_ENCRYPTION_KEY).toBe(key);
    expect(() =>
      loadConfig({ ...env, CMS_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") }),
    ).toThrow(/CMS_ENCRYPTION_KEY must be 32 bytes in base64.*randomBytes\(32\)/s);
  });

  it.each(["abc", "0", "70000", "3.5"])("rejects PORT=%s", (port) => {
    expect(() => loadConfig({ ...env, PORT: port })).toThrow();
  });

  it("requires an auth secret and says how to generate one", () => {
    expect(() => loadConfig({})).toThrow(/CMS_AUTH_SECRET is required.*randomBytes/s);
    expect(() => loadConfig({ CMS_AUTH_SECRET: "short" })).toThrow(/at least 32 characters/);
  });

  it("requires CMS_BASE_URL in production", () => {
    expect(() => loadConfig({ ...env, NODE_ENV: "production" })).toThrow(
      /CMS_BASE_URL is required in production/,
    );
    expect(
      loadConfig({ ...env, NODE_ENV: "production", CMS_BASE_URL: "https://cms.example.com" }),
    ).toMatchObject({ production: true, baseUrl: "https://cms.example.com" });
  });

  it("checks the first admin variables", () => {
    expect(() => loadConfig({ ...env, CMS_ADMIN_EMAIL: "a@example.com" })).toThrow(/or neither/);
    expect(() =>
      loadConfig({ ...env, CMS_ADMIN_EMAIL: "a@example.com", CMS_ADMIN_PASSWORD: "short" }),
    ).toThrow(/at least 8 characters/);
  });
});

describe("first admin", () => {
  it("is created from the environment, with a warning to remove the password", async () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    await boot({}, logger);
    expect(logger.info).toHaveBeenCalledWith(`Created the first admin: ${ADMIN.email}`);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringMatching(/Remove CMS_ADMIN_PASSWORD/));
  });

  it("is only suggested when there are no users", async () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    await createServer(
      loadConfig({ CMS_DATABASE_URL: "sqlite::memory:", CMS_AUTH_SECRET: SECRET }),
      { logger },
    ).then((s) => servers.push(s));
    expect(logger.warn).toHaveBeenCalledWith(expect.stringMatching(/No users yet/));
  });
});

describe("authentication", () => {
  it("signs in, reads the session and the actor, and signs out", async () => {
    const server = await boot();
    expect((await server.app.request("/api/me")).status).toBe(401);

    const res = await signIn(server, ADMIN);
    expect(res.status).toBe(200);
    const cookie = cookiesOf(res);
    const me = await server.app.request("/api/me", { headers: { cookie } });
    expect(me.status).toBe(200);
    const body = (await me.json()) as { capabilities: string[] };
    expect(body).toMatchObject({ email: ADMIN.email, role: "admin", version: CMS_VERSION });
    expect(body.capabilities).toContain("settings:manage");
    const session = await server.app.request("/api/auth/get-session", { headers: { cookie } });
    expect(await session.json()).toMatchObject({ user: { email: ADMIN.email } });

    const out = await server.app.request("/api/auth/sign-out", {
      method: "POST",
      headers: { cookie, origin: "http://localhost:3000" },
    });
    expect(out.status).toBe(200);
    expect((await server.app.request("/api/me", { headers: { cookie } })).status).toBe(401);
  });

  it("refuses a wrong password", async () => {
    const res = await signIn(await boot(), { ...ADMIN, password: "wrong password!" });
    expect(res.status).toBe(401);
  });

  it("keeps public sign-up closed", async () => {
    const res = await (await boot()).app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ name: "Eve", email: "eve@example.com", password: "long enough" }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it("rate-limits sign-in attempts per client", async () => {
    const server = await boot();
    const wrong = { ...ADMIN, password: "wrong password!" };
    const ip = newIp();
    for (let i = 0; i < SIGN_IN_LIMIT.max; i += 1) {
      expect((await signIn(server, wrong, ip)).status).toBe(401);
    }
    const limited = await signIn(server, wrong, ip);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(ErrorBodySchema.parse(await limited.json()).error.code).toBe("rate_limited");
    expect((await signIn(server, ADMIN, ip)).status).toBe(429);
    expect((await signIn(server, ADMIN)).status).toBe(200);
  });

  it("does not let a client choose its address for the rate limit", async () => {
    const server = await boot();
    const wrong = { ...ADMIN, password: "wrong password!" };
    const ip = newIp();
    const spoofed = (n: number) =>
      server.app.request("/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          [TEST_IP_HEADER]: ip,
          "x-forwarded-for": `192.0.2.${n}`,
          "x-cms-client-ip": `192.0.2.${n}`,
        },
        body: JSON.stringify(wrong),
      });
    for (let i = 0; i < SIGN_IN_LIMIT.max; i += 1) expect((await spoofed(i)).status).toBe(401);
    expect((await spoofed(99)).status).toBe(429);
  });

  it("sets httpOnly, sameSite=lax session cookies, secure in production", async () => {
    const dev = cookieAttributes(await signIn(await boot(), ADMIN));
    expect(dev).toMatch(/^cms\.session_token=/);
    expect(dev).toMatch(/HttpOnly/i);
    expect(dev).toMatch(/SameSite=Lax/i);
    expect(dev).not.toMatch(/Secure/i);

    const production = await boot({
      NODE_ENV: "production",
      CMS_BASE_URL: "https://cms.example.com",
    });
    const res = await production.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://cms.example.com",
        [TEST_IP_HEADER]: newIp(),
      },
      body: JSON.stringify(ADMIN),
    });
    expect(res.status).toBe(200);
    const secure = cookieAttributes(res);
    expect(secure).toMatch(/^__Secure-cms\.session_token=/);
    expect(secure).toMatch(/; Secure/i);
    expect(secure).toMatch(/HttpOnly/i);
    expect(secure).toMatch(/SameSite=Lax/i);
  });

  function cookieAttributes(res: Response): string {
    return res.headers.getSetCookie().find((c) => c.includes("session_token=")) ?? "";
  }
});

describe("media", () => {
  it("stores uploads under CMS_UPLOADS_DIR", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cms-uploads-"));
    try {
      const server = await boot({ CMS_UPLOADS_DIR: dir });
      const pdf = new TextEncoder().encode("%PDF-1.7");
      const item = await server.media.upload(
        { filename: "a.pdf", mime: "application/pdf", body: pdf },
        {
          actor: userActor(
            (await server.users.list({}, { actor: SYSTEM_ACTOR })).items[0]?.id ?? "",
            "admin",
          ),
        },
      );
      expect(readdirSync(dir, { recursive: true }).map(String)).toContain(
        join(...item.storageKey.split("/")),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("route registry", () => {
  it("has every mounted route, with schemas that convert to JSON Schema", async () => {
    const server = await boot();
    const described = server.routes.describe(server.registry);
    // The entry routes have a variant for each collection.
    const list = described.find((r) => r.method === "GET" && r.path.endsWith("/entries"));
    expect(list?.variants.map((v) => v.path)).toEqual([
      "/api/collections/pages/entries",
      "/api/collections/posts/entries",
    ]);
    const mounted = inspectRoutes(server.app)
      .filter((route) => !route.isMiddleware)
      .map((route) => `${route.method} ${route.path}`);
    expect(mounted.sort()).toEqual(described.map((r) => `${r.method} ${r.path}`).sort());
    for (const route of described) {
      for (const schema of [route.params, route.query, bodySchema(route.body)]) {
        if (schema !== undefined) {
          expect(() => z.toJSONSchema(schema, { io: "input" })).not.toThrow();
        }
      }
      const { response } = route;
      if (response.kind === "json") expect(() => z.toJSONSchema(response.schema)).not.toThrow();
      for (const variant of route.variants) {
        expect(variant.path).not.toContain(":collection");
        if (variant.body !== undefined) {
          expect(() => z.toJSONSchema(variant.body as z.ZodType, { io: "input" })).not.toThrow();
        }
        if (variant.response !== undefined) {
          expect(() => z.toJSONSchema(variant.response as z.ZodType)).not.toThrow();
        }
      }
    }
  });

  it("implements every contract of @coreleaf/sdk exactly once", async () => {
    const described = (await boot()).routes.describe();
    const missing = API_ROUTES.filter(
      (contract) => described.filter((route) => route.contract === contract).length !== 1,
    ).map((contract) => `${contract.method} ${contract.path}`);
    expect(missing).toEqual([]);
  });

  it("serves no route outside the contract but sign-in, files and the admin", async () => {
    // Better Auth owns /api/auth/*; /media/* and /assets/* serve files; /admin/* serves the admin's build;
    // /api/plugins/* and /api/forms/* serve the plugins' routes and forms, each with its own contract (ADR 0038).
    const outsideContract = /^\/(api\/auth|media|assets|admin)(\/|$)|^\/api\/(plugins|forms)\/\*$/;
    const unknown = (await boot()).routes
      .describe()
      .filter((route) => !outsideContract.test(route.path))
      .filter((route) => route.contract === undefined || !API_ROUTES.includes(route.contract))
      .map((route) => `${route.method} ${route.path}`);
    expect(unknown).toEqual([]);
  });

  it("mounts every route under a reserved prefix, so none hides a content path", async () => {
    const server = await boot();
    const unreserved = inspectRoutes(server.app)
      .filter((route) => !route.isMiddleware && !isReservedPath(route.path))
      .map((route) => `${route.method} ${route.path}`);
    expect(unreserved).toEqual([]);
  });

  it("answers unknown API routes with the error shape", async () => {
    const res = await (await boot()).app.request("/api/nope");
    expect(res.status).toBe(404);
    expect(ErrorBodySchema.parse(await res.json()).error.code).toBe("not_found");
  });
});

describe("route handlers", () => {
  it("never act as the system (ADR 0014)", () => {
    const sources = [
      join(import.meta.dirname, "app.ts"),
      ...["errors.ts", "registry.ts", "csrf.ts", "pagination.ts"].map((file) =>
        join(import.meta.dirname, "http", file),
      ),
      ...readdirSync(join(import.meta.dirname, "routes"), { recursive: true })
        .map(String)
        .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
        .map((file) => join(import.meta.dirname, "routes", file)),
    ];
    const offenders = sources.filter((file) => readFileSync(file, "utf8").includes("SYSTEM_ACTOR"));
    expect(offenders).toEqual([]);
  });
});

describe("cli reset-password", () => {
  it("sets a new password from stdin", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cms-cli-"));
    try {
      const env = { ...baseEnv, CMS_DATABASE_URL: `sqlite:${join(dir, "cms.db")}` };
      await (await createServer(loadConfig(env), { logger: quiet })).close();
      await expect(
        run(["reset-password", ADMIN.email], env, Readable.from(["a brand new password\n"])),
      ).resolves.toEqual({
        output: expect.stringMatching(/Password changed for admin@example.com/),
        exitCode: 0,
      });
      const server = await boot(env);
      expect((await signIn(server, ADMIN)).status).toBe(401);
      expect((await signIn(server, { ...ADMIN, password: "a brand new password" })).status).toBe(
        200,
      );
      await expect(
        run(["reset-password", "nobody@example.com"], env, Readable.from([])),
      ).rejects.toThrow(/No user/);
      await expect(run([], env, Readable.from([]))).rejects.toThrow(/Usage/);
    } finally {
      await Promise.all(servers.splice(0).map((s) => s.close()));
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
