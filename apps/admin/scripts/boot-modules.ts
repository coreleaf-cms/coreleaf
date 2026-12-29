// What the admin's initial chunk is made of (the redesign's R-0 and R-7): builds
// the admin with source maps into a temporary folder, follows the same files as
// bundle-budget.ts, and shares each file's gzip size among its sources by the
// characters each one emitted. An estimate per package, to measure before and
// after a change; bundle-budget.ts stays the gate.
//
//   node scripts/boot-modules.ts [--json]
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const ADMIN = join(import.meta.dirname, "..");
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** The source of each generated character of a file, from its source map's mappings. */
export function charactersBySource(code: string, map: { sources: string[]; mappings: string }) {
  const lines = code.split("\n");
  const counts = new Map<string, number>();
  let source = 0;
  map.mappings.split(";").forEach((line, row) => {
    const text = lines[row] ?? "";
    let column = 0;
    const segments: [number, number][] = [];
    for (const segment of line.split(",")) {
      if (segment === "") continue;
      const values: number[] = [];
      let value = 0;
      let shift = 0;
      for (const char of segment) {
        const digit = B64.indexOf(char);
        value += (digit & 31) << shift;
        if (digit & 32) shift += 5;
        else {
          values.push(value & 1 ? -(value >> 1) : value >> 1);
          value = 0;
          shift = 0;
        }
      }
      column += values[0] ?? 0;
      if (values.length >= 4) source += values[1] ?? 0;
      segments.push([column, values.length >= 4 ? source : -1]);
    }
    segments.forEach(([start, from], at) => {
      if (from < 0) return;
      const end = segments[at + 1]?.[0] ?? text.length;
      const name = map.sources[from] ?? "?";
      counts.set(name, (counts.get(name) ?? 0) + Math.max(0, end - start));
    });
  });
  return counts;
}

/** A source's owner: a package from node_modules, or a workspace folder. */
export function ownerOf(source: string): string {
  const modules = source.lastIndexOf("node_modules/");
  if (modules !== -1) {
    const rest = source.slice(modules + "node_modules/".length).split("/");
    return rest[0]?.startsWith("@") ? `${rest[0]}/${rest[1]}` : (rest[0] ?? source);
  }
  const workspace = /(?:^|\/)(apps|packages|plugins|themes)\/([^/]+)\/(?:src\/)?([^/]+)?/.exec(
    source,
  );
  if (workspace === null) return source;
  return workspace[1] === "apps" && workspace[2] === "admin"
    ? `apps/admin/src/${workspace[3] ?? ""}`
    : `${workspace[1]}/${workspace[2]}`;
}

if (import.meta.main) {
  const out = mkdtempSync(join(tmpdir(), "cms-admin-boot-"));
  try {
    const vite = spawnSync(
      "pnpm",
      [
        "exec",
        "vite",
        "build",
        "--sourcemap",
        "--outDir",
        out,
        "--emptyOutDir",
        "--logLevel",
        "error",
      ],
      { cwd: ADMIN, encoding: "utf8" },
    );
    if (vite.status !== 0) throw new Error(`vite build failed:\n${vite.stdout}${vite.stderr}`);
    const html = readFileSync(join(out, "index.html"), "utf8");
    const pending = [
      ...html.matchAll(/<script type="module"[^>]*\ssrc="([^"]+)"/g),
      ...html.matchAll(/<link rel="modulepreload"[^>]*\shref="([^"]+)"/g),
    ].map((match) => (match[1] ?? "").replace(/^\/admin\//, ""));
    const seen = new Set<string>();
    const owners = new Map<string, number>();
    let total = 0;
    while (pending.length > 0) {
      const file = pending.pop() ?? "";
      if (seen.has(file)) continue;
      seen.add(file);
      const code = readFileSync(join(out, file), "utf8");
      const gzip = gzipSync(code).length;
      total += gzip;
      const mapFile = join(out, `${file}.map`);
      const chars = existsSync(mapFile)
        ? charactersBySource(code, JSON.parse(readFileSync(mapFile, "utf8")))
        : new Map([[`(no map) ${file}`, code.length]]);
      const mapped = [...chars.values()].reduce((a, b) => a + b, 0) || 1;
      for (const [source, count] of chars) {
        const owner = ownerOf(source);
        owners.set(owner, (owners.get(owner) ?? 0) + (gzip * count) / mapped);
      }
      for (const match of code.matchAll(/(?:\bfrom|\bimport)\s*["']\.\/([^"']+\.js)["']/g)) {
        pending.push(join(file, "..", match[1] ?? ""));
      }
    }
    const rows = [...owners]
      .sort(([, a], [, b]) => b - a)
      .map(([owner, bytes]) => [owner, Math.round(bytes)] as const);
    if (process.argv.includes("--json")) {
      console.log(
        JSON.stringify({ total, files: seen.size, owners: Object.fromEntries(rows) }, null, 2),
      );
    } else {
      console.log(
        `Initial chunk: ${total} bytes gzip in ${seen.size} file(s); by owner (estimated):`,
      );
      for (const [owner, bytes] of rows) console.log(`  ${String(bytes).padStart(7)}  ${owner}`);
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
