import {
  type Actor,
  ConflictError,
  createRateLimiter,
  createReplayGuard,
  ForbiddenError,
  NotFoundError,
  PayloadTooLargeError,
  type RunningPluginRoutes,
  ValidationError,
  verifyHmac,
} from "@coreleaf/core";
import {
  DOWNLOAD_TYPES,
  FORM_FRAGMENT,
  FORM_MAX_BYTES,
  FORM_MAX_FIELDS,
  FORM_MAX_VALUE_LENGTH,
  FORM_RATE_LIMIT,
  HONEYPOT_FIELD,
  type PluginDownload,
  type PluginDownloadType,
  type PluginForm,
  type PluginFormAnswer,
  type PluginRequest,
  type PluginWebhook,
  type PluginWebhookRequest,
  type VerifyHmacOptions,
  WEBHOOK_MAX_BYTES,
  WEBHOOK_RATE_LIMIT,
  WEBHOOK_REPLAY_WINDOW_MS,
} from "@coreleaf/plugin-kit";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { FormErrorPage } from "../public/form-error-page.ts";
import type { ActorEnv } from "../routes/session.ts";
import { RateLimitedError } from "./errors.ts";
import type { FormDropLog } from "./form-drops.ts";
import { type MountOptions, type RouteRegistry, type ServedRoute, serveRoute } from "./registry.ts";

/** Where plugins' API routes live (ADR 0038): `/api/plugins/<plugin>/<path>`. */
export const PLUGIN_API_PREFIX = "/api/plugins/";

export interface PluginApiOptions extends MountOptions {
  /** The running plugins' routes, read per request: they follow activations. */
  routes: () => readonly RunningPluginRoutes[];
  /** The client's address, for the rate limits of webhooks and forms. */
  clientIp?: ((c: Context) => string | undefined) | undefined;
  /** The site's URL: a public form is sent from its origin. */
  baseUrl: string;
  /** Counts the submissions the honeypot or the antispam dropped, for System. */
  formDrops?: FormDropLog | undefined;
  /** Where a failing antispam hook is reported. */
  log?: ((message: string) => void) | undefined;
  /**
   * Runs a plugin's own function with the hooks' timeout and circuit breaker
   * (`Hooks.guard`): the fields of a form whose definition is its data.
   */
  guard?:
    | (<T>(owner: string, what: string, invoke: (signal: AbortSignal) => Promise<T>) => Promise<T>)
    | undefined;
  /** The core's page for a plain HTML form refused by its checks (ADR 0040). */
  formErrorPage?: FormErrorPage | undefined;
}

/** How long a plugin's antispam hook may take before the submission goes through. */
const ANTISPAM_TIMEOUT_MS = 2000;
/** Where public forms live (ADR 0038): `/api/forms/<plugin>/<form>`, under the API's reserved prefix. */
export const PLUGIN_FORMS_PREFIX = "/api/forms/";

/** Where a plugin's webhooks live under its prefix: its routes cannot use it. */
const WEBHOOKS_SEGMENT = "webhooks";

/** What a plugin's handler sees of who calls: never the session itself. */
function userOf(actor: Actor): PluginRequest<undefined, undefined, undefined>["user"] {
  return actor.type === "user" ? Object.freeze({ id: actor.id, role: actor.role }) : null;
}

/** A request path's segments, each decoded once; `null` when one is not valid. */
function segmentsOf(rawPath: string): string[] | null {
  try {
    return rawPath.split("/").map((segment) => decodeURIComponent(segment));
  } catch {
    return null;
  }
}

