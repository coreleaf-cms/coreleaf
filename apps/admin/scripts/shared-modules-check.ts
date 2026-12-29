// Checks the shared modules of the build (ADR 0037), after `vite build`:
// - each facade exports exactly the names of its library as Node loads it,
//   so a new React export fails the build, not a plugin;
// - index.html maps every shared name and preloads none of them.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { commonJsExports, SHARED_MANIFEST, SHARED_MODULES } from "../shared-modules.ts";

// The build's facades list the production exports (Vite builds with NODE_ENV=production).
process.env["NODE_ENV"] = "production";
const dist = join(import.meta.dirname, "..", "dist");
const manifest = JSON.parse(readFileSync(join(dist, SHARED_MANIFEST), "utf8")) as Record<
  string,
  { file: string; exports: string[] }
>;
const html = readFileSync(join(dist, "index.html"), "utf8");
const problems: string[] = [];

for (const name of SHARED_MODULES) {
  const built = manifest[name];
  if (built === undefined) {
    problems.push(`${name}: not built`);
    continue;
  }
  const expected =
    name === "@coreleaf/admin-ui"
      ? Object.keys((await import(name)) as object).sort()
      : [...commonJsExports(name), "default"].sort();
  const missing = expected.filter((key) => !built.exports.includes(key));
  const extra = built.exports.filter((key) => !expected.includes(key));
  if (missing.length > 0)
    problems.push(`${name}: the facade does not export ${missing.join(", ")}`);
  if (extra.length > 0)
    problems.push(`${name}: the facade exports ${extra.join(", ")}, which the library does not`);
  if (html.includes(`href="/admin/${built.file}"`) || html.includes(`src="/admin/${built.file}"`)) {
    problems.push(
      `${name}: index.html loads ${built.file} at boot; shared modules load only when imported`,
    );
  }
}

const map = html.match(/<script type="importmap">([^<]*)<\/script>/)?.[1];
const imports = map === undefined ? {} : ((JSON.parse(map) as { imports?: object }).imports ?? {});
const mapped = Object.keys(imports).sort();
if (mapped.join() !== [...SHARED_MODULES].sort().join()) {
  problems.push(
    `The import map names ${mapped.join(", ") || "nothing"}, not ${SHARED_MODULES.join(", ")}`,
  );
}

if (problems.length > 0) {
  console.error(`Shared modules:\n${problems.map((p) => `  ${p}`).join("\n")}`);
  process.exit(1);
}
console.log(`Shared modules: ${SHARED_MODULES.length} facades, one copy each.`);
