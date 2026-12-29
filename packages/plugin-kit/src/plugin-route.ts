import { type Capability, CapabilitySchema, type Role } from "@coreleaf/schema";
import type { Parsed, ResponseOf } from "@coreleaf/sdk";
import { z } from "zod";
import type { PluginContext } from "./plugin.ts";

type Schema = z.ZodType;

export type PluginRouteMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * Who may call a plugin's route (ADR 0038): anyone, a signed-in user, or a
 * user with a capability. The core checks it before the handler runs.
 */
export type PluginRouteAccess = "public" | "session" | { readonly capability: Capability };

/**
 * The files a plugin's route may answer (ADR 0038), by type, with the
 * extension of the name the core gives them.
 */
export const DOWNLOAD_TYPES = { "text/csv": "csv" } as const;
export type PluginDownloadType = keyof typeof DOWNLOAD_TYPES;

/**
 * What a plugin's route answers: JSON checked by its schema, nothing (204),
 * or a file to download (`GET` only), streamed as the handler yields it.
 */
export type PluginRouteResponse =
  | { readonly kind: "json"; readonly status: 200 | 201; readonly schema: Schema }
  | { readonly kind: "empty" }
  | { readonly kind: "download"; readonly type: PluginDownloadType; readonly description: string };

/**
 * A file a route answers (ADR 0038): its name, of which the core keeps an
 * ASCII slug and adds the date and the type's extension, and its text,
 * yielded in batches and sent as it comes, so a large file never sits in
 * memory. The core adds `Content-Disposition` and `Cache-Control: no-store`.
 */
export interface PluginDownload {
  readonly name: string;
  readonly body: AsyncIterable<string>;
}

/** Declares a file answer of a route. */
export function download(
  type: PluginDownloadType,
  description: string,
): { readonly kind: "download"; readonly type: PluginDownloadType; readonly description: string } {
  return { kind: "download", type, description };
}

/** What a plugin's handler returns for its response. */
export type PluginResponseOf<R> = R extends { kind: "download" } ? PluginDownload : ResponseOf<R>;

/** What a plugin's handler receives: the request, parsed and checked. */
export interface PluginRequest<P, Q, B> {
  readonly params: Parsed<P>;
  readonly query: Parsed<Q>;
  readonly body: Parsed<B>;
  /** Who calls: a signed-in user, or `null` on a public route. */
  readonly user: { readonly id: string; readonly role: Role } | null;
}

/**
 * A route of a plugin's API (ADR 0038), served under `/api/plugins/<plugin>`
 * with the core's session, origin check, body limit and access check. Its
 * params, query and JSON body are checked by their schemas before the
 * handler runs, and its answer by the response's schema after.
 */
export interface PluginRoute<
  P extends Schema | undefined = Schema | undefined,
  Q extends Schema | undefined = Schema | undefined,
  B extends Schema | undefined = Schema | undefined,
  R extends PluginRouteResponse = PluginRouteResponse,
> {
  readonly method: PluginRouteMethod;
  /** Under the plugin's prefix, Hono's syntax: `/submissions/:id`. */
  readonly path: string;
  readonly summary: string;
  readonly access: PluginRouteAccess;
  readonly params?: P;
  readonly query?: Q;
  /** A JSON body; only `POST`, `PUT` and `PATCH` take one. */
  readonly body?: B;
  readonly response: R;
  handler(
    request: PluginRequest<P, Q, B>,
    context: PluginContext,
  ): Promise<PluginResponseOf<R>> | PluginResponseOf<R>;
}

/** Declares a plugin's route, keeping the exact types of its schemas for the handler. */
export function pluginRoute<
  P extends Schema | undefined = undefined,
  Q extends Schema | undefined = undefined,
  B extends Schema | undefined = undefined,
  R extends PluginRouteResponse = PluginRouteResponse,
>(route: PluginRoute<P, Q, B, R>): PluginRoute<P, Q, B, R> {
  return Object.freeze({ ...route });
}

