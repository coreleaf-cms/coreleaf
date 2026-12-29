import {
  ANONYMOUS_ACTOR,
  ConflictError,
  createCapabilityRegistry,
  ForbiddenError,
  HookRejection,
  MediaInUseError,
  MigrationError,
  NotFoundError,
  NotImplementedError,
  PayloadTooLargeError,
  UnauthenticatedError,
  userActor,
  ValidationError,
  type ValidationIssue,
} from "@coreleaf/core";
import { ErrorBodySchema, PaginationQuerySchema, pageSchema } from "@coreleaf/sdk";
import { Hono } from "hono";
import { inspectRoutes } from "hono/dev";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { ActorEnv } from "../routes/session.ts";
import { originCheck } from "./csrf.ts";
import { describeError, errorResponse, RateLimitedError } from "./errors.ts";
import { pageOf } from "./pagination.ts";
import { createRouteRegistry, type InputSources, type RouteRegistry } from "./registry.ts";

const SITE = "http://localhost:3000";
const logger = { error: vi.fn() };
const editor = userActor("0190a0a0-0000-7000-8000-000000000001", "editor");

/** A small app with the API's middleware, acting as `actor`. */
function testApp(actor = editor, register: (routes: RouteRegistry) => void = () => {}) {
  const app = new Hono<ActorEnv>();
  const routes = createRouteRegistry();
  app.onError((error, c) => errorResponse(c, error, logger));
  app.use("/api/*", async (c, next) => {
    c.set("actor", actor);
    c.set("authenticatedBy", actor.type === "user" ? "session" : null);
    await next();
  });
  app.use("/api/*", originCheck(SITE));
  register(routes);
  routes.mount(app, { capabilities: createCapabilityRegistry(), strict: true, logger });
  return { app, routes };
}

const ItemSchema = z.strictObject({ name: z.string() });

function itemRoutes(routes: RouteRegistry) {
  routes.add({
    method: "GET",
    path: "/api/items",
    summary: "List items",
    access: "public",
    query: PaginationQuerySchema,
    response: { kind: "json", status: 200, schema: pageSchema(ItemSchema) },
    handler: ({ query }) => pageOf({ items: [{ name: "a" }], total: 1 }, query),
  });
  routes.add({
    method: "POST",
    path: "/api/items/:id",
    summary: "Create an item",
    access: "session",
    params: z.object({ id: z.string().regex(/^\d+$/) }),
    body: ItemSchema,
    response: { kind: "json", status: 201, schema: ItemSchema },
    handler: ({ body, params }) => ({ name: `${body.name}-${params.id}` }),
  });
  routes.add({
    method: "DELETE",
    path: "/api/items/:id",
    summary: "Delete an item",
    access: { capability: "users:manage" },
    response: { kind: "empty" },
    handler: () => undefined,
  });
  routes.add({
    method: "GET",
    path: "/api/broken",
    summary: "Answers with the wrong shape",
    access: "public",
    response: { kind: "json", status: 200, schema: ItemSchema },
    handler: () => ({ name: 1 }) as unknown as { name: string },
  });
}

