import { describe, expect, it } from "vitest";
import { z } from "zod";
import { API_ROUTES, api } from "./api.ts";
import { bodySchema } from "./route.ts";
import { pluginsApi } from "./routes/plugins.ts";

describe("API contracts", () => {
  it("are listed once each", () => {
    expect(API_ROUTES.length).toBeGreaterThan(0);
    expect(new Set(API_ROUTES).size).toBe(API_ROUTES.length);
    const keys = API_ROUTES.map((route) => `${route.method} ${route.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("include every area", () => {
    expect(API_ROUTES).toContain(api.me);
    expect(API_ROUTES).toContain(api.entries.restoreRevision);
    expect(API_ROUTES).toContain(api.schema.taxonomies.remove);
    expect(API_ROUTES).toContain(pluginsApi.list);
  });

  it("live under /api, outside the paths served by Better Auth", () => {
    for (const route of API_ROUTES) {
      expect(route.path).toMatch(/^\/api\//);
      expect(route.path).not.toMatch(/^\/api\/auth(\/|$)/);
    }
  });

  it("declare a params schema with exactly the parameters of their path", () => {
    for (const route of API_ROUTES) {
      const names = [...route.path.matchAll(/:(\w+)/g)].map((match) => match[1]);
      const declared =
        route.params instanceof z.ZodObject ? Object.keys(route.params.shape).sort() : [];
      expect(declared, `${route.method} ${route.path}`).toEqual(names.sort());
    }
  });

  it("send no body on GET or DELETE", () => {
    for (const route of API_ROUTES) {
      if (route.method === "GET" || route.method === "DELETE") {
        expect(route.body, `${route.method} ${route.path}`).toBeUndefined();
      }
    }
  });

  it("convert to JSON Schema, for OpenAPI", () => {
    for (const route of API_ROUTES) {
      for (const part of [route.params, route.query, bodySchema(route.body)]) {
        if (part !== undefined) {
          expect(() => z.toJSONSchema(part, { io: "input" })).not.toThrow();
        }
      }
      const { response } = route;
      if (response.kind === "json") expect(() => z.toJSONSchema(response.schema)).not.toThrow();
    }
  });
});
