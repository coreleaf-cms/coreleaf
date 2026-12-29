import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CHECK_FILE_MAX_BYTES, checkPackage, SERVER_SHARED_IMPORTS } from "./package-check.ts";
import { temporaryFolders, writePlugin } from "./plugin-fixtures.test-data.ts";

const folders = temporaryFolders("cms-check-");
afterEach(() => {
  folders.dispose();
});

const VERSIONS = { coreVersion: "0.3.0", preactVersion: "11.2.0" };

function write(dir: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
}

/**
 * A plugin whose islands are `scripts` (path → source); `others` load with
 * the first one. A plugin's islands hydrate with Preact (ADR 0029).
 */
function islandPlugin(
  scripts: Record<string, string>,
  others: Record<string, string> = {},
): string {
  const dir = writePlugin(join(folders.create(), "islands"), "@acme/islands", {
    manifest: {
      namespace: "acme-islands",
      assets: [
        ...Object.keys(scripts).map((path, i) => ({
          path,
          uses: { islands: [`acme-islands-island-${i}`] },
        })),
        // A plugin says where each file loads: the helpers, with the first island.
        ...Object.keys(others).map((path) => ({
          path,
          uses: { islands: ["acme-islands-island-0"] },
        })),
      ],
    },
  });
  write(
    dir,
    Object.fromEntries(
      Object.entries({ ...scripts, ...others }).map(([path, text]) => [path.slice(2), text]),
    ),
  );
  return dir;
}

const ISLAND = `import { h } from "preact";
import { useState } from "preact/hooks";
import { jsx } from "preact/jsx-runtime";
export default function Toggle() { return h("button", null, "Menu"); }
`;

async function problemsOf(dir: string) {
  const result = await checkPackage(dir, VERSIONS);
  return result.problems.map(({ file, line, message }) => ({ file, line, message }));
}

