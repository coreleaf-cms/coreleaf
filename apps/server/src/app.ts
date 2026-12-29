import {
  type CapabilityRegistry,
  type ConfigService,
  type EntriesService,
  type Hooks,
  type MediaService,
  type MenusService,
  NotFoundError,
  PasswordChangeRequiredError,
  PayloadTooLargeError,
  type SchemaRegistry,
  type SettingsService,
  type SingletonsService,
  type SiteNotice,
  type TermsService,
  type Themes,
  type UsersService,
} from "@coreleaf/core";
import type { EntryTemplateCount } from "@coreleaf/db";
import type { PageNoticeLog, RenderErrorLog, UnknownTypeLog } from "@coreleaf/render";
import { api, type Job } from "@coreleaf/sdk";
import { getConnInfo } from "@hono/node-server/conninfo";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { type AdminOptions, adminRoutes } from "./admin.ts";
import type { Auth } from "./auth.ts";
import type { MigrationCopy } from "./backup/before-migrating.ts";
import type { ScheduledBackups } from "./backup/scheduled.ts";
import { DEFAULT_HARD_UPLOAD_LIMIT, DEFAULT_MAX_JSON_BYTES } from "./config.ts";
import { originCheck } from "./http/csrf.ts";
import {
  type ErrorLogger,
  errorResponse,
  RateLimitedError,
  ServiceUnavailableError,
} from "./http/errors.ts";
import type { FormDropLog } from "./http/form-drops.ts";
import { hstsFor } from "./http/https.ts";
import { mountPluginRoutes } from "./http/plugin-routes.ts";
import { createRouteRegistry, type RouteRegistry } from "./http/registry.ts";
import { logAddress, type RequestEntry } from "./log/logger.ts";
import {
  createAddressResolver,
  rateLimitKey,
  type TrustedProxies,
} from "./proxy/client-address.ts";
import { ASSET_HEADERS, ASSETS_PREFIX, SVG_POLICY } from "./public/assets.ts";
import { createFormErrorPage } from "./public/form-error-page.ts";
import type { PageCache } from "./public/page-cache.ts";
import { type PublicPipelineOptions, publicPipeline } from "./public/pipeline.ts";
import { isReservedPath } from "./public/reserved.ts";
import { appearanceRoutes } from "./routes/appearance.ts";
import { configRoutes } from "./routes/config.ts";
import { definitionRoutes } from "./routes/definitions.ts";
import { entryResponder, entryRoutes } from "./routes/entries.ts";
import { type InstallContext, installRoutes } from "./routes/install.ts";
import { type MailRoutesContext, mailRoutes } from "./routes/mail.ts";
import { MEDIA_HEADERS, MEDIA_PREFIX, mediaRoutes } from "./routes/media.ts";
import { menuRoutes } from "./routes/menus.ts";
import {
  blockRoutes,
  type PluginRoutesContext,
  pluginAdminRoutes,
  pluginRoutes,
} from "./routes/plugins.ts";
import { sampleContentRoutes } from "./routes/sample-content.ts";
import {
  type ActorEnv,
  actorMiddleware,
  BETTER_AUTH_OPEN_PATHS,
  passwordChangeGate,
  sessionRoutes,
} from "./routes/session.ts";
import { settingsRoutes } from "./routes/settings.ts";
import { singletonRoutes } from "./routes/singletons.ts";
import { systemRoutes } from "./routes/system.ts";
import { termRoutes } from "./routes/terms.ts";
import { userRoutes } from "./routes/users.ts";
import type { SampleContent } from "./sample-content.ts";

/** The header Better Auth reads the client address from; set only by the server. */
export const CLIENT_IP_HEADER = "x-cms-client-ip";

