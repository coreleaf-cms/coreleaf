import { type CspDirective, embedFrameOrigins } from "@coreleaf/schema";

/** By directive, the origins a page's plugin blocks add (ADR 0049), sorted. */
export type PageCspSources = Readonly<Partial<Record<CspDirective, readonly string[]>>>;

/**
 * The public site's Content-Security-Policy (ADR 0029), the same on every
 * page, cached or not: no nonces. A page without islands allows no script;
 * one with islands allows the core's files and its import map, by hash.
 */
export function publicContentSecurityPolicy(options: {
  /** The origin media are served from when it is not the site's (S3, ADR 0023). */
  mediaOrigin?: string | undefined;
  /** The SHA-256 of the page's import map, base64; absent without islands. */
  importMapHash?: string | undefined;
  /** The preview's: the core's own script of its bar, from the site's origin (ADR 0027). */
  selfScripts?: boolean | undefined;
  /**
   * Origins the page's plugin blocks need (ADR 0049), already checked as
   * `https://<host>` by `cspSource`: only on pages that render those blocks.
   */
  blockSources?: PageCspSources | undefined;
}): string {
  const frames = embedFrameOrigins();
  let scripts = "script-src 'none'";
  if (options.importMapHash !== undefined) {
    scripts = `script-src 'self' 'sha256-${options.importMapHash}'`;
  } else if (options.selfScripts === true) scripts = "script-src 'self'";
  const sources = (directive: CspDirective, ...more: (string | undefined)[]) =>
    [
      directive,
      "'self'",
      ...new Set([
        ...more.filter((one) => one !== undefined),
        ...(options.blockSources?.[directive] ?? []),
      ]),
    ].join(" ");
  return [
    "default-src 'none'",
    scripts,
    "style-src 'self'",
    sources("img-src", options.mediaOrigin),
    "font-src 'self'",
    sources("connect-src"),
    `frame-src ${frames.length === 0 ? "'none'" : frames.join(" ")}`,
    "form-action 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'self'",
  ].join("; ");
}

/** Every answer of the public pipeline carries them, the 404 and the 500 included (ADR 0029). */
export const PUBLIC_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "SAMEORIGIN",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};