describe("checkPackage", () => {
  it("lets a Liquid theme's island import only its own listed files: no Preact, no package", async () => {
    const dir = folders.create();
    write(dir, {
      "package.json": JSON.stringify({ name: "theme-dusk", version: "1.0.0" }),
      "theme.json": JSON.stringify({
        engines: { cms: ">=0.1.0" },
        islands: { menu: { script: "./islands/menu.js", props: { label: { type: "string" } } } },
        assets: [{ path: "./islands/menu.js" }, { path: "./islands/shared.js" }],
      }),
      "templates/index.liquid":
        '{% island "menu", label: site.name %}<details></details>{% endisland %}',
      "islands/shared.js": "export const open = (element) => element.setAttribute('open', '');\n",
      "islands/menu.js": [
        'import { open } from "./shared.js";',
        'import { h } from "preact";',
        'import x from "/assets/core/preact.mjs";',
        "export default function menu(element) { open(element); }",
        "",
      ].join("\n"),
    });
    const file = "./islands/menu.js";
    const why = "a theme's island imports only relative files listed in theme.json assets";
    expect(await problemsOf(dir)).toEqual([
      { file, line: 2, message: `"preact" is not loaded: ${why}` },
      { file, line: 3, message: `"/assets/core/preact.mjs" is not loaded: ${why}` },
    ]);
  });

  it("refuses a template's island that theme.json does not declare", async () => {
    const dir = folders.create();
    write(dir, {
      "package.json": JSON.stringify({ name: "theme-dusk", version: "1.0.0" }),
      "theme.json": JSON.stringify({ engines: { cms: ">=0.1.0" } }),
      "templates/index.liquid": '{% island "menu" %}{% endisland %}',
    });
    expect(await problemsOf(dir)).toEqual([
      {
        file: "templates/index.liquid",
        line: 1,
        message: expect.stringContaining('Unknown island "menu": declare it in theme.json islands'),
      },
    ]);
  });

  it("refuses an invalid declaration of settings, on upload or not (ADR 0058)", async () => {
    const dir = folders.create();
    write(dir, {
      "package.json": JSON.stringify({ name: "theme-dusk", version: "1.0.0" }),
      "theme.json": JSON.stringify({
        engines: { cms: ">=0.1.0" },
        settings: [{ name: "footerText", label: "Footer", type: "text" }],
      }),
      "templates/index.liquid": "<main></main>",
    });
    for (const upload of [false, true]) {
      const result = await checkPackage(dir, VERSIONS, { upload });
      expect(result.problems.map(({ field, message }) => ({ field, message }))).toEqual([
        { field: "theme.json settings.0.name", message: "Use snake_case, e.g. footer_text" },
      ]);
    }
  });

  it("passes a plugin whose islands import Preact and listed relative scripts", async () => {
    const dir = islandPlugin(
      {
        "./dist/islands/toggle.js": `${ISLAND}import { label } from "../shared/label.js";\nexport { label } from "./parts/x.mjs";\nconst lazy = () => import("../shared/label.js");\nconsole.log(import.meta.url);\n`,
        "./dist/islands/parts/x.mjs": 'export const label = "x";\n',
      },
      { "./dist/shared/label.js": 'export const label = "Menu";\n', "./dist/style.css": "a{}" },
    );
    const result = await checkPackage(dir, VERSIONS);
    expect(result).toEqual({
      kind: "plugin",
      name: "@acme/islands",
      version: "1.0.0",
      scripts: ["./dist/islands/toggle.js", "./dist/islands/parts/x.mjs", "./dist/shared/label.js"],
      problems: [],
      warnings: [],
    });
  });

  it("refuses every import the browser would not load, with its file and line", async () => {
    const dir = islandPlugin(
      {
        "./dist/islands/toggle.js": [
          'import { h } from "preact";',
          'import { signal } from "@preact/signals";',
          'import compat from "preact/compat";',
          'import "./missing.js";',
          'import style from "../style.css";',
          'import x from "../../../outside.js";',
          'import cdn from "https://cdn.example.com/x.js";',
          'import abs from "/assets/core/preact.mjs";',
          "const name = 'x'; import('./' + name + '.js');",
          "",
        ].join("\n"),
      },
      { "./dist/style.css": "a{}" },
    );
    const file = "./dist/islands/toggle.js";
    expect(await problemsOf(dir)).toEqual([
      {
        file,
        line: 2,
        message: expect.stringMatching(/^"@preact\/signals" is not in the import map/),
      },
      {
        file,
        line: 3,
        message: expect.stringMatching(/^"preact\/compat" is not in the import map/),
      },
      { file, line: 4, message: expect.stringMatching(/not listed in plugin\.json assets/) },
      { file, line: 5, message: '"../style.css" is listed in plugin.json, but not as a script' },
      { file, line: 6, message: '"../../../outside.js" leads outside the package' },
      {
        file,
        line: 7,
        message: expect.stringMatching(/^"https:\/\/cdn\.example\.com\/x\.js" is not loaded/),
      },
      {
        file,
        line: 8,
        message: expect.stringMatching(/^"\/assets\/core\/preact\.mjs" is not loaded/),
      },
      {
        file,
        line: 9,
        message: expect.stringMatching(/^import\(\) of an expression cannot be checked/),
      },
    ]);
  });

  it("does not count imports written in comments, strings or templates", async () => {
    const dir = islandPlugin({
      "./dist/islands/toggle.js": `${ISLAND}// import x from "lodash";
/* import y from "react"; */
const text = 'import z from "vue"';
const html = \`import w from "svelte"\`;
`,
    });
    expect(await problemsOf(dir)).toEqual([]);
  });

  it("checks scripts that import each other in a cycle once each", async () => {
    const dir = islandPlugin(
      { "./dist/islands/a.js": 'import "./b.js";\nimport "lodash";\n' },
      { "./dist/islands/b.js": 'import "./a.js";\n' },
    );
    expect(await problemsOf(dir)).toEqual([
      {
        file: "./dist/islands/a.js",
        line: 2,
        message: expect.stringMatching(/^"lodash" is not in the import map/),
      },
    ]);
  });

  it("reports a script that is not a module or not UTF-8, and one too large to read", async () => {
    const dir = islandPlugin({
      "./dist/islands/broken.js": 'import { h } from "preact";\nexport default (\n',
      "./dist/islands/latin1.js": "",
      "./dist/islands/big.js": "",
    });
    writeFileSync(join(dir, "dist/islands/latin1.js"), Buffer.from([0x2f, 0x2f, 0xe9, 0x0a]));
    writeFileSync(join(dir, "dist/islands/big.js"), " ".repeat(CHECK_FILE_MAX_BYTES + 1));
    expect(await problemsOf(dir)).toEqual([
      {
        file: "./dist/islands/broken.js",
        line: expect.any(Number),
        message: "The script is not a valid ES module",
      },
      { file: "./dist/islands/latin1.js", line: null, message: "The script is not UTF-8 text" },
      {
        file: "./dist/islands/big.js",
        line: null,
        message: "The script weighs more than 5 MB, the most the check reads",
      },
    ]);
  });

  it("checks a plugin's islands the same way, against plugin.json", async () => {
    const dir = writePlugin(join(folders.create(), "forms"), "@acme/forms", {
      manifest: {
        namespace: "acme-forms",
        assets: [{ path: "./dist/map.js", uses: { islands: ["acme-forms-map"] } }],
      },
      extra: { "dist/map.js": 'import { h } from "preact";\nimport L from "leaflet";\n' },
    });
    const result = await checkPackage(dir, VERSIONS);
    expect(result).toMatchObject({ kind: "plugin", name: "@acme/forms", version: "1.0.0" });
    expect(result.problems).toEqual([
      {
        field: "plugin.json assets.0",
        file: "./dist/map.js",
        line: 2,
        column: 1,
        message: expect.stringMatching(
          /^"leaflet" is not in the import map: .* relative files listed in plugin\.json assets$/,
        ),
      },
    ]);
  });

  it("checks a plugin's admin modules (ADR 0037): only the shared names and its own listed modules", async () => {
    const dir = writePlugin(join(folders.create(), "seo"), "@acme/seo", {
      manifest: {
        permissions: { "admin:ui": true },
        admin: {
          pages: [
            {
              name: "reports",
              label: { label: "Reports" },
              capability: "settings:manage",
              module: "./admin/reports.js",
            },
          ],
          files: ["./admin/chunk.js"],
        },
      },
      extra: {
        "admin/reports.js": [
          'import { useState } from "react";',
          'import { jsx } from "react/jsx-runtime";',
          'import { Button } from "@coreleaf/admin-ui";',
          'import { chart } from "./chunk.js";',
          'import dayjs from "dayjs";',
          'import { createRoot } from "react-dom/client";',
          'import "./missing.js";',
          "",
        ].join("\n"),
        "admin/chunk.js": "export const chart = 1;\n",
      },
    });
    const result = await checkPackage(dir, VERSIONS);
    expect(result.scripts).toEqual(["./admin/reports.js", "./admin/chunk.js"]);
    expect(result.problems.map(({ line, message }) => `${line}: ${message}`)).toEqual([
      '5: "dayjs" is not in the import map: an admin module imports only react, react/jsx-runtime, react-dom, @coreleaf/admin-ui and relative files listed in plugin.json admin; bundle it, and mark only react, react/jsx-runtime, react-dom, @coreleaf/admin-ui as external',
      expect.stringMatching(/^6: "react-dom\/client" is not in the import map/),
      '7: "./missing.js" is not listed in plugin.json admin, so it is not served',
    ]);
    expect(result.problems[0]).toMatchObject({
      field: "plugin.json admin",
      file: "./admin/reports.js",
      column: 1,
    });
  });

  it("refuses an admin module that bundles its own React or ReactDOM, with where and what to do", async () => {
    const react = [
      "var a = 1;",
      'var lazy = Symbol.for("react.lazy");',
      "exports.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = {};",
      "",
    ].join("\n");
    const dom =
      "var x = 1;\nvar i = r.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;\n";
    // Bundled JSX and compiler runtimes carry one of React's marks, never both: not a copy.
    const runtimes =
      'var e = Symbol.for("react.transitional.element");\nvar s = R.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;\n';
    const dir = writePlugin(join(folders.create(), "seo"), "@acme/seo", {
      manifest: {
        permissions: { "admin:ui": true },
        admin: {
          pages: [
            {
              name: "a",
              label: { label: "A" },
              capability: "settings:manage",
              module: "./admin/react.js",
            },
            {
              name: "b",
              label: { label: "B" },
              capability: "settings:manage",
              module: "./admin/dom.js",
            },
            {
              name: "c",
              label: { label: "C" },
              capability: "settings:manage",
              module: "./admin/runtimes.js",
            },
          ],
        },
      },
      extra: { "admin/react.js": react, "admin/dom.js": dom, "admin/runtimes.js": runtimes },
    });
    const { problems } = await checkPackage(dir, VERSIONS);
    expect(
      problems.map(({ file, line, column, message }) => `${file}:${line}:${column} ${message}`),
    ).toEqual([
      "./admin/react.js:2:24 The module bundles its own copy of React: the admin shares one. Mark react as external in your build, so the import map gives it",
      "./admin/dom.js:2:11 The module bundles its own copy of ReactDOM: the admin shares one. Mark react-dom as external in your build, so the import map gives it",
    ]);
  });

  it("warns of an icon this CMS does not have, which the admin shows as plug", async () => {
    const known = writePlugin(join(folders.create(), "known"), "@acme/known", {
      manifest: { icon: "map-pin" },
    });
    expect((await checkPackage(known, VERSIONS)).warnings).toEqual([]);
    const unknown = writePlugin(join(folders.create(), "unknown"), "@acme/unknown", {
      manifest: { icon: "rocket" },
    });
    const result = await checkPackage(unknown, VERSIONS);
    expect(result.problems).toEqual([]);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        field: "plugin.json icon",
        message: expect.stringMatching(
          /^"rocket" is not an icon of this CMS, so the admin shows "plug"/,
        ),
      }),
    ]);
  });

  it("refuses a folder with both manifests, with neither, or that is not a folder", async () => {
    const both = writePlugin(join(folders.create(), "x"), "x");
    writeFileSync(join(both, "theme.json"), "{}");
    const neither = folders.create();
    expect((await checkPackage(both, VERSIONS)).problems[0]?.message).toMatch(
      /both theme\.json and plugin\.json/,
    );
    expect((await checkPackage(both, VERSIONS)).kind).toBeNull();
    expect((await checkPackage(neither, VERSIONS)).problems[0]?.message).toMatch(
      /neither theme\.json nor plugin\.json/,
    );
    expect((await checkPackage(join(neither, "nope"), VERSIONS)).problems[0]?.field).toBe("folder");
  });

  it("gives the manifest's problem and a listed file that is missing, as the site would", async () => {
    const invalid = writePlugin(join(folders.create(), "x"), "x", { pkg: { type: "commonjs" } });
    expect((await checkPackage(invalid, VERSIONS)).problems).toEqual([
      expect.objectContaining({ field: "package.json type", file: null }),
    ]);
    const dir = islandPlugin({ "./dist/islands/toggle.js": ISLAND });
    const missing = join(dir, "dist/islands/toggle.js");
    rmSync(missing);
    expect((await checkPackage(dir, VERSIONS)).problems).toEqual([
      expect.objectContaining({
        field: "plugin.json assets.0.path",
        message: expect.stringMatching(/does not exist/),
      }),
    ]);
  });

  it("refuses a theme with code for the server, on upload or not: a script that is not an island's asset (ADR 0058)", async () => {
    const dir = folders.create();
    write(dir, {
      "package.json": JSON.stringify({ name: "theme-dusk", version: "1.0.0" }),
      "theme.json": JSON.stringify({ engines: { cms: ">=0.1.0" } }),
      "templates/index.liquid": "<main></main>",
      "dist/theme.js": 'import { defineTheme } from "@coreleaf/plugin-kit";\nexport default {};\n',
    });
    const refused = {
      field: "./dist/theme.js",
      file: null,
      line: null,
      message: expect.stringMatching(/^A theme runs no code on the server/),
    };
    for (const upload of [false, true]) {
      const result = await checkPackage(dir, VERSIONS, { upload });
      expect(
        result.problems.map(({ field, file, line, message }) => ({ field, file, line, message })),
      ).toEqual([refused]);
    }
    // With a `files` list, only what the package ships: its own tests stay out.
    write(dir, {
      "package.json": JSON.stringify({
        name: "theme-dusk",
        version: "1.0.0",
        files: ["theme.json", "templates"],
      }),
    });
    expect(await problemsOf(dir)).toEqual([]);
  });

  it("checks an uploaded package's server code (ADR 0044): only the shared names, Node's modules and its own files", async () => {
    const dir = islandPlugin({});
    write(dir, {
      "dist/index.js": `import { definePlugin } from "@coreleaf/plugin-kit";
import { h } from "preact";
import { useState } from "preact/hooks";
import { jsx } from "preact/jsx-runtime";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import path from "path";
import { parts } from "./parts/index.js";
import data from "./data.json" with { type: "json" };
export default definePlugin({});
`,
      "dist/parts/index.js": `import { slugify } from "slugify";
import { helper } from "../helper.js";
import { gone } from "./missing.js";
import outside from "../../../outside.js";
const load = (name) => import(name);
export const parts = [];
`,
      "dist/helper.js": `import { parts } from "./parts/index.js";\nexport const helper = 1;\n`,
      "dist/data.json": "{}",
    });
    // Without the option, the server code is the site's business: its node_modules resolve it.
    expect((await checkPackage(dir, VERSIONS)).problems).toEqual([]);

    const result = await checkPackage(dir, VERSIONS, { upload: true });
    expect(result.scripts).toEqual(
      expect.arrayContaining(["./dist/index.js", "./dist/parts/index.js", "./dist/helper.js"]),
    );
    expect(
      result.problems.map(({ field, file, line, message }) => ({ field, file, line, message })),
    ).toEqual([
      {
        field: "plugin.json entry",
        file: "./dist/parts/index.js",
        line: 1,
        message: expect.stringMatching(
          /^"slugify" is not shared by the server: bundle slugify in your build/,
        ),
      },
      {
        field: "plugin.json entry",
        file: "./dist/parts/index.js",
        line: 3,
        message: '"./missing.js" is not a file of the package: name the file, with its extension',
      },
      {
        field: "plugin.json entry",
        file: "./dist/parts/index.js",
        line: 4,
        message: '"../../../outside.js" leads outside the package',
      },
      {
        field: "plugin.json entry",
        file: "./dist/parts/index.js",
        line: 5,
        message:
          "import() of an expression cannot be checked: import a fixed path, a string literal",
      },
    ]);
    expect(result.problems[0]?.message).toContain(SERVER_SHARED_IMPORTS.join(", "));
  });

  it("refuses an uploaded plugin's scoped package and subpaths outside the shared names", async () => {
    const dir = folders.create();
    writePlugin(dir, "@acme/forms");
    write(dir, {
      "dist/index.js": `import { z } from "zod/v4";\nimport { Client } from "@acme/sdk/client";\nexport default {};\n`,
    });
    const messages = (await checkPackage(dir, VERSIONS, { upload: true })).problems.map(
      (p) => p.message,
    );
    expect(messages).toEqual([
      expect.stringMatching(/^"zod\/v4" is not shared by the server: bundle zod in your build/),
      expect.stringMatching(
        /^"@acme\/sdk\/client" is not shared by the server: bundle @acme\/sdk in your build/,
      ),
    ]);
  });

  // Their dist is built after the tests in CI, where a step after the build runs `cms check --upload` on them.
  const root = join(import.meta.dirname, "..", "..", "..");
  const built = ["themes/base/dist", "plugins/sections/dist"].every((path) =>
    existsSync(join(root, path)),
  );
  it.skipIf(!built)(
    "passes the base theme and the sections plugin as uploads: they import only shared names",
    async () => {
      for (const folder of ["themes/base", "plugins/sections"]) {
        const result = await checkPackage(join(root, folder), VERSIONS, { upload: true });
        expect(result.problems, folder).toEqual([]);
      }
    },
  );
});