const post = (body: unknown, headers: Record<string, string> = {}) => ({
  method: "POST",
  headers: { "content-type": "application/json", origin: SITE, ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

describe("error responses", () => {
  it.each([
    [ValidationError.at(["title"], "Required"), 400, "validation"],
    [new UnauthenticatedError(), 401, "unauthenticated"],
    [new ForbiddenError("No", "users:manage"), 403, "forbidden"],
    [new NotFoundError("Missing"), 404, "not_found"],
    [new ConflictError("Taken"), 409, "conflict"],
    [
      new MigrationError("Confirm", "migration_needs_confirmation", { rows: 2 }),
      409,
      "migration_needs_confirmation",
    ],
    [new PayloadTooLargeError(10), 413, "payload_too_large"],
    [new HookRejection("No"), 422, "hook_rejected"],
    [new MigrationError("No", "migration_not_applicable", null), 422, "migration_not_applicable"],
    [new RateLimitedError(30), 429, "rate_limited"],
    [new NotImplementedError("Later"), 501, "not_implemented"],
  ])("maps %s to %i", (error, status, code) => {
    const described = describeError(error, logger);
    expect(described.status).toBe(status);
    expect(ErrorBodySchema.parse(described.body).error.code).toBe(code);
  });

  it("carries issues, details and Retry-After", () => {
    // Every issue has a code: `invalid` when the core gave none (ADR 0017).
    expect(
      describeError(ValidationError.at(["title"], "Required"), logger).body.error.issues,
    ).toEqual([{ path: ["title"], message: "Required", code: "invalid" }]);
    expect(
      describeError(ValidationError.at(["title"], "Required", "required"), logger).body.error
        .issues,
    ).toEqual([{ path: ["title"], message: "Required", code: "required" }]);
    // A conflict about a value carries it as an issue.
    expect(
      describeError(
        new ConflictError("Slug already in use", [
          { path: ["slug"], message: "Slug already in use", code: "slug_taken" },
        ]),
        logger,
      ).body.error,
    ).toMatchObject({
      code: "conflict",
      issues: [{ path: ["slug"], message: "Slug already in use", code: "slug_taken" }],
    });
    expect(describeError(new ConflictError("Changed"), logger).body.error).not.toHaveProperty(
      "issues",
    );
    expect(
      describeError(
        new MigrationError("Confirm", "migration_needs_confirmation", { rows: 2 }),
        logger,
      ).body.error.details,
    ).toEqual({ rows: 2 });
    const inUse = new MediaInUseError({
      entries: [{ id: "e", collection: "posts", trashed: true }],
      singletons: [],
      settings: [],
    });
    expect(describeError(inUse, logger)).toMatchObject({
      status: 409,
      body: { error: { code: "conflict", details: { references: inUse.references } } },
    });
    expect(describeError(new RateLimitedError(30), logger).headers).toEqual({
      "retry-after": "30",
    });
  });

  it("hides unexpected errors and logs them", () => {
    logger.error.mockClear();
    const described = describeError(new Error("database password is hunter2"), logger);
    expect(described).toMatchObject({ status: 500, body: { error: { code: "internal" } } });
    expect(JSON.stringify(described.body)).not.toMatch(/hunter2/);
    expect(logger.error).toHaveBeenCalledOnce();
  });
});

describe("route registry", () => {
  it("validates params, query and body, with the location in the issue path", async () => {
    const { app } = testApp(editor, itemRoutes);
    const bad = await app.request("/api/items/abc", post({ name: 3 }));
    expect(bad.status).toBe(400);
    const { error } = ErrorBodySchema.parse(await bad.json());
    // Params are checked first: the body is not read for a request that is already wrong.
    expect(error.issues?.map((issue) => issue.path[0])).toEqual(["params"]);
    const body = await app.request("/api/items/1", post({ name: 3 }));
    expect(ErrorBodySchema.parse(await body.json()).error.issues?.[0]?.path).toEqual([
      "body",
      "name",
    ]);
    const ok = await app.request("/api/items/7", post({ name: "x" }));
    expect(ok.status).toBe(201);
    expect(await ok.json()).toEqual({ name: "x-7" });
  });

  it("refuses malformed JSON and other content types", async () => {
    const { app } = testApp(editor, itemRoutes);
    const malformed = await app.request("/api/items/1", post("{nope"));
    expect(malformed.status).toBe(400);
    expect(ErrorBodySchema.parse(await malformed.json()).error.message).toMatch(/not valid JSON/);
    const text = await app.request(
      "/api/items/1",
      post("name=x", { "content-type": "text/plain" }),
    );
    expect(text.status).toBe(400);
  });

  it("paginates with 20 by default and refuses more than 100", async () => {
    const { app } = testApp(editor, itemRoutes);
    expect(await (await app.request("/api/items")).json()).toEqual({
      items: [{ name: "a" }],
      total: 1,
      limit: 20,
      offset: 0,
    });
    expect((await app.request("/api/items?limit=100&offset=5")).status).toBe(200);
    for (const query of ["limit=101", "limit=0", "offset=-1", "limit=abc"]) {
      expect((await app.request(`/api/items?${query}`)).status).toBe(400);
    }
  });

  it("gates routes by session and capability", async () => {
    const anonymous = testApp(ANONYMOUS_ACTOR, itemRoutes).app;
    expect((await anonymous.request("/api/items/1", post({ name: "x" }))).status).toBe(401);
    const asEditor = await testApp(editor, itemRoutes).app.request("/api/items/1", {
      method: "DELETE",
      headers: { origin: SITE },
    });
    expect(asEditor.status).toBe(403);
    expect(ErrorBodySchema.parse(await asEditor.json()).error.details).toEqual({
      capability: "users:manage",
    });
    const admin = testApp(
      userActor(editor.type === "user" ? editor.id : "", "admin"),
      itemRoutes,
    ).app;
    const deleted = await admin.request("/api/items/1", {
      method: "DELETE",
      headers: { origin: SITE },
    });
    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe("");
  });

  it("checks responses against their schema", async () => {
    logger.error.mockClear();
    const res = await testApp(editor, itemRoutes).app.request("/api/broken");
    expect(res.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        message: expect.stringMatching(/GET \/api\/broken does not match its schema/),
      }),
    );
  });

  it("refuses a route defined twice", () => {
    const routes = createRouteRegistry();
    itemRoutes(routes);
    expect(() => itemRoutes(routes)).toThrow(/GET \/api\/items is defined twice/);
  });

  it("describes every mounted route", () => {
    const { app, routes } = testApp(editor, itemRoutes);
    const mounted = inspectRoutes(app)
      .filter((route) => !route.isMiddleware)
      .map((route) => `${route.method} ${route.path}`);
    expect(mounted.sort()).toEqual(
      routes
        .describe()
        .map((route) => `${route.method} ${route.path}`)
        .sort(),
    );
  });
});

describe("cross-site requests", () => {
  it("refuses changes with a session cookie from another origin or without one", async () => {
    const { app } = testApp(editor, itemRoutes);
    const foreign = await app.request(
      "/api/items/1",
      post({ name: "x" }, { origin: "https://evil.example" }),
    );
    expect(foreign.status).toBe(403);
    expect(ErrorBodySchema.parse(await foreign.json()).error.message).toMatch(/evil\.example/);
    const init = post({ name: "x" });
    const { origin: _, ...noOrigin } = init.headers;
    expect((await app.request("/api/items/1", { ...init, headers: noOrigin })).status).toBe(403);
    expect((await app.request("/api/items/1", init)).status).toBe(201);
  });

  it("lets reads through and leaves requests without a session to the access checks", async () => {
    const { app } = testApp(editor, itemRoutes);
    expect(
      (await app.request("/api/items", { headers: { origin: "https://evil.example" } })).status,
    ).toBe(200);
    const anonymous = testApp(ANONYMOUS_ACTOR, itemRoutes).app;
    expect(
      (
        await anonymous.request(
          "/api/items/1",
          post({ name: "x" }, { origin: "https://evil.example" }),
        )
      ).status,
    ).toBe(401);
  });
});

describe("issues of the services", () => {
  /** A route whose service fails with `issues`, relative to its input as the core reports them. */
  function failing(
    issues: ValidationIssue[],
    spec: { body?: z.ZodType | "binary"; query?: z.ZodType; input?: InputSources },
    strict = true,
  ) {
    const app = new Hono<ActorEnv>();
    const routes = createRouteRegistry();
    app.onError((error, c) => errorResponse(c, error, logger));
    routes.add({
      method: "POST",
      path: "/api/things",
      summary: "Fails in its service",
      access: "public",
      ...spec,
      response: { kind: "empty" },
      handler: () => {
        throw new ValidationError(issues);
      },
    });
    routes.mount(app, { capabilities: createCapabilityRegistry(), strict, logger });
    const hasBody = spec.body !== undefined && spec.body !== "binary";
    return app.request("/api/things?name=x", hasBody ? post({ name: "x" }) : { method: "POST" });
  }

  const pathsOf = async (res: Response) =>
    ErrorBodySchema.parse(await res.json()).error.issues?.map((issue) => issue.path);

  it("come from the JSON body by default", async () => {
    const res = await failing([{ path: ["values", "title"], message: "Required" }], {
      body: ItemSchema,
    });
    expect(res.status).toBe(400);
    expect(await pathsOf(res)).toEqual([["body", "values", "title"]]);
  });

  it("come from the query when the route has no JSON body", async () => {
    const res = await failing([{ path: ["locale"], message: "Invalid" }], {
      query: z.object({ name: z.string() }),
    });
    expect(await pathsOf(res)).toEqual([["query", "locale"]]);
  });

  it("follow the sources the route declares", async () => {
    const res = await failing(
      [
        { path: ["mime"], message: "Send a type" },
        { path: ["filename"], message: "Too long" },
        { path: [], message: "Empty file" },
      ],
      {
        body: "binary",
        input: {
          keys: { mime: ["header", "content-type"], filename: ["query", "filename"] },
          rest: ["body"],
        },
      },
    );
    expect(await pathsOf(res)).toEqual([
      ["header", "content-type"],
      ["query", "filename"],
      ["body"],
    ]);
  });

  it("are a bug when they cannot be located: an error in development and tests", async () => {
    logger.error.mockClear();
    const res = await failing([{ path: ["slug"], message: "Taken" }], {});
    expect(res.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      "Unhandled error in a request",
      expect.objectContaining({
        message: expect.stringMatching(/cannot locate the issue at \["slug"\]/),
      }),
    );
  });

  it("are logged and sent under body in production", async () => {
    logger.error.mockClear();
    const res = await failing([{ path: ["slug"], message: "Taken" }], {}, false);
    expect(res.status).toBe(400);
    expect(await pathsOf(res)).toEqual([["body", "slug"]]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringMatching(/POST \/api\/things: cannot locate/),
      expect.any(ValidationError),
    );
  });

  it("from the registry's own checks keep their location", async () => {
    const res = await failing([{ path: ["x"], message: "unused" }], {
      body: ItemSchema,
      input: { rest: ["query"] },
    });
    // A body that does not pass the schema fails before the service runs.
    const invalid = await testApp(editor, itemRoutes).app.request("/api/items/1", post({}));
    expect(await pathsOf(invalid)).toEqual([["body", "name"]]);
    expect(await pathsOf(res)).toEqual([["query", "x"]]);
  });
});
