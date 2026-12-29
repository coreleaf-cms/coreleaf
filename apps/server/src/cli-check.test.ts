import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "./cli.ts";
import { zipOf } from "./test-data/zip.ts";

const folderOf = (name: string) =>
  dirname(fileURLToPath(import.meta.resolve(`${name}/package.json`)));

const folders: string[] = [];
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A plugin whose island imports leaflet, which the browser cannot load. */
function brokenPlugin(): string {
  const dir = mkdtempSync(join(tmpdir(), "cms-cli-check-"));
  folders.push(dir);
  mkdirSync(join(dir, "dist"));
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "@acme/maps", version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name: "@acme/maps",
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Maps" },
      namespace: "acme-maps",
      assets: [{ path: "./dist/map.js", uses: { islands: ["acme-maps-map"] } }],
    }),
  );
  writeFileSync(join(dir, "dist", "index.js"), "export default {};\n");
  writeFileSync(
    join(dir, "dist", "map.js"),
    'import { h } from "preact";\nimport L from "leaflet";\n',
  );
  return dir;
}

/** A Liquid theme (ADR 0058): its files, with `changes` over them. */
function liquidTheme(changes: Readonly<Record<string, string>> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "cms-cli-check-"));
  folders.push(dir);
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "@acme/theme-dusk", version: "1.0.0", type: "module" }),
    "theme.json": JSON.stringify({ engines: { cms: ">=0.1.0" } }),
    "layout.liquid": "<main>{{ content }}</main>",
    "templates/index.liquid": "<h1>{{ page.title }}</h1>{{ page.body }}",
    ...changes,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

// No database, no config: the command never boots a site.
const env = { INIT_CWD: tmpdir() };
const check = (...args: string[]) => run(args, env, new PassThrough());