/** A path under the plugin's prefix: lowercase segments or `:params`, no trailing slash. */
export const PluginRoutePathSchema = z
  .string()
  .max(200)
  .regex(
    /^(?:\/(?:[a-z0-9]+(?:-[a-z0-9]+)*|:[a-zA-Z][a-zA-Z0-9]*))+$/,
    "Use a path like /submissions/:id: lowercase segments or :params, no trailing slash",
  )
  .refine((path) => path.split("/")[1] !== "webhooks", {
    message: "/webhooks is where the plugin's webhooks are served: use another path",
  });

const isSchema = (value: unknown) => value instanceof z.ZodType;

const RouteSchema = z
  .strictObject({
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
    path: PluginRoutePathSchema,
    summary: z.string().min(1).max(200),
    access: z.union([
      z.literal("public"),
      z.literal("session"),
      z.strictObject({ capability: CapabilitySchema }),
    ]),
    params: z.custom<Schema>(isSchema, { message: "Expected a Zod schema" }).optional(),
    query: z.custom<Schema>(isSchema, { message: "Expected a Zod schema" }).optional(),
    body: z.custom<Schema>(isSchema, { message: "Expected a Zod schema" }).optional(),
    response: z.union([
      z.strictObject({
        kind: z.literal("json"),
        status: z.union([z.literal(200), z.literal(201)]),
        schema: z.custom<Schema>(isSchema, { message: "Expected a Zod schema" }),
      }),
      z.strictObject({ kind: z.literal("empty") }),
      z.strictObject({
        kind: z.literal("download"),
        type: z.enum(Object.keys(DOWNLOAD_TYPES) as [PluginDownloadType]),
        description: z.string().min(1).max(200),
      }),
    ]),
    handler: z.custom<(...args: never[]) => unknown>((value) => typeof value === "function", {
      message: "Expected a function",
    }),
  })
  .superRefine((route, ctx) => {
    if (route.body !== undefined && !["POST", "PUT", "PATCH"].includes(route.method)) {
      ctx.addIssue({
        code: "custom",
        path: ["body"],
        message: `A ${route.method} route takes no body`,
      });
    }
    if (route.response.kind === "download" && route.method !== "GET") {
      ctx.addIssue({
        code: "custom",
        path: ["response"],
        message: "A file is downloaded with GET",
      });
    }
    const declared = [...route.path.matchAll(/:([a-zA-Z0-9]+)/g)].map((match) => match[1]);
    if (new Set(declared).size !== declared.length) {
      ctx.addIssue({ code: "custom", path: ["path"], message: "A param is named twice" });
    }
    if (declared.length > 0 && route.params === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["params"],
        message: "A path with :params needs a params schema",
      });
    }
  });

/** A plugin's routes: each method and path once. */
export const PluginRoutesSchema = z.array(RouteSchema).superRefine((routes, ctx) => {
  const seen = new Set<string>();
  routes.forEach((route, index) => {
    // `/a/:id` and `/a/:slug` are the same route.
    const key = `${route.method} ${route.path.replace(/:[a-zA-Z0-9]+/g, ":")}`;
    if (seen.has(key)) {
      ctx.addIssue({
        code: "custom",
        path: [index, "path"],
        message: `${route.method} ${route.path} is defined twice`,
      });
    }
    seen.add(key);
  });
});

/** The statuses a plugin's route may answer with an error of its own (ADR 0038). */
export type PluginRouteErrorStatus = 404 | 409;

/**
 * An error a route answers instead of a 500 (ADR 0038): 404 when what it
 * names does not exist, 409 when the request conflicts with its state. The
 * core writes the answer, `not_found` or `conflict` with the message.
 */
export class PluginRouteError extends Error {
  override readonly name = "PluginRouteError";
  readonly status: PluginRouteErrorStatus;
  constructor(status: PluginRouteErrorStatus, message: string) {
    super(message);
    this.status = status;
  }
}

/** Throws a route's own 404 or 409. */
export function routeError(status: PluginRouteErrorStatus, message: string): never {
  throw new PluginRouteError(status, message);
}