/** What Settings → System shows besides the hooks (phase 3 task 2). */
export interface SystemState {
  /** When this server started: what lives in memory is counted from here. */
  since: Date;
  themes: Themes;
  renderErrors: RenderErrorLog;
  /** Public forms' submissions the honeypot or the antispam dropped (ADR 0040). */
  formDrops?: FormDropLog;
  /** The copy made before the last core migrations (ADR 0056). Default: none. */
  migrationCopy?: (() => Promise<MigrationCopy | null>) | undefined;
  unknownTypes: UnknownTypeLog;
  /** What the public render worked around (ADR 0027). */
  pageNotices: PageNoticeLog;
  notices: () => Promise<readonly SiteNotice[]>;
  /** Scheduled backups (ADR 0060): `null` without them; `postgres` when they cannot run. */
  backups?: { scheduled: () => ScheduledBackups | null; problem: "postgres" | null } | undefined;
  /** Drops a secret from the restore's list (ADR 0060); `false` when it is not listed. */
  dismissLostSecret?: ((key: string) => Promise<boolean>) | undefined;
  /** Entries that chose a named template, by collection and template (ADR 0027). */
  templateCounts: () => Promise<readonly EntryTemplateCount[]>;
  /** The locations menus are assigned to (ADR 0031), read without a capability. */
  menuLocations: () => Promise<readonly string[]>;
  /** The page cache (ADR 0028); without it, System shows none and clearing it is a no-op. */
  pageCache?: PageCache | undefined;
  /** Where System records what an administrator did, such as emptying the cache. */
  log?: ((message: string) => void) | undefined;
  /** `CMS_SAFE_MODE` (ADR 0033). */
  safeMode?: boolean | undefined;
  /** Plugins' scheduled jobs (ADR 0041); without it, System lists none. */
  jobs?: SystemJobs | undefined;
}

/** What System shows of the job queue, and its "Retry" (ADR 0041). */
export interface SystemJobs {
  list(): Promise<readonly Job[]>;
  /** Runs a dead job again; `null` when there is no such dead job. */
  retry(id: string): Promise<Job | null>;
}

export interface AppContext {
  system: SystemState;
  auth: Auth;
  users: UsersService;
  entries: EntriesService;
  terms: TermsService;
  menus: MenusService;
  singletons: SingletonsService;
  media: MediaService;
  hooks: Hooks;
  registry: SchemaRegistry;
  capabilities: CapabilityRegistry;
  config: ConfigService;
  settings: SettingsService;
  /** Whether there is a key to encrypt secrets entered in the admin (ADR 0025). */
  encryption: () => boolean;
  /** The web installer (ADR 0024). */
  install: InstallContext;
  /** The starter's sample content (ADR 0063); without it, the site has none. */
  sampleContent?: SampleContent | undefined;
  /** The plugins and their lifecycle (ADR 0033); without it, no plugin routes. */
  plugins?: PluginRoutesContext | undefined;
  /** Settings › Email (ADR 0059); without it, the site has no mail server. */
  mail?: MailRoutesContext["mail"];
  /** The config folder (`CMS_CONFIG_DIR`), resolved. */
  configDir: string;
  /** The site's own URL; requests that change data must come from its origin. */
  baseUrl: string;
  /**
   * Whether the site can answer now: its database responds (ADR 0054).
   * `GET /api/health` answers 503 when it is false. Default: always.
   */
  health?: (() => Promise<boolean>) | undefined;
  /** The hard upload limit (`CMS_MAX_UPLOAD_BYTES`). Default: 64 MB. */
  maxUploadBytes?: number | undefined;
  /** The limit of every other request body (`CMS_MAX_JSON_BYTES`). Default: 2 MiB. */
  maxJsonBytes?: number | undefined;
  /** Where unexpected errors go. Default: `console`. */
  logger?: ErrorLogger | undefined;
  /**
   * The access log (ADR 0055): a line per request, its address truncated
   * unless `fullIp`. `/assets/` and `/media/` only when they answer 400 or
   * more. Default: none.
   */
  accessLog?: { request(entry: RequestEntry): void; fullIp: boolean } | undefined;
  /** The admin's build (ADR 0018). Default: not available. */
  admin?: AdminOptions | undefined;
  /** The public site (ADR 0027). Default: none, every other path answers the JSON 404. */
  public?:
    | Omit<
        PublicPipelineOptions,
        "terms" | "settings" | "entries" | "respond" | "baseUrl" | "logger" | "registry"
      >
    | undefined;
  /**
   * Development and tests: check JSON responses against their schemas, and
   * fail on a validation issue that cannot be located in the request.
   * Default: true.
   */
  strict?: boolean | undefined;
  /**
   * The client's address, for the rate limits. Default: the socket's remote
   * address; a header counts only from a trusted proxy (`createClientIp`,
   * ADR 0053).
   */
  clientIp?: ((c: Context) => string | undefined) | undefined;
}

export interface Api {
  app: Hono<ActorEnv>;
  /** Every route with its schemas (ADR 0017). */
  routes: RouteRegistry;
}

function socketAddress(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined;
  }
}

/**
 * The client's address as `server.trustedProxies` allows (ADR 0053): the
 * socket's, or a trusted proxy's header.
 */
