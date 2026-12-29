/**
 * HTTPS as the site's own URL says (ADR 0054). Behind a proxy or a tunnel
 * Node receives plain HTTP while visitors use HTTPS, so the base URL decides,
 * not the request.
 */

/** HSTS's value: a year, without `includeSubDomains` nor `preload`, which reach other hosts. */
export const HSTS_VALUE = "max-age=31536000";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether visitors reach the site over HTTPS: its base URL is `https:`. */
export function servesHttps(baseUrl: string): boolean {
  return new URL(baseUrl).protocol === "https:";
}

/**
 * The `Strict-Transport-Security` value for the site, or undefined: only over
 * HTTPS, and never on localhost, where it would stick to every local project.
 */
export function hstsFor(baseUrl: string): string | undefined {
  const url = new URL(baseUrl);
  if (url.protocol !== "https:") return undefined;
  if (LOCAL_HOSTS.has(url.hostname) || url.hostname.endsWith(".localhost")) return undefined;
  return HSTS_VALUE;
}
