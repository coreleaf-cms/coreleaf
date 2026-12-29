// @coreleaf/schema holds domain contracts and knows nothing about HTTP: no
// methods, status codes or paths (ADR 0021). The core and the SDK depend on
// it, never the other way round.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const packageDir = join(import.meta.dirname, "..");
const sourceDir = import.meta.dirname;

const FORBIDDEN = [
  /^hono(\/|$)/,
  /^@hono\//,
  /^better-auth(\/|$)/,
  /^node:/,
  // Every other workspace package depends on this one, not the other way round.
  /^@coreleaf\/(?!tsconfig$)/,
];

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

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

describe("@coreleaf/schema boundaries", () => {
  it("finds every form of import it checks", () => {
    const source = [
      'import { z } from "zod";',
      'import type { Hono } from "hono";',
      "export * from './entry.ts';",
      'import "node:fs";',
      'const db = await import("@coreleaf/db");',
    ].join("\n");
    expect(importsOf(source)).toEqual(["zod", "hono", "./entry.ts", "node:fs", "@coreleaf/db"]);
  });

  it("has no HTTP or other workspace package in its manifest", () => {
    const manifest: Partial<Record<string, Record<string, string>>> = JSON.parse(
      readFileSync(join(packageDir, "package.json"), "utf8"),
    );
    const found = DEPENDENCY_FIELDS.flatMap((field) =>
      Object.keys(manifest[field] ?? {})
        .filter((name) => FORBIDDEN.some((pattern) => pattern.test(name)))
        .map((name) => `${field}: ${name}`),
    );
    expect(found).toEqual([]);
  });

  it("imports no HTTP, Node or other workspace module", () => {
    const found = sourceFiles().flatMap((file) =>
      importsOf(readFileSync(file, "utf8"))
        .filter((specifier) => FORBIDDEN.some((pattern) => pattern.test(specifier)))
        .map((specifier) => `${file}: ${specifier}`),
    );
    expect(found).toEqual([]);
  });

  it("declares no HTTP methods or API paths", () => {
    const found = sourceFiles().flatMap((file) =>
      [
        ...readFileSync(file, "utf8").matchAll(
          /["'`](GET|POST|PUT|PATCH|DELETE|\/api\/[^"'`]*)["'`]/g,
        ),
      ].map((match) => `${file}: ${match[1]}`),
    );
    expect(found).toEqual([]);
  });
});
