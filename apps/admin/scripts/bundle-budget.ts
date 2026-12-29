// The size budget of the admin's initial chunk: the entry script of `dist/index.html`
// and every module it imports statically, in gzip, plus the largest catalog of the
// admin's text (loaded before the first render). Other lazy chunks are not counted.
// Runs after `vite build`; the build fails when the chunk is over the budget.
//
// The budget changes only with a decision recorded in an ADR (ADR 0018 and
// its amendments), never silently.
import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { gzipSync } from "node:zlib";
import { ADMIN_LOCALES } from "@coreleaf/admin-ui";

/**
 * 186.0 KB measured after making every screen lazy (phase 2, task 4), plus 5 %;
 * raised to 197.0 KB for the import map's shared modules (phase 4 step 3j, ADR 0037).
 */
export const BUDGET_BYTES = 197_000;

const dist = join(import.meta.dirname, "..", "dist");
const html = readFileSync(join(dist, "index.html"), "utf8");

/** Paths under `dist`, from the `/admin/assets/…` URLs of index.html. */
const fromUrl = (url: string) => url.replace(/^\/admin\//, "");

const pending = [
  ...html.matchAll(/<script type="module"[^>]*\ssrc="([^"]+)"/g),
  // The theme's classic script (src/theme-boot.js): it blocks the first paint.
  ...html.matchAll(/<script src="([^"]+)"/g),
  ...html.matchAll(/<link rel="modulepreload"[^>]*\shref="([^"]+)"/g),
].map((match) => fromUrl(match[1] ?? ""));
if (pending.length === 0) throw new Error("No entry script in dist/index.html");

const seen = new Set<string>();
const sizes: [string, number][] = [];
let bytes = 0;
while (pending.length > 0) {
  const file = pending.pop() ?? "";
  if (seen.has(file)) continue;
  seen.add(file);
  const code = readFileSync(join(dist, file));
  const size = gzipSync(code).length;
  sizes.push([file, size]);
  bytes += size;
  // Static imports only: `import "./x.js"` and `from "./x.js"`; `import("./x.js")` is lazy.
  for (const match of code
    .toString("utf8")
    .matchAll(/(?:\bfrom|\bimport)\s*["']\.\/([^"']+\.js)["']/g)) {
    // Chunk names are URL paths: `posix`, so Windows counts each one once.
    pending.push(posix.join(file, "..", match[1] ?? ""));
  }
}

// The admin's own text loads before the first render, one language's catalog
// (src/messages.ts, the redesign's R-0): the largest of them counts as boot.
const catalogs = readdirSync(join(dist, "assets"))
  .filter((name) => name.endsWith(".js") && !seen.has(`assets/${name}`))
  .map((name) => readFileSync(join(dist, "assets", name)))
  .filter((code) => code.toString("utf8").includes('"nav.dashboard":'));
if (catalogs.length !== ADMIN_LOCALES.length) {
  throw new Error(
    `Expected ${ADMIN_LOCALES.length} catalogs of the admin's text in dist/assets, found ${catalogs.length}`,
  );
}
const catalog = Math.max(...catalogs.map((code) => gzipSync(code).length));
sizes.push(["(the largest language catalog)", catalog]);
bytes += catalog;

const kb = (n: number) => `${(n / 1000).toFixed(1)} KB`;
const summary = `Initial chunk: ${kb(bytes)} gzip (${bytes} bytes) in ${seen.size} file(s) and a language catalog of ${catalog} bytes; budget ${kb(BUDGET_BYTES)}.`;
if (bytes > BUDGET_BYTES) {
  const files = sizes
    .sort(([, a], [, b]) => b - a)
    .map(([file, size]) => `  ${file}: ${size} bytes`)
    .join("\n");
  console.error(
    `${summary}\n${files}\nOver the budget. Make the new code lazy, or record a decision to raise the budget in an ADR.`,
  );
  process.exit(1);
}
console.log(summary);
