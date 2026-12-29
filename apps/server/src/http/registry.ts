import {
  type Actor,
  ANONYMOUS_ACTOR,
  type CapabilityRegistry,
  ConflictError,
  PayloadTooLargeError,
  type SchemaRegistry,
  UnauthenticatedError,
  ValidationError,
  type ValidationIssue,
} from "@coreleaf/core";
import { type Capability, issuesFromZod } from "@coreleaf/schema";
import {
  type BodySpec,
  type FormBodySpec,
  type HttpMethod,
  type IssueLocation,
  isFormBody,
  type Parsed,
  type ResponseOf,
  type ResponseSpec,
  type RouteContract,
} from "@coreleaf/sdk";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { z } from "zod";
import type { ActorEnv } from "../routes/session.ts";
import type { ErrorLogger } from "./errors.ts";

/**
 * Who may call a route. The services check the finer capabilities (per
 * collection, own or others' content) themselves; this is the gate in front.
 */
export type RouteAccess = "public" | "session" | { capability: Capability };

type Schema = z.ZodType;

type BodyOf<B> = B extends "binary" ? ReadableStream<Uint8Array> : Parsed<B>;

export interface HandlerInput<P, Q, B> {
  params: Parsed<P>;
  query: Parsed<Q>;
  body: BodyOf<B>;
  actor: Actor;
  c: Context<ActorEnv>;
}

/**
 * The concrete schemas of a generic route for one definition, e.g. the entry
 * routes of `posts` with its fields (for OpenAPI, phase 6).
 */
export interface RouteVariant {
  path: string;
  body?: Schema;
  response?: Schema;
}

/** A prefix that locates an issue in the request: `["body"]`, `["header", "content-type"]`. */
export type IssuePrefix = readonly [IssueLocation, ...(string | number)[]];

/**
 * Where the input of a route's service comes from, so the issues of its
 * validation errors point to the request (ADR 0017): the core knows nothing
 * about HTTP. By default the input is the JSON body when the route has one,
 * else the query.
 */
export interface InputSources {
  /** Replaces the first key of an issue: `{ mime: ["header", "content-type"] }`. */
  keys?: Readonly<Record<string, IssuePrefix>>;
  /** Goes before an issue whose first key is not in `keys`. */
  rest?: IssuePrefix;
}

/** What the server adds to a contract: who may call the route and what it does. */
export interface RouteImplementation<P, Q, B, R> {
  access: RouteAccess;
  input?: InputSources;
  variants?: (schemas: SchemaRegistry) => RouteVariant[];
  handler(input: HandlerInput<P, Q, B>): Promise<ResponseOf<R>> | ResponseOf<R>;
}

/** A route of the server's own, outside the API contract (the files under `/media/`). */
export interface RouteSpec<
  P extends Schema | undefined = undefined,
  Q extends Schema | undefined = undefined,
  B extends BodySpec | undefined = undefined,
  R extends ResponseSpec = ResponseSpec,
> extends RouteContract<P, Q, B, R>,
    RouteImplementation<P, Q, B, R> {}

/** A route served by a library rather than the registry (Better Auth). */
export interface ExternalRoute {
  methods: HttpMethod[];
  path: string;
  summary: string;
  owner: string;
}

/** What the registry knows about a route, for the coverage test and OpenAPI. */
export interface RouteDescription {
  method: HttpMethod;
  path: string;
  summary: string;
  access: RouteAccess | "external";
  params?: Schema | undefined;
  query?: Schema | undefined;
  body?: BodySpec | undefined;
  response: ResponseSpec | { kind: "external"; owner: string };
  variants: RouteVariant[];
  /** The contract of `@coreleaf/sdk` the route implements, if any (ADR 0021). */
  contract?: RouteContract | undefined;
}

export interface MountOptions {
  capabilities: CapabilityRegistry;
  /**
   * Development and tests: check every JSON response against its schema, and
   * fail on a validation issue that cannot be located in the request.
   * Production logs such an issue and sends it under `body`.
   */
  strict: boolean;
  logger: ErrorLogger;
}

