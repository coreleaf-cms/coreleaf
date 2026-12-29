// Run by shared-imports.test.ts in a Node process of its own: Vitest's module
// runner does not go through Node's module hooks. Loads a site's cms.config.ts
// from a folder with no node_modules of the CMS, as a deployed site's (ADR 0061).

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { registerSiteImports } from "../shared-imports.ts";
import { loadSiteConfig } from "../site-config.ts";

const [site] = process.argv.slice(2);
if (site === undefined) throw new Error("usage: <site folder>");
registerSiteImports(site);
const result: Record<string, unknown> = {};
const config = await loadSiteConfig(join(site, "cms.config.ts"), {
  info: () => {},
  warn: () => {},
});
result["themes"] = config.themes;
const kit = (await import("@coreleaf/plugin-kit")) as unknown;
const loaded = (await import(pathToFileURL(join(site, "helpers.ts")).href)) as {
  kit: { defineConfig: unknown };
  defineConfig: unknown;
};
result["sameKit"] = loaded.kit === kit;
// `coreleaf`, the server's own entry, re-exports the kit's `defineConfig`.
result["sameDefineConfig"] = loaded.defineConfig === loaded.kit.defineConfig;
for (const file of ["bad.ts", "node_modules/installed/index.js"]) {
  try {
    const module = (await import(pathToFileURL(join(site, file)).href)) as { value?: unknown };
    result[file] = module.value ?? "loaded";
  } catch (error) {
    result[file] = error instanceof Error ? error.message : String(error);
  }
}
process.stdout.write(JSON.stringify(result));
