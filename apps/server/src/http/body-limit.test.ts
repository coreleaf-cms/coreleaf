import { ErrorBodySchema } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_JSON_BYTES, loadConfig, MAX_JSON_BYTES_LIMIT } from "../config.ts";
import { bootTestServer, SITE, signInAdmin } from "../test-helpers.ts";

/** The limit of request bodies (ADR 0017, a finding of phase 3 task 7). */

const expectTooLarge = async (res: Response, maxBytes: number, where: string) => {
  expect(res.status, where).toBe(413);
  const body = ErrorBodySchema.parse(await res.json());
  expect(body.error.code, where).toBe("payload_too_large");
  expect(body.error.details, where).toEqual({ maxBytes });
};

describe("the limit of request bodies", () => {
  it("applies to every route with a body but uploads, those that declare nothing and unknown ones included", async () => {
    const limit = 1024;
    const server = await bootTestServer({ CMS_MAX_JSON_BYTES: String(limit) });
    const body = JSON.stringify({ text: "x".repeat(limit) });
    const routes = server.routes
      .describe()
      .filter((route) => route.method !== "GET" && route.body !== "binary")
      .map((route) => ({
        method: route.method,
        path: route.path.replace(/:[^/]+/g, "x").replace(/\*$/, "sign-in/email"),
      }));
    // Better Auth's routes are listed too, and a path no route serves.
    expect(routes.some((route) => route.path.startsWith("/api/auth/"))).toBe(true);
    routes.push({ method: "POST", path: "/api/no-such-route" });
    for (const { method, path } of routes) {
      const res = await server.app.request(path, {
        method,
        body,
        headers: { "content-type": "application/json", origin: SITE },
      });
      await expectTooLarge(res, limit, `${method} ${path}`);
    }
  });

  it("refuses an entry over 2 MiB, and takes one under it", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const big = await admin.post("/api/collections/posts/entries", {
      values: { title: "Big", excerpt: "x".repeat(DEFAULT_MAX_JSON_BYTES) },
    });
    expect(big.status).toBe(413);
    expect(big.body).toMatchObject({
      error: { code: "payload_too_large", details: { maxBytes: DEFAULT_MAX_JSON_BYTES } },
    });
    const small = await admin.post("/api/collections/posts/entries", {
      values: { title: "Small" },
    });
    expect(small.status).toBe(201);
  });

  it("is checked when the server starts", () => {
    const base = { CMS_AUTH_SECRET: "a-test-secret-with-at-least-32-characters" };
    expect(loadConfig(base).CMS_MAX_JSON_BYTES).toBe(2 * 1024 * 1024);
    expect(loadConfig({ ...base, CMS_MAX_JSON_BYTES: "4194304" }).CMS_MAX_JSON_BYTES).toBe(
      4 * 1024 * 1024,
    );
    for (const value of ["0", "-1", "1.5", "lots", String(MAX_JSON_BYTES_LIMIT + 1)]) {
      expect(() => loadConfig({ ...base, CMS_MAX_JSON_BYTES: value }), value).toThrow(
        /CMS_MAX_JSON_BYTES/,
      );
    }
  });
});
