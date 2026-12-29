import { describe, expect, it } from "vitest";
import { type Npm, publishAll, publishOrder, type Tarball } from "./publish.ts";

const tarball = (name: string): Tarball => ({ name, version: "0.6.0", file: `${name}.tgz` });
const ALL = ["create-coreleaf", "coreleaf", "@coreleaf/schema", "@coreleaf/core"].map(tarball);

/** A registry in memory, which fails to publish the names given. */
function registry(failing: readonly string[] = []): Npm & { held: Set<string> } {
  const held = new Set<string>();
  return {
    held,
    has: (name) => held.has(name),
    publish(file) {
      const name = file.replace(/\.tgz$/, "");
      if (failing.includes(name)) return false;
      held.add(name);
      return true;
    },
  };
}

describe("publish", () => {
  it("publishes the internal packages first, then coreleaf, then create-coreleaf", () => {
    expect(publishOrder(ALL).map((t) => t.name)).toEqual([
      "@coreleaf/core",
      "@coreleaf/schema",
      "coreleaf",
      "create-coreleaf",
    ]);
  });

  it("stops at a failure halfway, and a second run publishes only what is missing", () => {
    const npm = registry(["coreleaf"]);
    const first = publishAll(ALL, npm, () => {});
    expect(first).toEqual({
      published: ["@coreleaf/core@0.6.0", "@coreleaf/schema@0.6.0"],
      skipped: [],
      failed: "coreleaf@0.6.0",
    });
    expect(npm.held.has("create-coreleaf")).toBe(false);

    const fixed = Object.assign(registry(), { held: npm.held });
    fixed.has = (name) => npm.held.has(name);
    fixed.publish = (file) => (npm.held.add(file.replace(/\.tgz$/, "")), true);
    const second = publishAll(ALL, fixed, () => {});
    expect(second).toEqual({
      published: ["coreleaf@0.6.0", "create-coreleaf@0.6.0"],
      skipped: ["@coreleaf/core@0.6.0", "@coreleaf/schema@0.6.0"],
    });
  });
});