export function createClientIp(
  trusted: TrustedProxies | undefined,
): (c: Context) => string | undefined {
  const resolve = createAddressResolver(trusted);
  return (c) => resolve(socketAddress(c), (name) => c.req.header(name));
}

/** Better Auth's 429, in the API's error shape and with a standard `Retry-After`. */
function rateLimited(response: Response): RateLimitedError {
  const seconds = Number(response.headers.get("x-retry-after"));
  return new RateLimitedError(Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null);
}

/** Builds the HTTP app without binding a port, so it can be tested in-process. */
export function createApp(context: AppContext): Api {
  const logger: ErrorLogger = context.logger ?? {
    error: (message, error) => console.error(message, error),
  };
  const app = new Hono<ActorEnv>();
  const routes = createRouteRegistry();

  app.onError((error, c) => errorResponse(c, error, logger));
  const clientIp = context.clientIp ?? createClientIp(undefined);
  // First, so it measures everything after it (ADR 0055).
  const { accessLog } = context;
  if (accessLog !== undefined) {
    app.use("*", async (c, next) => {
      const started = performance.now();
      await next();
      const { path } = c.req;
      const status = c.res.status;
      const quiet = path.startsWith(ASSETS_PREFIX) || path.startsWith(MEDIA_PREFIX);
      if (quiet && status < 400) return;
      accessLog.request({
        method: c.req.method,
        path,
        status,
        ms: Math.round(performance.now() - started),
        ip: logAddress(clientIp(c), accessLog.fullIp),
      });
    });
  }
  // Over HTTPS, every answer asks the browser to stay on it (ADR 0054).
  const hsts = hstsFor(context.baseUrl);
  if (hsts !== undefined) {
    app.use("*", async (c, next) => {
      await next();
      try {
        c.res.headers.set("strict-transport-security", hsts);
      } catch {
        // A response built elsewhere (Better Auth's) may have frozen headers.
        c.res = new Response(c.res.body, c.res);
        c.res.headers.set("strict-transport-security", hsts);
      }
    });
  }
  // Every body but an upload's, before anything reads it, Better Auth's included (ADR 0017).
  app.use("/api/*", routes.bodyLimit(context.maxJsonBytes ?? DEFAULT_MAX_JSON_BYTES));
  const site =
    context.public === undefined
      ? null
      : publicPipeline({
          ...context.public,
          entries: context.entries,
          terms: context.terms,
          settings: context.settings,
          registry: context.registry,
          respond: entryResponder(context),
          baseUrl: context.baseUrl,
          logger,
        });
  app.notFound((c) =>
    site !== null && !isReservedPath(c.req.path)
      ? site.serve(c)
      : c.json(
          { error: { code: "not_found", message: `No route for ${c.req.method} ${c.req.path}` } },
          404,
        ),
  );

  // Says only whether the database answers: nothing about the site (ADR 0054).
  routes.implement(api.health, {
    access: "public",
    handler: async () => {
      if (context.health !== undefined && !(await context.health())) {
        throw new ServiceUnavailableError("The database does not answer");
      }
      return { status: "ok" as const };
    },
  });

  // Better Auth: sign-in, sign-out and session (ADR 0014). It checks the
  // origin of its own requests.
  // What the core's own rate limits count by: IPv6 by its /64 (ADR 0053).
  // Better Auth groups IPv6 the same way from the address it is given.
  const limitKey = (c: Context): string | undefined => rateLimitKey(clientIp(c));
  routes.external({
    methods: ["GET", "POST"],
    path: "/api/auth/*",
    summary: "Sign-in, sign-out and session",
    owner: "better-auth",
  });
  app.on(["GET", "POST"], "/api/auth/*", async (c) => {
    const headers = new Headers(c.req.raw.headers);
    headers.delete(CLIENT_IP_HEADER);
    const ip = clientIp(c);
    if (ip !== undefined) headers.set(CLIENT_IP_HEADER, ip);
    // A user who must change a password an admin set may only sign in, read
    // the session and sign out here; the change goes through /api/me/password.
    if (!BETTER_AUTH_OPEN_PATHS.includes(c.req.path)) {
      const session = await context.auth.api.getSession({
        headers,
        query: { disableCookieCache: true },
      });
      if ((session?.user as { mustChangePassword?: unknown } | undefined)?.mustChangePassword) {
        throw new PasswordChangeRequiredError();
      }
    }
    const response = await context.auth.handler(new Request(c.req.raw, { headers }));
    if (response.status === 429) throw rateLimited(response);
    return response;
  });

  // The public site's files (ADR 0029): only what the map in memory holds.
  const assets = context.public?.assets;
  if (assets !== undefined) {
    routes.external({
      methods: ["GET"],
      path: `${ASSETS_PREFIX}*`,
      summary: "The active theme's files and the tokens' stylesheet",
      owner: "public-site",
    });
    // Hono answers HEAD with the GET route, without the body.
    app.get(`${ASSETS_PREFIX}*`, async (c) => {
      const file = await assets.file(c.req.path);
      if (file === null) {
        return c.json({ error: { code: "not_found", message: `No file at ${c.req.path}` } }, 404, {
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        });
      }
      const headers: Record<string, string> = { "content-type": file.type, ...ASSET_HEADERS };
      if (file.type.startsWith("image/svg+xml")) headers["content-security-policy"] = SVG_POLICY;
      return new Response(file.body, { headers });
    });
  }

  app.use(`${MEDIA_PREFIX}*`, async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(MEDIA_HEADERS)) c.res.headers.set(name, value);
    if (c.res.status !== 200) c.res.headers.set("cache-control", "no-store");
  });
  app.use("/api/*", actorMiddleware(context.auth));
  app.use("/api/*", originCheck(context.baseUrl));
  app.use("/api/*", passwordChangeGate());
  // The hard upload limit, before the body is read: by its Content-Length, or as it streams.
  const maxUploadBytes = context.maxUploadBytes ?? DEFAULT_HARD_UPLOAD_LIMIT;
  app.on(
    api.media.upload.method,
    api.media.upload.path,
    bodyLimit({
      maxSize: maxUploadBytes,
      onError: () => {
        throw new PayloadTooLargeError(maxUploadBytes);
      },
    }),
  );
  sessionRoutes(routes, context.users, context.capabilities, context.auth);
  entryRoutes(routes, context);
  definitionRoutes(routes, context.registry);
  termRoutes(routes, context.terms);
  singletonRoutes(routes, context.singletons);
  mediaRoutes(routes, context);
  userRoutes(routes, context.users);
  systemRoutes(routes, context);
  sampleContentRoutes(routes, context.sampleContent);
  mailRoutes(routes, { users: context.users, mail: context.mail });
  configRoutes(routes, {
    config: context.config,
    media: context.media,
    configDir: context.configDir,
    logger,
  });
  settingsRoutes(routes, {
    settings: context.settings,
    encryption: context.encryption,
    maxUploadBytes,
  });
  appearanceRoutes(routes, context);
  if (context.plugins !== undefined) {
    pluginRoutes(routes, context.plugins);
    blockRoutes(routes, context.plugins.plugins);
    pluginAdminRoutes(routes, context.plugins.plugins, context.capabilities);
  }
  // The preview of an entry (ADR 0027): read access, else 404; never the cache.
  routes.implement(api.preview.entry, {
    access: "session",
    async handler({ params, body, actor, c }) {
      const entry = await context.entries.preview(params.collection, params.id, body, { actor });
      const page = site === null ? null : await site.preview(c, entry, body.language);
      if (page === null) throw new NotFoundError("This entry has no public page to preview");
      return page;
    },
  });
  menuRoutes(routes, context);
  installRoutes(routes, {
    ...context.install,
    sampleContent: context.sampleContent,
    users: context.users,
    settings: context.settings,
    capabilities: context.capabilities,
    auth: context.auth,
    clientIp: limitKey,
  });
  adminRoutes(app, routes, context.admin ?? { dir: null });

  routes.mount(app, {
    capabilities: context.capabilities,
    strict: context.strict ?? true,
    logger,
  });
  // After the core's routes: its own under /api/plugins come first (ADR 0038).
  if (context.plugins !== undefined) {
    const { plugins } = context.plugins;
    mountPluginRoutes(app, routes, {
      capabilities: context.capabilities,
      strict: context.strict ?? true,
      logger,
      routes: () => plugins.runningRoutes(),
      clientIp: limitKey,
      baseUrl: context.baseUrl,
      log: (message) => logger.error(message, undefined),
      guard: (owner, what, invoke) => context.hooks.guard(owner, what, invoke),
      formDrops: context.system.formDrops,
      formErrorPage:
        context.public === undefined
          ? undefined
          : createFormErrorPage({
              locale: () => (context.public as NonNullable<typeof context.public>).site.locale(),
              stylesheets: () =>
                (context.public as NonNullable<typeof context.public>).assets.stylesheets(),
              script: context.public.assets.formBack,
            }),
    });
  }
  return { app, routes };
}
