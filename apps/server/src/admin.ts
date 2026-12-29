// Serves the admin's build under /admin (ADR 0018).
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { embedFrameOrigins } from "@coreleaf/schema";
import type { Hono } from "hono";
import type { RouteRegistry } from "./http/registry.ts";
import type { ActorEnv } from "./routes/session.ts";

export const ADMIN_PREFIX = "/admin";

export interface AdminOptions {
  /** The admin's build folder (`dist` of `@coreleaf/admin`); `null` when it is not available. */
  readonly dir: string | null;
  /** The origin media are served from when it is not the site's (S3, ADR 0023). */
  readonly mediaOrigin?: string | undefined;
}

/** The `<meta>` the admin reads its style nonce from (ADR 0018). */
export const NONCE_META = "csp-nonce";

/**
 * The admin's Content-Security-Policy: no inline scripts, frames only from embed providers.
 * `styleNonce` allows the `<style>` tags the admin's components insert (Radix's scroll lock);
 * scripts never get a nonce. `importMapHash` allows the import map of `index.html`, the
 * only inline script, by its SHA-256 (ADR 0037).
 */
export function adminContentSecurityPolicy(
  mediaOrigin?: string,
  styleNonce?: string,
  importMapHash?: string,
): string {
  const frames = embedFrameOrigins();
  return [
    "default-src 'self'",
    `script-src 'self'${importMapHash === undefined ? "" : ` 'sha256-${importMapHash}'`}`,
    `style-src 'self'${styleNonce === undefined ? "" : ` 'nonce-${styleNonce}'`}`,
    `img-src 'self' data: blob:${mediaOrigin === undefined ? "" : ` ${mediaOrigin}`}`,
    "font-src 'self'",
    "connect-src 'self'",
    `frame-src ${frames.length === 0 ? "'none'" : frames.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

const ASSET_TYPES: Readonly<Record<string, string>> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".map": "application/json",
};

/** File names Vite gives hashed assets; anything else (paths, dot segments) is refused. */
const ASSET_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

const NOT_BUILT =
  "The admin is not built. Run `pnpm build`, or `pnpm dev` to work on it with Vite.";

export function adminRoutes(app: Hono<ActorEnv>, routes: RouteRegistry, options: AdminOptions) {
  const policy = adminContentSecurityPolicy(options.mediaOrigin);

  routes.external({
    methods: ["GET"],
    path: `${ADMIN_PREFIX}/assets/:name`,
    summary: "The admin's hashed assets",
    owner: "admin",
  });
  routes.external({
    methods: ["GET"],
    path: `${ADMIN_PREFIX}/*`,
    summary: "The admin's single-page app and its assets",
    owner: "admin",
  });

  app.use(`${ADMIN_PREFIX}/*`, async (c, next) => {
    await next();
    // index.html sets its own policy, with the nonce of that response.
    if (!c.res.headers.has("content-security-policy")) {
      c.res.headers.set("content-security-policy", policy);
    }
    c.res.headers.set("x-frame-options", "DENY");
    c.res.headers.set("x-content-type-options", "nosniff");
    c.res.headers.set("referrer-policy", "same-origin");
  });

  app.get(`${ADMIN_PREFIX}/assets/:name`, async (c) => {
    const name = c.req.param("name");
    const type = ASSET_TYPES[extname(name)];
    // A missing asset is a 404, never index.html: a stale chunk must fail as a script, not load HTML.
    if (options.dir === null || type === undefined || !ASSET_NAME.test(name)) return notFound();
    const body = await readFile(join(options.dir, "assets", name)).catch(() => null);
    if (body === null) return notFound();
    return new Response(body, {
      headers: {
        "content-type": type,
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  });

  // Every other path is a client route: TanStack Router resolves it from index.html.
  app.get(`${ADMIN_PREFIX}/*`, async (c) => {
    if (c.req.path === ADMIN_PREFIX) return c.redirect(`${ADMIN_PREFIX}/`, 301);
    const html =
      options.dir === null
        ? null
        : await readFile(join(options.dir, "index.html"), "utf8").catch(() => null);
    if (html === null) {
      return new Response(NOT_BUILT, {
        status: 503,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      });
    }
    // A new nonce for each response; index.html is never cached, so it is never reused.
    const nonce = randomBytes(16).toString("base64");
    return new Response(withNonce(html, nonce), {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-cache",
        "content-security-policy": adminContentSecurityPolicy(
          options.mediaOrigin,
          nonce,
          importMapHashOf(html),
        ),
      },
    });
  });
}

/** The SHA-256 of the import map of index.html, base64; `undefined` without one. */
export function importMapHashOf(html: string): string | undefined {
  const map = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  if (map === null) return undefined;
  return createHash("sha256")
    .update(map[1] ?? "")
    .digest("base64");
}

/** Adds the nonce's `<meta>` at the start of `<head>`. */
function withNonce(html: string, nonce: string): string {
  const meta = `<meta name="${NONCE_META}" content="${nonce}">`;
  const head = html.match(/<head[^>]*>/i);
  if (head === null) return `${meta}${html}`;
  const at = (head.index ?? 0) + head[0].length;
  return `${html.slice(0, at)}${meta}${html.slice(at)}`;
}

function notFound(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}
