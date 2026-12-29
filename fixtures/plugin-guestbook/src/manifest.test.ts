import { existsSync, readFileSync } from "node:fs";
import { declaredPermissions, PluginManifestSchema } from "@coreleaf/schema/manifests";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { COUNTER_ISLAND } from "./counter.ts";
import { EDITIONS, guestbook, PACKAGE } from "./plugin.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** The bare imports of a built module: what the server or the page must give it. */
const bareImports = (code: string) =>
  new Set(
    [...code.matchAll(/^\s*import\b[^"';]*["']([^"']+)["']/gm)]
      .map((match) => match[1] ?? "")
      .filter((name) => !name.startsWith(".")),
  );

describe.each(EDITIONS)("the guestbook %s, as its zip carries it", (edition) => {
  const manifest = PluginManifestSchema.parse(JSON.parse(read(`manifests/${edition}/plugin.json`)));
  const pkg = JSON.parse(read(`manifests/${edition}/package.json`)) as Record<string, unknown>;
  const plugin = guestbook(edition);

  it("is a package of its own, with the version of its manifest", () => {
    expect([manifest.name, manifest.version]).toEqual([PACKAGE, edition]);
    expect(pkg).toMatchObject({ name: PACKAGE, version: edition, type: "module" });
    expect(manifest.namespace).toBe("guestbook");
  });

  it("asks for what its module uses, and 1.1.0 for jobs too", () => {
    expect(declaredPermissions(manifest.permissions).sort()).toEqual(
      edition === "1.0.0"
        ? ["forms:public", "settings", "tables"]
        : ["forms:public", "jobs", "settings", "tables"],
    );
    expect(Object.keys(manifest.blocks)).toEqual(Object.keys(plugin.blocks ?? {}));
    expect(plugin.forms?.map((form) => form.name)).toEqual(["sign"]);
    expect(manifest.settings.map((setting) => setting.name)).toEqual(["greeting", "shown"]);
  });

  it("keeps its signatures in one table, which 1.1.0 gives a column more", () => {
    expect(Object.keys(manifest.tables)).toEqual(["signatures"]);
    expect(Object.keys(manifest.tables["signatures"]?.columns ?? {})).toEqual(
      edition === "1.0.0"
        ? ["id", "name", "message", "at"]
        : ["id", "name", "message", "at", "from_place"],
    );
  });

  it("lists files its build made: the module, the island and the styles", () => {
    expect(manifest.entry).toBe("./dist/index.js");
    const files = [manifest.entry, ...manifest.assets.map((asset) => asset.path)];
    for (const file of files) {
      const built = file.replace(/^\.\/dist\//, `dist/${edition}/`).replace(/^\.\//, "");
      expect(existsSync(new URL(`../${built}`, import.meta.url)), file).toBe(true);
    }
    expect(manifest.assets).toContainEqual({
      path: "./dist/client/counter.js",
      uses: { blocks: [], islands: [COUNTER_ISLAND] },
    });
  });

  it("is built for its edition, importing only what the server and the page give", async () => {
    const server = read(`dist/${edition}/index.js`);
    expect(bareImports(server)).toEqual(new Set(["@coreleaf/plugin-kit", "preact", "zod"]));
    const island = read(`dist/${edition}/client/counter.js`);
    expect(bareImports(island)).toEqual(new Set(["preact", "preact/hooks"]));
    expect(island.length).toBeLessThan(4000);
    // The built module is the edition its manifest says.
    const module = (await import(`../dist/${edition}/index.js`)) as {
      default: ReturnType<typeof guestbook>;
    };
    const book = module.default.blocks?.["book"];
    const html = renderToString(
      book?.render({
        node: {},
        data: { heading: "Book", greeting: "", signatures: [], locale: "en" },
      } as never) as never,
    );
    expect(html).toContain(`data-edition="${edition}"`);
    expect(Object.keys(module.default.jobs ?? {})).toEqual(edition === "1.0.0" ? [] : ["tidy"]);
  });
});