describe("cms check", () => {
  it("passes the base theme, whose island imports nothing", async () => {
    const result = await check("check", folderOf("@coreleaf/theme-base"));
    expect(result.exitCode).toBe(0);
    expect(result.output).toMatch(/^Checked theme @coreleaf\/theme-base@\S+\n/);
    expect(result.output).toContain("Read the imports of 1 script.");
    expect(result.output).toMatch(/No problems\.$/);
  });

  it("passes a Liquid theme, and shows its warnings without failing (ADR 0058)", async () => {
    const result = await check(
      "check",
      liquidTheme({ "templates/home.liquid": "{% if page.titel %}{{ page.titel }}{% endif %}" }),
    );
    expect(result.exitCode).toBe(0);
    expect(result.output.split("\n").slice(-3)).toEqual([
      "WARNING templates/home.liquid: page.titel is not in the theme data (see the reference)",
      "No problems.",
      "1 warning.",
    ]);
  });

  it("refuses a Liquid theme's errors, with the file and line", async () => {
    const result = await check(
      "check",
      liquidTheme({
        "templates/index.liquid": "<h1>\n{% if page %}",
        "templates/home.liquid":
          '<p>x</p>{% data %}{ "posts": { "entries": "posts" } }{% enddata %}',
      }),
    );
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain(
      "ERROR templates/home.liquid:1:1: The data block goes first in the template: only whitespace and comments before it",
    );
    expect(result.output).toContain(
      "ERROR templates/index.liquid:2:1: tag {% if page %} not closed",
    );
    expect(result.output).toMatch(/2 problems\.$/);
  });

  it("passes the bundled sections plugin, which has no scripts", async () => {
    const result = await check("plugin", "check", folderOf("@coreleaf/plugin-sections"));
    expect(result).toEqual({
      exitCode: 0,
      output: expect.stringMatching(
        /^Checked plugin @coreleaf\/plugin-sections@\S+\nNo problems\.$/,
      ),
    });
  });

  it("names each problem with its file, line and column, and exits with 1", async () => {
    const result = await check("theme", "check", brokenPlugin());
    expect(result.exitCode).toBe(1);
    expect(result.output.split("\n")).toEqual([
      "Checked plugin @acme/maps@1.0.0",
      // No node_modules: checked as a zip uploaded from the admin would be (ADR 0044).
      expect.stringMatching(
        /^As an upload: its server code imports by name only @coreleaf\/plugin-kit, /,
      ),
      "Read the imports of 2 scripts.",
      expect.stringMatching(
        /^ERROR \.\/dist\/map\.js:2:1 \(plugin\.json assets\.0\): "leaflet" is not in the import map/,
      ),
      "1 problem.",
    ]);
  });

  it("gives the result as JSON with --json, for agents and CI", async () => {
    const dir = brokenPlugin();
    const result = await check("check", "--json", dir);
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.output)).toEqual({
      folder: dir,
      upload: true,
      kind: "plugin",
      name: "@acme/maps",
      version: "1.0.0",
      scripts: ["./dist/map.js", "./dist/index.js"],
      problems: [
        {
          field: "plugin.json assets.0",
          file: "./dist/map.js",
          line: 2,
          column: 1,
          message: expect.stringMatching(/^"leaflet" is not in the import map/),
        },
      ],
      warnings: [],
    });
  });

  it("checks the server code as an upload with --upload or without node_modules (ADR 0044)", async () => {
    const dir = brokenPlugin();
    writeFileSync(join(dir, "dist", "map.js"), 'import { h } from "preact";\n');
    writeFileSync(
      join(dir, "dist", "index.js"),
      'import slugify from "slugify";\nexport default {};\n',
    );
    const upload = await check("check", dir);
    expect(upload.exitCode).toBe(1);
    expect(upload.output).toMatch(
      /ERROR \.\/dist\/index\.js:1:1 \(plugin\.json entry\): "slugify" is not shared by the server: bundle slugify in your build/,
    );
    // Installed with its dependencies, the site's node_modules resolve them.
    mkdirSync(join(dir, "node_modules"));
    const installed = await check("check", dir);
    expect(installed).toEqual({ exitCode: 0, output: expect.stringMatching(/No problems\.$/) });
    expect(installed.output).not.toMatch(/As an upload/);
    expect((await check("check", "--upload", dir)).exitCode).toBe(1);
  });

  it("reads a zip as the admin reads an upload, and checks it as one, with its files' hash", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cms-cli-zip-"));
    folders.push(dir);
    const files = {
      "package.json": JSON.stringify({ name: "@acme/notes", version: "1.0.0", type: "module" }),
      "plugin.json": JSON.stringify({
        name: "@acme/notes",
        version: "1.0.0",
        engines: { cms: ">=0.1.0" },
        entry: "./dist/index.js",
        label: { label: "Notes" },
      }),
      "dist/index.js": 'import { z } from "zod";\nexport default {};\n',
    };
    writeFileSync(join(dir, "notes.zip"), zipOf(files));
    const passed = await check("check", join(dir, "notes.zip"));
    expect(passed.exitCode).toBe(0);
    const [, from] = passed.output.split("\n");
    expect(from).toMatch(/^From .*notes\.zip; its files' hash: [0-9a-f]{64}$/);
    expect(passed.output).toMatch(/As an upload/);
    // The same files in another order: another zip, the same version.
    const reversed = Object.fromEntries(Object.entries(files).reverse());
    writeFileSync(join(dir, "again.zip"), zipOf(reversed));
    const again = JSON.parse((await check("check", "--json", join(dir, "again.zip"))).output) as {
      hash: string;
    };
    expect(from).toContain(again.hash);

    // What an upload refuses: a name the server does not share, and a zip that is not one.
    writeFileSync(
      join(dir, "core.zip"),
      zipOf({ ...files, "dist/index.js": 'import { checkPackage } from "@coreleaf/core";\n' }),
    );
    const core = await check("check", join(dir, "core.zip"));
    expect(core.exitCode).toBe(1);
    expect(core.output).toMatch(/"@coreleaf\/core" is not shared by the server/);
    writeFileSync(join(dir, "broken.zip"), "not a zip");
    const broken = await check("check", join(dir, "broken.zip"));
    expect(broken).toEqual({
      exitCode: 1,
      output: expect.stringMatching(/ERROR zip: .*\n1 problem\.$/),
    });
  });

  it("resolves a relative folder from where the command was typed", async () => {
    const dir = brokenPlugin();
    const result = await run(["check", "."], { INIT_CWD: dir }, new PassThrough());
    expect(result.output).toMatch(/^Checked plugin @acme\/maps@1\.0\.0/);
  });

  it("refuses a missing folder, an unknown option and a second folder", async () => {
    expect(await check("check", "no-such-folder")).toEqual({
      exitCode: 1,
      output: expect.stringMatching(/ERROR folder: .*no-such-folder is not a folder/),
    });
    await expect(check("check", "--yes", ".")).rejects.toThrow(/Unknown option --yes/);
    await expect(check("check")).rejects.toThrow(/^Usage:/);
    await expect(check("check", "a", "b")).rejects.toThrow(/^Usage:/);
  });
});
