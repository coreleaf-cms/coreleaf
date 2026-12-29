// Plugin packages written to temporary folders, for tests. Never in a build.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const PLUGIN_MODULE = "export default { activate() {}, deactivate() {} };\n";

export interface PluginFiles {
  pkg?: Record<string, unknown>;
  manifest?: Record<string, unknown>;
  module?: string;
  /** Written as given, without JSON. */
  rawManifest?: string;
  /** More files, by path in the package. */
  extra?: Record<string, string>;
}

/** A plugin package in `dir`: valid unless told otherwise. */
export function writePlugin(dir: string, name: string, files: PluginFiles = {}): string {
  mkdirSync(join(dir, "dist"), { recursive: true });
  const pkg = {
    name,
    version: "1.0.0",
    type: "module",
    files: ["dist", "plugin.json"],
    ...files.pkg,
  };
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  const manifest = {
    name,
    version: pkg.version,
    engines: { cms: ">=0.1.0" },
    entry: "./dist/index.js",
    label: { label: "A plugin", translations: { es: "Un plugin" } },
    ...files.manifest,
  };
  writeFileSync(join(dir, "plugin.json"), files.rawManifest ?? JSON.stringify(manifest));
  writeFileSync(join(dir, "dist", "index.js"), files.module ?? PLUGIN_MODULE);
  for (const [path, content] of Object.entries(files.extra ?? {})) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

/** Temporary folders, removed by `dispose`. */
export function temporaryFolders(prefix = "cms-plugins-") {
  const folders: string[] = [];
  return {
    create(): string {
      const dir = mkdtempSync(join(tmpdir(), prefix));
      folders.push(dir);
      return dir;
    },
    dispose(): void {
      for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
    },
  };
}
