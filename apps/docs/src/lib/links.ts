// Where the docs are published, and the check that keeps their internal links
// working there. They are served under a base path on GitHub Pages, so a link
// in the content carries it: `/coreleaf/sites/start-here/`. When the base
// changes (a domain of its own), the links change with it, and this check
// finds any that did not.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Where the docs are published. */
export const DOCS_SITE = "https://coreleaf-cms.github.io";
/** The path they are served under, without a trailing slash. */
export const DOCS_BASE = "/coreleaf";

function pagesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith(".html") && statSync(join(folder, file)).isFile(),
  );
}

/**
 * Whether a site path names a built file, under the base: `/base/a/` is
 * `a/index.html`, `/base/a` is `a` or `a/index.html`. A path without the
 * base leaves the docs, so it names nothing.
 */
export function built(path: string, dist: string, base: string = DOCS_BASE): boolean {
  const clean = decodeURIComponent(path.split(/[?#]/)[0] ?? "");
  if (clean !== base && !clean.startsWith(`${base}/`)) return false;
  const rest = clean.slice(base.length) || "/";
  const file = join(dist, rest);
  if (rest.endsWith("/")) return existsSync(join(file, "index.html"));
  return existsSync(file) || existsSync(join(file, "index.html"));
}

/** Every `href="/…"` and `src="/…"` of the built pages that names no built file. */
export function brokenLinks(dist: string, base: string = DOCS_BASE): string[] {
  const broken: string[] = [];
  for (const page of pagesIn(dist)) {
    const html = readFileSync(join(dist, page), "utf8");
    for (const [, url] of html.matchAll(/\s(?:href|src)="(\/[^"/][^"]*|\/)"/g)) {
      if (url !== undefined && !built(url, dist, base)) broken.push(`${page}: ${url}`);
    }
  }
  return broken;
}

/** The number of built pages. */
export function pageCount(dist: string): number {
  return pagesIn(dist).length;
}
