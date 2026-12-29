// Fails the docs' build when a page links to a page of the site that was not
// built (`href="/…"`), so a broken internal link never reaches the docs.
// Links to other sites are not followed: the build stays offline.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const DIST = join(import.meta.dirname, "..", "dist");

function pagesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith(".html") && statSync(join(folder, file)).isFile(),
  );
}

/** Whether a site path names a built file: `/a/` is `a/index.html`, `/a` is `a` or `a/index.html`. */
function built(path: string): boolean {
  const clean = decodeURIComponent(path.split(/[?#]/)[0] ?? "");
  const file = join(DIST, clean);
  if (clean.endsWith("/")) return existsSync(join(file, "index.html"));
  return existsSync(file) || existsSync(join(file, "index.html"));
}

export function brokenLinks(dist: string = DIST): string[] {
  const broken: string[] = [];
  for (const page of pagesIn(dist)) {
    const html = readFileSync(join(dist, page), "utf8");
    for (const [, href] of html.matchAll(/\shref="(\/[^"/][^"]*|\/)"/g)) {
      if (href !== undefined && !built(href)) broken.push(`${page}: ${href}`);
    }
  }
  return broken;
}

if (import.meta.main) {
  const broken = brokenLinks();
  if (broken.length > 0) {
    console.error(`Broken internal links in the docs:\n${broken.map((l) => `  ${l}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`Docs' internal links: OK (${pagesIn(DIST).length} pages)`);
}
