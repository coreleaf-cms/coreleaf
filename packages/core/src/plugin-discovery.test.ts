import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type DiscoveredPlugin, discoverPlugins } from "./plugin-discovery.ts";
import { type PluginFiles, temporaryFolders, writePlugin } from "./plugin-fixtures.test-data.ts";

const folders = temporaryFolders();
afterEach(() => {
  folders.dispose();
});

const VERSION = { coreVersion: "0.3.0" };

function discoverOne(files: PluginFiles = {}, name = "@acme/forms"): DiscoveredPlugin {
  const site = folders.create();
  writePlugin(join(site, "forms"), name, files);
  const [plugin] = discoverPlugins({
    bundled: [],
    packages: ["./forms"],
    siteDir: site,
    ...VERSION,
  });
  if (plugin === undefined) throw new Error("Nothing discovered");
  return plugin;
}

describe("discoverPlugins", () => {
  it("reads a plugin's package and manifest without importing its module", () => {
    const plugin = discoverOne({
      module: 'throw new Error("imported");\n',
      manifest: { permissions: { "content:read": { collections: ["posts"] } } },
    });
    expect(plugin).toMatchObject({
      source: "./forms",
      bundled: false,
      name: "@acme/forms",
      version: "1.0.0",
      problem: null,
      manifest: {
        name: "@acme/forms",
        label: { label: "A plugin", translations: { es: "Un plugin" } },
        permissions: { "content:read": { collections: ["posts"] } },
        tables: {},
      },
    });
  });

  it("lists the bundled plugins first, then those of cms.config.ts, by package name or path", () => {
    const site = folders.create();
    const bundled = writePlugin(join(site, "core", "pages"), "@coreleaf/plugin-pages");
    writePlugin(join(site, "node_modules", "@acme", "forms"), "@acme/forms");
    writePlugin(join(site, "local", "notes"), "notes");
    const found = discoverPlugins({
      bundled: [bundled],
      packages: ["@acme/forms", "./local/notes"],
      siteDir: join(site, "nested", ".."),
      ...VERSION,
    });
    expect(found.map((p) => [p.name, p.bundled, p.problem])).toEqual([
      ["@coreleaf/plugin-pages", true, null],
      ["@acme/forms", false, null],
      ["notes", false, null],
    ]);
  });

  it.each<[string, PluginFiles, string, RegExp]>([
    ["no type module", { pkg: { type: "commonjs" } }, "package.json type", /"type": "module"/],
    [
      "plugin.json left out of files",
      { pkg: { files: ["dist"] } },
      "package.json files",
      /plugin\.json/,
    ],
    ["a package without a version", { pkg: { version: "1.0" } }, "package.json version", /version/],
    ["a plugin.json that is not JSON", { rawManifest: "{" }, "plugin.json", /not valid JSON/],
    [
      "a name that differs from package.json",
      { manifest: { name: "@acme/other" } },
      "plugin.json name",
      /"@acme\/other", package.json "@acme\/forms"/,
    ],
    [
      "a version that differs from package.json",
      { manifest: { version: "2.0.0" } },
      "plugin.json version",
      /2\.0\.0, package\.json 1\.0\.0/,
    ],
    [
      "an incompatible engines.cms",
      { manifest: { engines: { cms: "^1.0.0" } } },
      "plugin.json engines.cms",
      /needs CMS \^1\.0\.0; this is 0\.3\.0/,
    ],
    [
      "http:fetch without hosts",
      { manifest: { permissions: { "http:fetch": {} } } },
      "plugin.json permissions.http:fetch.hosts",
      /Invalid input|expected array/i,
    ],
    [
      "a permission outside the vocabulary",
      { manifest: { permissions: { "db:write": true } } },
      "plugin.json permissions",
      /Unrecognized key/i,
    ],
    [
      "a table name that is too long",
      {
        manifest: {
          permissions: { tables: true },
          tables: {
            [`t${"x".repeat(32)}`]: { columns: { id: { type: "uuid" } }, primaryKey: ["id"] },
          },
        },
      },
      `plugin.json tables.t${"x".repeat(32)}`,
      /at most 32 characters/,
    ],
    [
      "an entry that does not exist",
      { manifest: { entry: "./dist/missing.js" } },
      "plugin.json entry",
      /does not exist/,
    ],
  ])("refuses a plugin with %s, naming the field", (_label, files, field, message) => {
    const plugin = discoverOne(files);
    expect(plugin.problem?.field).toBe(field);
    expect(plugin.problem?.message).toMatch(message);
    expect(plugin.manifest).toBeNull();
  });

  it("refuses a package that is not installed, or neither a name nor a path", () => {
    const site = folders.create();
    const found = discoverPlugins({
      bundled: [],
      packages: ["@acme/missing", "Not A Name"],
      siteDir: site,
      ...VERSION,
    });
    expect(found.map((p) => p.problem)).toEqual([
      {
        field: "plugins.packages",
        message: `The package "@acme/missing" is not installed in the site's folder`,
      },
      { field: "plugins.packages", message: `"Not A Name" is neither a package name nor a path` },
    ]);
  });

  it("refuses an entry whose symlink leads outside the package", () => {
    const site = folders.create();
    const dir = writePlugin(join(site, "forms"), "@acme/forms", {
      manifest: { entry: "./dist/link.js" },
    });
    writeFileSync(join(site, "secret.js"), "export default {};");
    symlinkSync(join(site, "secret.js"), join(dir, "dist", "link.js"));
    const [plugin] = discoverPlugins({
      bundled: [],
      packages: ["./forms"],
      siteDir: site,
      ...VERSION,
    });
    expect(plugin?.problem).toEqual({
      field: "plugin.json entry",
      message: "./dist/link.js leads outside the package",
    });
  });

  it("refuses a second plugin with a name already listed", () => {
    const site = folders.create();
    writePlugin(join(site, "a"), "@acme/forms");
    writePlugin(join(site, "b"), "@acme/forms");
    mkdirSync(join(site, "c"));
    const [first, second, third] = discoverPlugins({
      bundled: [],
      packages: ["./a", "./b", "./c"],
      siteDir: site,
      ...VERSION,
    });
    expect(first?.problem).toBeNull();
    expect(second?.problem).toEqual({
      field: "plugins.packages",
      message: 'Another plugin is already called "@acme/forms" (./a)',
    });
    expect(second?.manifest).toBeNull();
    expect(third?.problem?.field).toBe("package.json");
  });
});