export interface RouteRegistry {
  /** Serves a route of the API contract (ADR 0021). */
  implement<
    P extends Schema | undefined,
    Q extends Schema | undefined,
    B extends BodySpec | undefined,
    R extends ResponseSpec,
  >(contract: RouteContract<P, Q, B, R>, implementation: RouteImplementation<P, Q, B, R>): void;
  /** Serves a route outside the API contract. */
  add<
    P extends Schema | undefined = undefined,
    Q extends Schema | undefined = undefined,
    B extends BodySpec | undefined = undefined,
    R extends ResponseSpec = ResponseSpec,
  >(spec: RouteSpec<P, Q, B, R>): void;
  external(route: ExternalRoute): void;
  /**
   * The limit of every request body but an upload's (ADR 0017): checked
   * before anything reads it, on every route, those served by a library and
   * unknown paths included. Routes with a binary body keep their own limit.
   */
  bodyLimit(maxBytes: number): MiddlewareHandler;
  /** Every route; generic routes carry their variants for the current definitions. */
  describe(schemas?: SchemaRegistry): RouteDescription[];
  mount(app: Hono<ActorEnv>, options: MountOptions): void;
}

// Erased form of a spec, once its types have been checked by `add`.
export interface ServedRoute {
  method: HttpMethod;
  path: string;
  summary: string;
  access: RouteAccess;
  params?: Schema | undefined;
  query?: Schema | undefined;
  body?: BodySpec | undefined;
  response: ResponseSpec;
  variants?: ((schemas: SchemaRegistry) => RouteVariant[]) | undefined;
  contract?: RouteContract | undefined;
  input?: InputSources | undefined;
  handler(input: {
    params: unknown;
    query: unknown;
    body: unknown;
    actor: Actor;
    c: Context<ActorEnv>;
  }): unknown;
}

function parseInput(schema: Schema, input: unknown, at: string): unknown {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError(issuesFromZod(result.error, input, [at]));
  return result.data;
}

async function readJson(c: Context): Promise<unknown> {
  const type = c.req.header("content-type") ?? "";
  if (!/^application\/json\b/i.test(type)) {
    throw ValidationError.at(["body"], "Send the body as JSON (Content-Type: application/json)");
  }
  try {
    return await c.req.json();
  } catch {
    throw ValidationError.at(["body"], "The body is not valid JSON");
  }
}

/** A form's field holding JSON (`FormBodySpec`). */
async function readFormJson(c: Context, body: FormBodySpec): Promise<unknown> {
  const type = c.req.header("content-type") ?? "";
  if (!/^application\/x-www-form-urlencoded\b/i.test(type)) {
    throw ValidationError.at(
      ["body"],
      "Send the body as a form (Content-Type: application/x-www-form-urlencoded)",
    );
  }
  const fields = new URLSearchParams(await c.req.text());
  const value = fields.get(body.field);
  if (value === null) {
    throw ValidationError.at(["body"], `The form has no field "${body.field}"`);
  }
  try {
    return JSON.parse(value);
  } catch {
    throw ValidationError.at(["body"], `The form field "${body.field}" is not valid JSON`);
  }
}

function checkAccess(access: RouteAccess, actor: Actor, capabilities: CapabilityRegistry): void {
  if (access === "public") return;
  if (access === "session") {
    if (actor.type !== "user") throw new UnauthenticatedError();
    return;
  }
  capabilities.require(actor, access.capability);
}

/** The default source of a service's input: the JSON body, else the query. */
function defaultSource(route: ServedRoute): IssuePrefix | undefined {
  if (route.body !== undefined && route.body !== "binary") return ["body"];
  if (route.query !== undefined) return ["query"];
  return undefined;
}

/**
 * Puts the issues of a service's validation error where they are in the
 * request: `["values", "title"]` → `["body", "values", "title"]`.
 */
function locateIssues(
  error: ValidationError | ConflictError,
  route: ServedRoute,
  { strict, logger }: Pick<MountOptions, "strict" | "logger">,
): ValidationIssue[] {
  const rest = route.input?.rest ?? defaultSource(route);
  const keys = route.input?.keys ?? {};
  // Only the path moves: the code and its parameters stay as they are (ADR 0017).
  return error.issues.map(({ path, ...issue }) => {
    const [first, ...tail] = path;
    const keyed = typeof first === "string" && Object.hasOwn(keys, first) ? keys[first] : undefined;
    if (keyed !== undefined) return { ...issue, path: [...keyed, ...tail] };
    if (rest !== undefined) return { ...issue, path: [...rest, ...path] };
    const problem = `${route.method} ${route.path}: cannot locate the issue at ${JSON.stringify(path)} in the request; declare the route's input sources`;
    if (strict) throw new Error(problem);
    logger.error(problem, error);
    return { ...issue, path: ["body", ...path] };
  });
}

const emptyStream = () => new ReadableStream<Uint8Array>({ start: (c) => c.close() });

