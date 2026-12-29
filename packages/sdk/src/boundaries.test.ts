// @coreleaf/sdk runs in browsers and in any headless client: it depends only on
// zod and @coreleaf/schema, never on the server, its framework or Node (ADR 0021).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const packageDir = join(import.meta.dirname, "..");
const sourceDir = import.meta.dirname;

/** Named so a failure says why; anything outside ALLOWED fails too. */
const FORBIDDEN = [
  /^hono(\/|$)/,
  /^@hono\//,
  /^better-auth(\/|$)/,
  /^@coreleaf\/(db|core|server)(\/|$)/,
  /^node:/,
];

const ALLOWED = new Set(["zod", "@coreleaf/schema"]);
const ALLOWED_DEV = new Set(["@coreleaf/tsconfig"]);

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

function refused(name: string, allowed: ReadonlySet<string>): boolean {
  return FORBIDDEN.some((pattern) => pattern.test(name)) || !allowed.has(name);
}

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

describe("@coreleaf/sdk boundaries", () => {
  it("finds every form of import it checks", () => {
    const source = [
      'import { z } from "zod";',
      'import type { Hono } from "hono";',
      "export * from './route.ts';",
      'import "node:fs";',
      'const core = await import("@coreleaf/core");',
    ].join("\n");
    expect(importsOf(source)).toEqual(["zod", "hono", "./route.ts", "node:fs", "@coreleaf/core"]);
  });

  it("refuses the server, its framework and Node", () => {
    for (const name of ["hono", "hono/factory", "@hono/node-server", "better-auth"]) {
      expect(refused(name, ALLOWED)).toBe(true);
    }
    for (const name of ["@coreleaf/db", "@coreleaf/core", "coreleaf", "node:fs"]) {
      expect(refused(name, ALLOWED)).toBe(true);
    }
    expect(refused("@coreleaf/schema", ALLOWED)).toBe(false);
  });

  it("depends only on zod and @coreleaf/schema in its manifest", () => {
    const manifest: Partial<Record<string, Record<string, string>>> = JSON.parse(
      readFileSync(join(packageDir, "package.json"), "utf8"),
    );
    const found = DEPENDENCY_FIELDS.flatMap((field) => {
      const allowed = field === "devDependencies" ? ALLOWED_DEV : ALLOWED;
      return Object.keys(manifest[field] ?? {})
        .filter((name) => refused(name, allowed))
        .map((name) => `${field}: ${name}`);
    });
    expect(found).toEqual([]);
  });

  it("imports only zod, @coreleaf/schema and its own modules", () => {
    const files = sourceFiles();
    expect(files.length).toBeGreaterThan(0);
    const found = files.flatMap((file) =>
      importsOf(readFileSync(file, "utf8"))
        .filter((specifier) => !specifier.startsWith(".") && refused(specifier, ALLOWED))
        .map((specifier) => `${file}: ${specifier}`),
    );
    expect(found).toEqual([]);
  });
});
