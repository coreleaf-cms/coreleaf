import { CMS_VERSION } from "@coreleaf/core";
import { describe, expect, it, vi } from "vitest";
import type { Server } from "../boot.ts";
import { ADMIN, bootTestServer } from "../test-helpers.ts";
import { HSTS_VALUE, hstsFor, servesHttps } from "./https.ts";

/** Signs the first admin in from the site's own origin; the response as it came. */
function signIn(server: Server, origin: string): Promise<Response> {
  return Promise.resolve(
    server.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ email: ADMIN.email, password: ADMIN.password }),
    }),
  );
}

describe("hstsFor", () => {
  it("asks for HTTPS for a year, without includeSubDomains nor preload, only over HTTPS", () => {
    expect(HSTS_VALUE).toBe("max-age=31536000");
    expect(hstsFor("https://example.com")).toBe(HSTS_VALUE);
    expect(hstsFor("https://cms.example.com:8443/")).toBe(HSTS_VALUE);
    expect(hstsFor("http://example.com")).toBeUndefined();
  });

  it("never on localhost", () => {
    for (const url of [
      "https://localhost",
      "https://127.0.0.1:3000",
      "https://[::1]",
      "https://site.localhost",
    ]) {
      expect(hstsFor(url)).toBeUndefined();
    }
  });

  it("follows the base URL's scheme", () => {
    expect(servesHttps("https://example.com")).toBe(true);
    expect(servesHttps("http://localhost:3000")).toBe(false);
  });
});

describe("HTTPS from the base URL", () => {
  it("sets Secure cookies and HSTS when CMS_BASE_URL is https, even though Node receives http", async () => {
    const site = "https://cms.example.com";
    const server = await bootTestServer({ CMS_BASE_URL: site });
    const res = await signIn(server, site);
    expect(res.status).toBe(200);
    const cookies = res.headers.getSetCookie();
    expect(cookies.length).toBeGreaterThan(0);
    for (const cookie of cookies) expect(cookie).toMatch(/; Secure/i);
    // Better Auth's own answer carries it too.
    expect(res.headers.get("strict-transport-security")).toBe(HSTS_VALUE);
    for (const path of ["/api/health", "/", "/nope", "/admin/"]) {
      expect((await server.app.request(path)).headers.get("strict-transport-security"), path).toBe(
        HSTS_VALUE,
      );
    }
  });

  it("sets neither with an http base URL", async () => {
    const site = "http://localhost:3000";
    const server = await bootTestServer({ CMS_BASE_URL: site });
    const res = await signIn(server, site);
    expect(res.status).toBe(200);
    for (const cookie of res.headers.getSetCookie()) expect(cookie).not.toMatch(/; Secure/i);
    expect(res.headers.get("strict-transport-security")).toBeNull();
    expect((await server.app.request("/")).headers.get("strict-transport-security")).toBeNull();
  });

  it("keeps Secure cookies but no HSTS on https://localhost", async () => {
    const site = "https://localhost:3000";
    const server = await bootTestServer({ CMS_BASE_URL: site });
    const res = await signIn(server, site);
    for (const cookie of res.headers.getSetCookie()) expect(cookie).toMatch(/; Secure/i);
    expect(res.headers.get("strict-transport-security")).toBeNull();
  });
});

describe("GET /api/health", () => {
  it("answers 200 while the database answers", async () => {
    const server = await bootTestServer();
    const res = await server.app.request("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("answers 503 when it does not, with nothing about the site", async () => {
    const server = await bootTestServer();
    await server.database.close();
    // Closed already: the helper's own close must not fail on it.
    vi.spyOn(server.database, "close").mockResolvedValue();
    const res = await server.app.request("/api/health");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: { code: "unavailable", message: "The database does not answer" },
    });
    expect([...res.headers].map(([name, value]) => `${name}: ${value}`).join("\n")).not.toContain(
      CMS_VERSION,
    );
  });
});
