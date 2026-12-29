import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { excerpt, jsonKeys, ROOT, region } from "./excerpt.ts";

const SOURCE = [
  "const a = 1;",
  "  // #region outer",
  "  function f() {",
  "    // #region inner",
  "    return a;",
  "    // #endregion inner",
  "  }",
  "  // #endregion outer",
].join("\n");

describe("excerpt", () => {
  it("shows a region dedented, without the markers inside it", () => {
    expect(region(SOURCE, "outer")).toBe("function f() {\n  return a;\n}");
    expect(region(SOURCE, "inner")).toBe("return a;");
  });

  it("reads the markers of shell scripts and YAML", () => {
    const source =
      "f() {\n  # #region install\n  apt-get install -y curl\n  # #region inner\n  curl -V\n  # #endregion inner\n  # #endregion install\n}\n";
    expect(region(source, "install")).toBe("apt-get install -y curl\ncurl -V");
  });

  it("reads the markers of CSS", () => {
    const source =
      "/* #region tokens */\n@theme inline {\n  /* #region inner */\n  --color-x: red;\n  /* #endregion inner */\n}\n/* #endregion tokens */\n";
    expect(region(source, "tokens")).toBe("@theme inline {\n  --color-x: red;\n}");
  });

  it("fails on a region that is not there", () => {
    expect(() => region(SOURCE, "gone")).toThrow('No region "gone"');
  });

  it("shows some keys of a JSON file, in the file's order", () => {
    const json = JSON.stringify({ name: "x", version: "1.0.0", permissions: { tables: true } });
    expect(jsonKeys(json, ["permissions", "name"])).toBe(
      JSON.stringify({ name: "x", permissions: { tables: true } }, null, 2),
    );
    expect(() => jsonKeys(json, ["tables"])).toThrow("No key tables");
  });

  it("reads a file of the repository, and names it when it fails", () => {
    const root = mkdtempSync(join(tmpdir(), "cms-excerpt-"));
    writeFileSync(join(root, "a.ts"), SOURCE);
    expect(excerpt("a.ts", {}, root)).toBe("const a = 1;\n  function f() {\n    return a;\n  }");
    expect(() => excerpt("a.ts", { region: "gone" }, root)).toThrow('a.ts: No region "gone"');
  });

  it("finds every region the guide shows in the fixture", () => {
    for (const name of ["names", "island", "fields", "block", "form", "jobs"]) {
      expect(
        excerpt("fixtures/plugin-guestbook/src/plugin.ts", { region: name }, join(ROOT)),
      ).not.toBe("");
    }
  });
});