/** Methods whose requests carry a body. */
const BODY_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** A route's path, in Hono's syntax, as a regular expression over a request's path. */
export function pathPattern(path: string): RegExp {
  const source = path
    .split("/")
    .map((segment) =>
      segment.startsWith(":") ? "[^/]+" : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("/");
  return new RegExp(`^${source}$`);
}

/**
 * Serves one route: its access, its input checked by its schemas, its
 * handler, and its answer checked by its schema in strict mode. The
 * registry's routes and the plugins' (ADR 0038) are served the same way.
 */
export async function serveRoute(
  route: ServedRoute,
  c: Context<ActorEnv>,
  rawParams: Record<string, string>,
  { capabilities, strict, logger }: MountOptions,
): Promise<Response> {
  // Routes outside /api (health, media files) have no session.
  const actor = c.get("actor") ?? ANONYMOUS_ACTOR;
  checkAccess(route.access, actor, capabilities);
  const params =
    route.params === undefined ? undefined : parseInput(route.params, rawParams, "params");
  const query =
    route.query === undefined ? undefined : parseInput(route.query, c.req.query(), "query");
  let body: unknown;
  if (route.body === "binary") body = c.req.raw.body ?? emptyStream();
  else if (isFormBody(route.body))
    body = parseInput(route.body.schema, await readFormJson(c, route.body), "body");
  else if (route.body !== undefined) body = parseInput(route.body, await readJson(c), "body");

  let result: unknown;
  try {
    result = await route.handler({ params, query, body, actor, c });
  } catch (error) {
    // The registry's own issues (above) are located already; the handler's are not.
    if (error instanceof ValidationError) {
      throw new ValidationError(locateIssues(error, route, { strict, logger }));
    }
    if (error instanceof ConflictError && error.issues.length > 0) {
      // The same error, so its class and details stay.
      error.issues = locateIssues(error, route, { strict, logger });
    }
    throw error;
  }
  const response = route.response;
  if (response.kind === "empty") return c.body(null, 204);
  if (response.kind === "file") return result as Response;
  if (strict) {
    const checked = response.schema.safeParse(result);
    if (!checked.success) {
      throw new Error(
        `The response of ${route.method} ${route.path} does not match its schema: ${checked.error.message}`,
      );
    }
  }
  return c.json(result as object, response.status);
}

export function createRouteRegistry(): RouteRegistry {
  const routes: ServedRoute[] = [];
  const patterns = new Map<ServedRoute, RegExp>();
  const patternOf = (route: ServedRoute) => {
    let pattern = patterns.get(route);
    if (pattern === undefined) {
      pattern = pathPattern(route.path);
      patterns.set(route, pattern);
    }
    return pattern;
  };
  const externals: ExternalRoute[] = [];

  function push(spec: ServedRoute): void {
    const duplicate = routes.find((r) => r.method === spec.method && r.path === spec.path);
    if (duplicate !== undefined) {
      throw new Error(`Route ${spec.method} ${spec.path} is defined twice`);
    }
    routes.push(spec);
  }

  return {
    implement(contract, implementation) {
      if (routes.some((r) => r.contract === contract)) {
        throw new Error(`Route ${contract.method} ${contract.path} is implemented twice`);
      }
      push({ ...contract, ...implementation, contract } as unknown as ServedRoute);
    },

    add(spec) {
      push(spec as unknown as ServedRoute);
    },

    external(route) {
      externals.push(route);
    },

    bodyLimit(maxBytes) {
      const limited = bodyLimit({
        maxSize: maxBytes,
        onError: () => {
          throw new PayloadTooLargeError(maxBytes, "body");
        },
      });
      return async (c, next) => {
        if (!BODY_METHODS.has(c.req.method)) return next();
        const route = routes.find(
          (r) => r.method === c.req.method && patternOf(r).test(c.req.path),
        );
        // Uploads stream to the storage under their own limit.
        if (route?.body === "binary") return next();
        return limited(c, next);
      };
    },

    describe(schemas) {
      return [
        ...routes.map(
          (route): RouteDescription => ({
            method: route.method,
            path: route.path,
            summary: route.summary,
            access: route.access,
            params: route.params,
            query: route.query,
            body: route.body,
            response: route.response,
            variants: schemas === undefined ? [] : (route.variants?.(schemas) ?? []),
            contract: route.contract,
          }),
        ),
        ...externals.flatMap((route) =>
          route.methods.map(
            (method): RouteDescription => ({
              method,
              path: route.path,
              summary: route.summary,
              access: "external",
              response: { kind: "external", owner: route.owner },
              variants: [],
            }),
          ),
        ),
      ];
    },

    mount(app, { capabilities, strict, logger }) {
      for (const route of routes) {
        app.on(route.method, route.path, (c) =>
          serveRoute(route, c, c.req.param(), { capabilities, strict, logger }),
        );
      }
    },
  };
}
