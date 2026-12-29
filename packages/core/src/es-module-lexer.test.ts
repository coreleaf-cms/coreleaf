import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * `cms check` reads third parties' files with es-module-lexer (phase 4 step
 * 2e): the copy the core loads is the audited one, whatever else the
 * lockfile holds (the docs' Astro needs another, ADR 0050).
 */
const AUDITED = "2.3.2";
const CORE = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The package folder a resolved file of es-module-lexer belongs to. */
function packageOf(file: string): { dir: string; name: string; version: string } {
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const manifest = join(dir, "package.json");
    if (!existsSync(manifest)) continue;
    const { name, version } = JSON.parse(readFileSync(manifest, "utf8")) as {
      name?: string;
      version?: string;
    };
    if (name === "es-module-lexer") return { dir, name, version: version ?? "" };
  }
  throw new Error(`No es-module-lexer package above ${file}`);
}

describe("es-module-lexer", () => {
  it("is the audited version, as the core resolves it", () => {
    const required = packageOf(
      createRequire(join(CORE, "package.json")).resolve("es-module-lexer"),
    );
    expect(required.version).toBe(AUDITED);
    // The import `package-check.ts` runs resolves to the same copy.
    const imported = packageOf(
      fileURLToPath(
        import.meta.resolve("es-module-lexer", new URL("./package-check.ts", import.meta.url).href),
      ),
    );
    expect(imported.dir).toBe(required.dir);
  });

  it("is pinned to that exact version in the core's manifest", () => {
    const manifest = JSON.parse(readFileSync(join(CORE, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(manifest.dependencies["es-module-lexer"]).toBe(AUDITED);
  });
});
