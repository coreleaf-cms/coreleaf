import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { nodeVersionProblem, supportedNodeRange } from "./node-version.ts";

describe("the Node versions the server runs on", () => {
  it("are the repository's, and include the Node running the tests", () => {
    const root = JSON.parse(
      readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
    );
    expect(supportedNodeRange()).toBe(root.engines.node);
    expect(nodeVersionProblem(process.versions.node, supportedNodeRange())).toBeNull();
  });

  it("says which version a server outside the range needs", () => {
    const range = "^24.0.0 || ^26.0.0";
    expect(nodeVersionProblem("22.12.0", range)).toBe(
      "This CMS needs Node ^24.0.0 || ^26.0.0, and this is Node 22.12.0. Install a Node version in that range and start it again.",
    );
    expect(nodeVersionProblem("25.0.0", range)).not.toBeNull();
    expect(nodeVersionProblem("24.0.0", range)).toBeNull();
    expect(nodeVersionProblem("26.15.1", range)).toBeNull();
  });
});
