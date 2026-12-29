// Fails the docs' build when a page links to a page or file of the site that
// was not built, or to a site path without the base the docs are served
// under, so a broken internal link never reaches the docs. Links to other
// sites are not followed: the build stays offline.
import { join } from "node:path";
import { brokenLinks, pageCount } from "../src/lib/links.ts";

const DIST = join(import.meta.dirname, "..", "dist");

const broken = brokenLinks(DIST);
if (broken.length > 0) {
  console.error(`Broken internal links in the docs:\n${broken.map((l) => `  ${l}`).join("\n")}`);
  process.exit(1);
}
console.log(`Docs' internal links: OK (${pageCount(DIST)} pages)`);