/** The params of a route's path in the request's segments, or `null` when it does not match. */
function match(routePath: string, segments: readonly string[]): Record<string, string> | null {
  const wanted = routePath.split("/");
  if (wanted.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (const [index, part] of wanted.entries()) {
    const segment = segments[index] ?? "";
    if (part.startsWith(":")) {
      if (segment === "") return null;
      params[part.slice(1)] = segment;
    } else if (part !== segment) {
      return null;
    }
  }
  return params;
}

/**
 * Serves the running plugins' API routes (ADR 0038). Mounted after the
 * core's routes, so the core's own routes under `/api/plugins` come first
 * (the manifest refuses a plugin named after one). The session, the origin
 * check and the body limit of `/api/*` apply; the access and the input are
 * checked as the core's are, and the answer always against its schema, of
 * which only what it declares is sent. A deactivated plugin's routes
 * answer 404.
 */
export function mountPluginRoutes(
  app: Hono<ActorEnv>,
  registry: RouteRegistry,
  options: PluginApiOptions,
): void {
  const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
  // Described, so OpenAPI and the coverage test know the prefix is served.
  registry.external({
    methods: [...methods],
    path: `${PLUGIN_API_PREFIX}*`,
    summary: "The running plugins' API routes (ADR 0038)",
    owner: "plugins",
  });
  // Per process (ADR 0040): with several processes, each counts on its own.
  const limiter = createRateLimiter();
  const replays = createReplayGuard();

  /**
   * An incoming webhook (ADR 0040): no session needed, so no origin check;
   * a rate limit per source, its own body limit, replay protection when it
   * declares it, and the raw body for its signature.
   */
  async function serveWebhook(
    c: Context<ActorEnv>,
    plugin: string,
    hook: PluginWebhook,
    context: RunningPluginRoutes["context"],
  ) {
    const scope = `${plugin}${hook.path}`;
    const source = options.clientIp?.(c) ?? "unknown";
    const limit = hook.rateLimit ?? WEBHOOK_RATE_LIMIT;
    const wait = limiter.hit(`${scope}\n${source}`, limit.max, limit.windowMs);
    if (wait !== null) throw new RateLimitedError(wait);

    const maxBytes = hook.maxBytes ?? WEBHOOK_MAX_BYTES;
    const declared = Number(c.req.header("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new PayloadTooLargeError(maxBytes, "body");
    }
    const rawBody = new Uint8Array(await c.req.arrayBuffer());
    if (rawBody.byteLength > maxBytes) throw new PayloadTooLargeError(maxBytes, "body");

    const headers: Record<string, string> = {};
    c.req.raw.headers.forEach((value, name) => {
      headers[name.toLowerCase()] = value;
    });
    if (hook.replay !== undefined) {
      const verdict = replays.check(
        scope,
        headers[hook.replay.timestamp],
        headers[hook.replay.id],
        hook.replay.windowMs ?? WEBHOOK_REPLAY_WINDOW_MS,
      );
      if (verdict === "missing") {
        throw ValidationError.at(
          ["headers"],
          `The webhook needs the ${hook.replay.timestamp} and ${hook.replay.id} headers`,
        );
      }
      if (verdict === "stale") {
        throw ValidationError.at(
          ["headers", hook.replay.timestamp],
          "The request is too old or from the future",
        );
      }
      if (verdict === "replayed")
        throw new ConflictError("This webhook request was already received");
    }

    const text = () => new TextDecoder().decode(rawBody);
    const request: PluginWebhookRequest = Object.freeze({
      rawBody,
      text,
      json() {
        try {
          return JSON.parse(text()) as unknown;
        } catch {
          throw ValidationError.at(["body"], "The body is not JSON");
        }
      },
      headers: Object.freeze(headers),
      query: Object.freeze({ ...c.req.query() }),
      verifyHmac: (verify: VerifyHmacOptions) =>
        verifyHmac({ ...verify, payload: verify.payload ?? rawBody }),
    });
    const answer = (await hook.handler(request, context)) ?? undefined;
    const status = answer?.status ?? (answer?.body === undefined ? 204 : 200);
    if (
      !Number.isInteger(status) ||
      !((status >= 200 && status < 300) || (status >= 400 && status < 500))
    ) {
      throw new Error(
        `The plugin "${plugin}" answered its webhook ${hook.path} with ${status}: use a 2xx or 4xx status, or throw`,
      );
    }
    if (answer?.body === undefined || status === 204) return c.body(null, status as 200);
    return c.json(answer.body, status as 200);
  }

  const site = new URL(options.baseUrl).origin;

  /** A form's fields: a urlencoded body as strings (a repeated name as a list), or a JSON object. */
  function fieldsOf(
    type: string,
    raw: Uint8Array,
  ): { fields: Record<string, unknown>; html: boolean } {
    const text = new TextDecoder().decode(raw);
    if (type === "application/x-www-form-urlencoded") {
      const fields: Record<string, unknown> = {};
      for (const [name, value] of new URLSearchParams(text)) {
        const current = fields[name];
        fields[name] =
          current === undefined
            ? value
            : [...(Array.isArray(current) ? current : [current]), value];
      }
      return { fields, html: true };
    }
    if (type === "application/json") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw ValidationError.at(["body"], "The body is not JSON");
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw ValidationError.at(["body"], "Send the form's fields as a JSON object");
      }
      return { fields: { ...(parsed as Record<string, unknown>) }, html: false };
    }
    throw ValidationError.at(
      ["body"],
      "Send the form as application/x-www-form-urlencoded or application/json",
    );
  }

  async function isSpam(plugin: string, form: string, fields: unknown): Promise<boolean> {
    for (const running of options.routes()) {
      if (running.antispam === null) continue;
      let timer: NodeJS.Timeout | undefined;
      try {
        const verdict = await Promise.race([
          Promise.resolve(running.antispam({ plugin, form, fields }, running.context)),
          new Promise<false>((resolve) => {
            timer = setTimeout(() => {
              options.log?.(
                `The antispam of "${running.name}" did not answer within ${ANTISPAM_TIMEOUT_MS / 1000} s`,
              );
              resolve(false);
            }, ANTISPAM_TIMEOUT_MS);
          }),
        ]);
        if (verdict === true) return true;
      } catch (error) {
        // A failing hook lets the submission through: it must not close the site's forms.
        options.log?.(
          `The antispam of "${running.name}" failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        clearTimeout(timer);
      }
    }
    return false;
  }

  /**
   * A public form (ADR 0040). It must come from the site: its Origin is the
   * site's, or the browser says Sec-Fetch-Site: same-origin; with neither it
   * is refused. No CSRF token: the page is cached and shared, and an
   * anonymous form has no session to forge (a session's request also passes
   * the origin check of /api/*). Then a rate limit per address, its size,
   * the honeypot, and only then the plugin's code: the fields of a form whose
   * definition is its data, then the running plugins' antispam (a refusal is
   * answered as a success and dropped), then its handler. Every answer is
   * `no-store`; a plain HTML form refused by these checks gets the core's
   * page, not JSON.
   */
  async function serveForm(c: Context<ActorEnv>, plugin: RunningPluginRoutes, form: PluginForm) {
    c.header("cache-control", "no-store");
    const origin = c.req.header("origin");
    const fetchSite = c.req.header("sec-fetch-site");
    if (origin !== site && fetchSite !== "same-origin") {
      throw new ForbiddenError(
        origin === undefined && fetchSite === undefined
          ? "A form is sent from the site: the request has no Origin or Sec-Fetch-Site header"
          : `A form is sent from the site, not from ${origin ?? fetchSite}`,
      );
    }
    // JSON when the request asks for it; otherwise a browser's plain form, sent
    // on with a 303 (post/redirect/get), so forms work without JavaScript.
    const wantsJson = (c.req.header("accept") ?? "").includes("application/json");
    const back = () => {
      const referer = c.req.header("referer");
      if (referer !== undefined) {
        try {
          const from = new URL(referer);
          if (from.origin === site) return `${from.pathname}${from.search}`;
        } catch {
          // Not a URL: the home page.
        }
      }
      return "/";
    };
    let labels: Readonly<Record<string, string>> = form.labels ?? {};
    try {
      return await checkAndHandle();
    } catch (error) {
      if (wantsJson || options.formErrorPage === undefined) throw error;
      const status =
        error instanceof ValidationError
          ? 400
          : error instanceof PayloadTooLargeError
            ? 413
            : error instanceof RateLimitedError
              ? 429
              : null;
      if (status === null) throw error;
      const problems =
        error instanceof ValidationError
          ? error.issues.map((issue) => {
              const [where, name] = issue.path;
              return {
                field: where === "body" && typeof name === "string" ? name : null,
                code: issue.code,
                message: issue.message,
              };
            })
          : [];
      const page = await options.formErrorPage({ status, problems, labels, back: back() });
      if (error instanceof RateLimitedError && error.retryAfter !== null) {
        page.headers.set("retry-after", String(error.retryAfter));
      }
      return page;
    }

    async function checkAndHandle() {
      const source = options.clientIp?.(c) ?? "unknown";
      const limit = form.rateLimit ?? FORM_RATE_LIMIT;
      const wait = limiter.hit(
        `form:${plugin.name}/${form.name}\n${source}`,
        limit.max,
        limit.windowMs,
      );
      if (wait !== null) throw new RateLimitedError(wait);
      const maxBytes = form.maxBytes ?? FORM_MAX_BYTES;
      const declared = Number(c.req.header("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes)
        throw new PayloadTooLargeError(maxBytes, "body");
      const raw = new Uint8Array(await c.req.arrayBuffer());
      if (raw.byteLength > maxBytes) throw new PayloadTooLargeError(maxBytes, "body");
      const type = (c.req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      const { fields } = fieldsOf(type, raw);

      // Dropped quietly, answered as an accepted one: a bot learns nothing from the answer.
      let accepted: PluginFormAnswer | undefined;
      const dropped = (reason: "honeypot" | "antispam") => {
        options.formDrops?.record(plugin.name, form.name, reason);
        return answerWith(accepted);
      };
      const honeypot = fields[HONEYPOT_FIELD];
      delete fields[HONEYPOT_FIELD];
      const caught = honeypot !== undefined && honeypot !== "";

      let schema: z.ZodType;
      if (form.fields instanceof z.ZodType) {
        if (caught) return dropped("honeypot");
        schema = form.fields;
      } else {
        const read = form.fields;
        tooLong(fields);
        const frozen = Object.freeze({ ...fields });
        const given = await guard(
          plugin.name,
          `the fields of form ${form.name}`,
          async (signal) => {
            const result = await read({ fields: frozen, signal }, plugin.context);
            if (result === null) return null;
            if (!(result.schema instanceof z.ZodObject)) {
              throw new Error(`The fields of form ${form.name} are not an object schema`);
            }
            const count = Object.keys(result.schema.shape).length;
            if (count > FORM_MAX_FIELDS) {
              throw new Error(
                `The fields of form ${form.name} are ${count}: a form has at most ${FORM_MAX_FIELDS}`,
              );
            }
            return result;
          },
        );
        if (given === null) throw new NotFoundError(`No form ${c.req.path}`);
        schema = given.schema;
        labels = given.labels ?? {};
        accepted = given.accepted;
        // After the form is known, so a dropped submission gets its accepted answer.
        if (caught) return dropped("honeypot");
      }

      const checked = schema.safeParse(fields);
      if (!checked.success) {
        throw new ValidationError(
          checked.error.issues.map((issue) => ({
            path: [
              "body",
              ...issue.path.map((part) => (typeof part === "symbol" ? String(part) : part)),
            ],
            message: issue.message,
            code: issue.code,
          })),
        );
      }
      if (await isSpam(plugin.name, form.name, checked.data)) return dropped("antispam");

      const actor = c.get("actor");
      const answer =
        (await form.handler({ fields: checked.data, user: userOf(actor) }, plugin.context)) ??
        undefined;
      return answerWith(answer);
    }

    /** A plain form goes on with a 303; a request for JSON gets the body, or a 204. */
    function answerWith(answer: PluginFormAnswer | undefined) {
      const redirect = answer?.redirect;
      if (redirect !== undefined && !/^\/(?![/\\])/.test(redirect)) {
        throw new Error(
          `The plugin "${plugin.name}" answered its form ${form.name} with a redirect off the site: ${redirect}`,
        );
      }
      const fragment = answer?.fragment;
      if (fragment !== undefined && !FORM_FRAGMENT.test(fragment)) {
        throw new Error(
          `The plugin "${plugin.name}" answered its form ${form.name} with a fragment that is not an id: ${fragment}`,
        );
      }
      if (!wantsJson) {
        const to = (redirect ?? back()).split("#")[0] ?? "/";
        return c.redirect(fragment === undefined ? to : `${to}#${fragment}`, 303);
      }
      if (answer?.body === undefined) return c.body(null, 204);
      return c.json(answer.body, 200);
    }
  }

  /** Every value sent to a form whose fields come from data is at most `FORM_MAX_VALUE_LENGTH`. */
  function tooLong(fields: Readonly<Record<string, unknown>>): void {
    const issues = Object.entries(fields).flatMap(([name, value]) =>
      (Array.isArray(value) ? value : [value]).some(
        (one) => typeof one === "string" && one.length > FORM_MAX_VALUE_LENGTH,
      )
        ? [
            {
              path: ["body", name],
              message: `At most ${FORM_MAX_VALUE_LENGTH} characters`,
              code: "too_big",
            },
          ]
        : [],
    );
    if (issues.length > 0) throw new ValidationError(issues);
  }

  /** A plugin's own function, with the hooks' timeout and circuit breaker; run as is without them. */
  function guard<T>(owner: string, what: string, invoke: (signal: AbortSignal) => Promise<T>) {
    return options.guard === undefined
      ? invoke(new AbortController().signal)
      : options.guard(owner, what, invoke);
  }

  registry.external({
    methods: ["POST"],
    path: `${PLUGIN_FORMS_PREFIX}*`,
    summary: "The running plugins' public forms (ADR 0038, ADR 0040)",
    owner: "plugins",
  });
  app.post(`${PLUGIN_FORMS_PREFIX}*`, (c) => {
    const segments = segmentsOf(new URL(c.req.url).pathname.slice(PLUGIN_FORMS_PREFIX.length));
    if (segments !== null) {
      for (const plugin of options.routes()) {
        const name = plugin.name.split("/");
        if (segments.length !== name.length + 1) continue;
        if (name.some((part, index) => segments[index] !== part)) continue;
        const form = plugin.forms.find((candidate) => candidate.name === segments[name.length]);
        if (form !== undefined) return serveForm(c, plugin, form);
      }
    }
    throw new NotFoundError(`No form ${c.req.path}`);
  });

  app.on([...methods], `${PLUGIN_API_PREFIX}*`, (c) => {
    const notFound = new NotFoundError(`No route ${c.req.method} ${c.req.path}`);
    const segments = segmentsOf(new URL(c.req.url).pathname.slice(PLUGIN_API_PREFIX.length));
    if (segments === null) throw notFound;
    for (const plugin of options.routes()) {
      const name = plugin.name.split("/");
      if (name.some((part, index) => segments[index] !== part)) continue;
      const rest = ["", ...segments.slice(name.length)];
      if (rest[1] === WEBHOOKS_SEGMENT) {
        if (c.req.method !== "POST") continue;
        const path = `/${rest.slice(2).join("/")}`;
        const hook = plugin.webhooks.find((candidate) => candidate.path === path);
        if (hook === undefined) continue;
        return serveWebhook(c, plugin.name, hook, plugin.context);
      }
      for (const route of plugin.routes) {
        if (route.method !== c.req.method) continue;
        const params = match(route.path, rest);
        if (params === null) continue;
        const path = `${PLUGIN_API_PREFIX}${plugin.name}${route.path}`;
        const served: ServedRoute = {
          method: route.method,
          path,
          summary: route.summary,
          access: route.access,
          params: route.params,
          query: route.query,
          body: route.body,
          // Checked below, by the plugin's handler wrapper; a download is a file the core writes.
          response:
            route.response.kind === "download"
              ? { kind: "file", description: route.response.description }
              : route.response,
          async handler({ params: parsed, query, body, actor }) {
            const result = await Promise.resolve()
              .then(() =>
                route.handler({ params: parsed, query, body, user: userOf(actor) }, plugin.context),
              )
              .catch(routeErrorOf);
            if (route.response.kind === "download") {
              return downloadResponse(plugin.name, route.response.type, result);
            }
            if (route.response.kind !== "json") return result;
            // A plugin's answer is always checked: it is code the core did not write.
            const checked = route.response.schema.safeParse(result);
            if (!checked.success) {
              throw new Error(
                `The plugin "${plugin.name}" answered ${route.method} ${path} out of its schema: ${checked.error.message}`,
              );
            }
            return checked.data;
          },
        };
        // A plugin's data is never kept by a browser or a proxy: its routes answer no-store.
        c.header("cache-control", "no-store");
        return serveRoute(served, c, params, options);
      }
    }
    throw notFound;
  });
}

/** `Forms — Contact 2026` → `forms-contact-2026`: ASCII letters and digits, at most 60. */
function asciiSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return slug === "" ? "download" : slug;
}

