import { existsSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readLocaleSettings } from "@coreleaf/core";
import { sessionOf } from "@coreleaf/db";
import type {
  InstallBody,
  InstallStatusResponse,
  MeResponse,
  SettingsResponse,
} from "@coreleaf/sdk";
import { describe, expect, it, vi } from "vitest";
import type { Server } from "../boot.ts";
import { keyFileOf } from "../encryption-key.ts";
import { createLogger } from "../log/logger.ts";
import {
  anonymous,
  bootTestServer,
  Client,
  errorOf,
  TEST_IP_HEADER,
  testFolder,
} from "../test-helpers.ts";

/** A site without the first admin variables: it waits for the installer. */
async function freshSite(
  env: Record<string, string> = {},
): Promise<{ server: Server; token: string }> {
  const warn = vi.fn();
  const server = await bootTestServer(
    { CMS_ADMIN_EMAIL: "", CMS_ADMIN_PASSWORD: "", ...env },
    { logger: { info: vi.fn(), warn, error: vi.fn() } },
  );
  const logged = warn.mock.calls.map(([message]) => String(message)).join("\n");
  const token = /\/admin\/install#token=([\w-]+)/.exec(logged)?.[1];
  if (token === undefined) throw new Error(`No setup token in the log: ${logged}`);
  return { server, token };
}

const owner = { name: "Ana", email: "Ana@Example.com", password: "correct horse battery" };

const installBody = (token: string, extra: Partial<InstallBody> = {}): InstallBody => ({
  token,
  siteName: "Panadería Ana",
  locale: "es",
  admin: owner,
  ...extra,
});

describe("the web installer", () => {
  it("works from the link the server's own log prints, in production's format", async () => {
    const lines: string[] = [];
    const logger = createLogger({ format: "json", write: (line) => lines.push(line) });
    const server = await bootTestServer(
      { CMS_ADMIN_EMAIL: "", CMS_ADMIN_PASSWORD: "" },
      { logger },
    );
    const token = /\/admin\/install#token=([\w-]+)/.exec(lines.join("\n"))?.[1];
    expect(token).toBeDefined();
    const res = await anonymous(server).post("/api/install", installBody(token ?? ""));
    expect(res.status).toBe(201);
  });

  it("installs the site and signs the new admin in, in one request", async () => {
    const { server, token } = await freshSite();
    const visitor = anonymous(server);
    expect((await visitor.get<InstallStatusResponse>("/api/install")).body).toEqual({
      siteName: { value: null, locked: false },
      locale: { value: "en", locked: false },
      sampleContent: { available: false, checked: false },
    });

    const res = await visitor.post<MeResponse>("/api/install", installBody(token));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "Ana", email: "ana@example.com", role: "admin" });

    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    expect(cookie).toMatch(/cms\.session_token=/);
    const admin = new Client(server, cookie);
    expect((await admin.get<MeResponse>("/api/me")).body.email).toBe("ana@example.com");

    const settings = await admin.get<SettingsResponse>("/api/settings");
    expect(settings.body.settings.find((s) => s.key === "siteName")?.value).toBe("Panadería Ana");
    expect(settings.body.encryption).toEqual({ available: true });
    expect(await readLocaleSettings(sessionOf(server.database))).toEqual({
      defaultLocale: "es",
      enabledLocales: ["es"],
    });
    const keyFile = keyFileOf(server.dataDir);
    expect(statSync(keyFile).mode & 0o777).toBe(0o600);
  });

  it("is gone once the site has an admin, token or not", async () => {
    const { server, token } = await freshSite();
    const visitor = anonymous(server);
    expect((await visitor.post("/api/install", installBody(token))).status).toBe(201);
    expect((await visitor.get("/api/install")).status).toBe(404);
    const again = await visitor.post(
      "/api/install",
      installBody(token, { admin: { ...owner, email: "b@example.com" } }),
    );
    expect(again.status).toBe(404);
    expect(await server.users.list({}, { actor: { type: "system" } })).toMatchObject({ total: 1 });
  });

  it("refuses a wrong token, and limits the attempts like sign-in", async () => {
    const { server, token } = await freshSite();
    const attempt = (value: string, ip: string) =>
      anonymous(server).request("POST", "/api/install", installBody(value), {
        [TEST_IP_HEADER]: ip,
      });
    for (let i = 0; i < 5; i += 1) {
      const res = await attempt("wrong", "10.9.0.1");
      expect(res.status).toBe(403);
      expect(errorOf(res).message).toMatch(/server log/);
    }
    const limited = await attempt(token, "10.9.0.1");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/);
    // Another client still installs with the right token.
    expect((await attempt(token, "10.9.0.2")).status).toBe(201);
  });

  it("checks the answers before using the token", async () => {
    const { server, token } = await freshSite();
    const visitor = anonymous(server);
    const weak = await visitor.post(
      "/api/install",
      installBody(token, { admin: { ...owner, password: "short" } }),
    );
    expect(weak.status).toBe(400);
    expect(errorOf(weak).issues?.map((issue) => issue.path)).toEqual([
      ["body", "admin", "password"],
    ]);
    expect((await visitor.post("/api/install", installBody(token))).status).toBe(201);
  });

  it("leaves out what cms.config.ts sets", async () => {
    const folder = testFolder();
    const file = join(folder, "cms.config.ts");
    writeFileSync(file, 'export default { settings: { siteName: "From code" } };\n');
    const { server, token } = await freshSite({ CMS_CONFIG_FILE: file });
    const visitor = anonymous(server);
    expect((await visitor.get<InstallStatusResponse>("/api/install")).body.siteName).toEqual({
      value: "From code",
      locked: true,
    });
    expect((await visitor.post("/api/install", installBody(token))).status).toBe(201);
    expect(await server.settings.value("siteName")).toBe("From code");
  });

  it("does not create a key file when CMS_ENCRYPTION_KEY gives the key", async () => {
    const key = Buffer.alloc(32, 1).toString("base64");
    const { server, token } = await freshSite({ CMS_ENCRYPTION_KEY: key });
    expect((await anonymous(server).post("/api/install", installBody(token))).status).toBe(201);
    expect(existsSync(keyFileOf(server.dataDir))).toBe(false);
  });

  it("does not exist when the environment creates the first admin", async () => {
    const warn = vi.fn();
    const server = await bootTestServer({}, { logger: { info: vi.fn(), warn, error: vi.fn() } });
    expect(warn.mock.calls.flat().join("\n")).not.toMatch(/install#token=/);
    expect((await anonymous(server).get("/api/install")).status).toBe(404);
  });
});
