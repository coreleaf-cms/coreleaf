import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Two copies of `prosemirror-model` would be two incompatible schema classes:
 * the editor's and the server's (ADR 0022).
 */
describe("pnpm-lock.yaml", () => {
  it("has one version of prosemirror-model", () => {
    const lock = readFileSync(new URL("../../../pnpm-lock.yaml", import.meta.url), "utf8");
    const versions = new Set(
      [...lock.matchAll(/prosemirror-model@(\d+\.\d+\.\d+[\w.-]*)/g)].map((match) => match[1]),
    );
    expect([...versions]).toHaveLength(1);
  });
});
