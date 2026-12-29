import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { siteImportsFolder } from "./shared-imports.ts";

const dir = mkdtempSync(join(tmpdir(), "cms-shared-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("the imports of uploaded packages (ADR 0044)", () => {
  it("load the server's own copies, refuse other names, and leave other modules alone", () => {
    // No node_modules anywhere above: as in a data directory of its own.
    const plugins = join(dir, "data", "plugins");
    const root = join(plugins, "@acme", "counter", "1.0.0");
    mkdirSync(join(root, "dist"), { recursive: true });
    writeFileSync(
      join(root, "dist", "index.js"),
      [
        'import * as preact from "preact";',
        'import * as hooks from "preact/hooks";',
        'import { jsx } from "preact/jsx-runtime";',
        'import * as z from "zod";',
        'import * as kit from "@coreleaf/plugin-kit";',
        "export { preact, hooks, z, kit };",
        "export function Counter() {",
        "  const [count] = hooks.useState(3);",
        '  return jsx("output", { children: "count " + count });',
        "}",
      ].join("\n"),
    );
    writeFileSync(join(root, "bad-leftpad.js"), 'import "left-pad";\n');
    writeFileSync(join(root, "bad-coreleaf.js"), 'import "coreleaf";\n');
    writeFileSync(join(root, "bad-missingjs.js"), 'import "./missing.js";\n');
    const outside = join(dir, "outside.js");
    writeFileSync(outside, "export const value = 42;\n");
    const child = fileURLToPath(new URL("./test-data/shared-imports-child.ts", import.meta.url));
    const output = execFileSync(
      process.execPath,
      [
        "--conditions=development",
        child,
        plugins,
        pathToFileURL(join(root, "dist", "index.js")).href,
        pathToFileURL(outside).href,
      ],
      { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8" },
    );
    const result = JSON.parse(output) as Record<string, unknown>;
    expect(result).toMatchObject({
      samePreact: true,
      sameHooks: true,
      sameZod: true,
      sameKit: true,
      // useState works only with the renderer's own Preact.
      html: "<output>count 3</output>",
      outside: 42,
    });
    expect(result["left-pad"]).toMatch(/"left-pad" is not shared by the server: bundle it/);
    // The server is a site's import, never an uploaded package's.
    expect(result["coreleaf"]).toMatch(/"coreleaf" is not shared by the server/);
    expect(result["./missing.js"]).toMatch(/Cannot find module/);
  });

  it("cover a site's folder: cms.config.ts and its files load without a node_modules of the CMS (ADR 0061)", () => {
    const site = join(dir, "site");
    mkdirSync(join(site, "node_modules", "installed"), { recursive: true });
    mkdirSync(join(site, "node_modules", "its-dependency"), { recursive: true });
    writeFileSync(
      join(site, "cms.config.ts"),
      'import { defineConfig } from "coreleaf";\nexport default defineConfig({ themes: ["./my-theme"] });\n',
    );
    writeFileSync(
      join(site, "helpers.ts"),
      'import * as kit from "@coreleaf/plugin-kit";\nimport { defineConfig } from "coreleaf";\nexport { kit, defineConfig };\n',
    );
    writeFileSync(join(site, "bad.ts"), 'import "left-pad";\n');
    // A package the site installed: its own dependencies resolve as Node does.
    writeFileSync(
      join(site, "node_modules", "installed", "package.json"),
      '{ "name": "installed", "type": "module", "main": "index.js" }',
    );
    writeFileSync(
      join(site, "node_modules", "installed", "index.js"),
      'export { value } from "its-dependency";\n',
    );
    writeFileSync(
      join(site, "node_modules", "its-dependency", "package.json"),
      '{ "name": "its-dependency", "type": "module", "main": "index.js" }',
    );
    writeFileSync(
      join(site, "node_modules", "its-dependency", "index.js"),
      "export const value = 7;\n",
    );
    const child = fileURLToPath(new URL("./test-data/site-imports-child.ts", import.meta.url));
    const output = execFileSync(process.execPath, ["--conditions=development", child, site], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      encoding: "utf8",
    });
    const result = JSON.parse(output) as Record<string, unknown>;
    expect(result).toMatchObject({
      themes: ["./my-theme"],
      sameKit: true,
      sameDefineConfig: true,
      "node_modules/installed/index.js": 7,
    });
    expect(result["bad.ts"]).toMatch(/"left-pad" is not shared by the server: bundle it/);
  });

  it("never cover the CMS's own folder: a server run from it imports as usual", () => {
    const server = fileURLToPath(new URL("..", import.meta.url));
    expect(siteImportsFolder(server)).toBeUndefined();
    expect(siteImportsFolder(join(server, "src"))).toBeUndefined();
    expect(siteImportsFolder(join(server, "..", ".."))).toBeUndefined();
    expect(siteImportsFolder(dir)).toBe(realpathSync(dir));
  });
});