/**
 * A plugin's file (ADR 0038): its text streamed as the handler yields it,
 * pulled by the client, so a large file never sits in memory; the name is
 * the core's (an ASCII slug, the date and the type's extension), never the
 * plugin's raw text in a header.
 */
function downloadResponse(plugin: string, type: PluginDownloadType, result: unknown): Response {
  const file = result as Partial<PluginDownload> | null;
  const iterable = file?.body as AsyncIterable<string> | undefined;
  if (
    file === null ||
    typeof file?.name !== "string" ||
    iterable === undefined ||
    typeof iterable[Symbol.asyncIterator] !== "function"
  ) {
    throw new Error(`The plugin "${plugin}" answered a download without a name and a body`);
  }
  const iterator = iterable[Symbol.asyncIterator]();
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const next = await iterator.next();
          if (next.done === true) {
            controller.close();
            return;
          }
          if (typeof next.value !== "string") {
            throw new Error(
              `The plugin "${plugin}" yielded something other than text in a download`,
            );
          }
          controller.enqueue(encoder.encode(next.value));
        } catch (error) {
          controller.error(error);
        }
      },
      async cancel() {
        await iterator.return?.();
      },
    },
    { highWaterMark: 1 },
  );
  const date = new Date().toISOString().slice(0, 10);
  const name = `${asciiSlug(file.name)}-${date}.${DOWNLOAD_TYPES[type]}`;
  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": `${type}; charset=utf-8`,
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/**
 * A route's own 404 or 409 (`routeError` of the kit, ADR 0038) as the
 * core's error; anything else is thrown as is, a 500. Read by its shape: the
 * plugin may hold another copy of the kit.
 */
function routeErrorOf(error: unknown): never {
  if (error instanceof Error && error.name === "PluginRouteError") {
    const status = (error as { status?: unknown }).status;
    if (status === 404) throw new NotFoundError(error.message);
    if (status === 409) throw new ConflictError(error.message);
  }
  throw error;
}
