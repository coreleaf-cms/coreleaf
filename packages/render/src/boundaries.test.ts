// @coreleaf/render turns data into HTML and nothing else (phase 3, Q1; ADR
// 0005): it depends on @coreleaf/schema, preact and liquidjs, the theme
// engine (ADR 0058), never on the database, the core or the server, and never
// inserts raw HTML.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const packageDir = join(import.meta.dirname, "..");
const sourceDir = import.meta.dirname;

/** The only packages it may import; `preact/*` subpaths included. */
const ALLOWED = [
  /^@coreleaf\/schema(\/manifests)?$/,
  /^preact(\/|$)/,
  /^preact-render-to-string(\/|$)/,
  /^liquidjs$/,
];

function sourceFiles(): string[] {
  return readdirSync(sourceDir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .map((file) => join(sourceDir, file));
}

function importsOf(source: string): string[] {
  const specifiers = source.matchAll(
    /(?:^|\s)(?:import|export)\s[^;]*?from\s+["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|^\s*import\s+["']([^"']+)["']/gm,
  );
  return [...specifiers].map((match) => match[1] ?? match[2] ?? match[3] ?? "");
}

describe("@coreleaf/render boundaries", () => {
  it("depends only on @coreleaf/schema, preact and liquidjs", () => {
    const manifest: { dependencies?: Record<string, string> } = JSON.parse(
      readFileSync(join(packageDir, "package.json"), "utf8"),
    );
    const names = Object.keys(manifest.dependencies ?? {});
    expect(names.filter((name) => !ALLOWED.some((pattern) => pattern.test(name)))).toEqual([]);
  });

  it("imports only @coreleaf/schema, preact, liquidjs and its own files", () => {
    const found = sourceFiles().flatMap((file) =>
      importsOf(readFileSync(file, "utf8"))
        .filter((name) => !name.startsWith("./") && !name.startsWith("../"))
        .filter((name) => !ALLOWED.some((pattern) => pattern.test(name)))
        .map((name) => `${file}: ${name}`),
    );
    expect(found).toEqual([]);
  });

  it("never uses dangerouslySetInnerHTML, in JSX nor through h()", () => {
    const found = sourceFiles().filter((file) =>
      readFileSync(file, "utf8").includes("dangerouslySetInnerHTML"),
    );
    expect(found).toEqual([]);
  });
});
