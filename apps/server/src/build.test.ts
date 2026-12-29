import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

/** The modules of `src` that the build compiles: neither tests nor test helpers. */
function shipped(dir = "src"): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((item) => {
    const path = `${dir}/${item.name}`;
    if (item.isDirectory()) return shipped(path);
    const test = item.name.endsWith(".test.ts") || item.name === "test-helpers.ts";
    return item.name.endsWith(".ts") && !test ? [path] : [];
  });
}

describe("the production build", () => {
  // The end-to-end site registers a hook that fails on purpose (D8 of phase 2 task 10).
  it("leaves out the end-to-end site, and no shipped module imports it", () => {
    const build = JSON.parse(read("tsconfig.build.json")) as { exclude: string[] };
    expect(build.exclude).toContain("src/e2e-site.ts");
    const importers = shipped()
      .filter((path) => path !== "src/e2e-site.ts")
      .filter((path) => /from\s+["'][^"']*e2e-site/.test(read(path)));
    expect(importers).toEqual([]);
  });
});
