import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { brokenLinks, built } from "./links.ts";

let dist: string;

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), "docs-dist-"));
  mkdirSync(join(dist, "sites", "start-here"), { recursive: true });
  writeFileSync(join(dist, "index.html"), "");
  writeFileSync(join(dist, "sites", "start-here", "index.html"), "");
  writeFileSync(join(dist, "favicon.svg"), "");
});

afterEach(() => rmSync(dist, { recursive: true, force: true }));

describe("the docs' internal links", () => {
  it("find a built page or file under the base", () => {
    expect(built("/coreleaf/", dist, "/coreleaf")).toBe(true);
    expect(built("/coreleaf", dist, "/coreleaf")).toBe(true);
    expect(built("/coreleaf/sites/start-here/", dist, "/coreleaf")).toBe(true);
    expect(built("/coreleaf/sites/start-here/#next", dist, "/coreleaf")).toBe(true);
    expect(built("/coreleaf/favicon.svg", dist, "/coreleaf")).toBe(true);
  });

  it("are broken without the base, or when nothing was built there", () => {
    expect(built("/sites/start-here/", dist, "/coreleaf")).toBe(false);
    expect(built("/coreleafx/", dist, "/coreleaf")).toBe(false);
    expect(built("/coreleaf/sites/missing/", dist, "/coreleaf")).toBe(false);
  });

  it("are listed per page when broken", () => {
    writeFileSync(
      join(dist, "index.html"),
      '<a href="/coreleaf/sites/start-here/">ok</a> <a href="/sites/start-here/">no base</a> <img src="/coreleaf/gone.png"> <a href="https://example.com/">out</a>',
    );
    expect(brokenLinks(dist, "/coreleaf")).toEqual([
      "index.html: /sites/start-here/",
      "index.html: /coreleaf/gone.png",
    ]);
  });
});
