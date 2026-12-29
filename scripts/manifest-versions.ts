// A bundled plugin's plugin.json carries the version of its package.json, or
// the server refuses to boot. `changeset version` bumps only package.json:
// `pnpm version-packages` runs it, then this, which copies each version over.
//
//   node scripts/manifest-versions.ts           writes the manifests
//   node scripts/manifest-versions.ts --check   exits with 1 on a difference
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");

export interface ManifestVersion {
  manifest: string;
  manifestVersion: string;
  packageVersion: string;
}

const versionOf = (file: string): string => {
  const data = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown };
  if (typeof data.version !== "string") throw new Error(`${file} has no version`);
  return data.version;
};

/** Every bundled plugin's manifest, with its version and its package's. */
export function manifestVersions(root = ROOT): ManifestVersion[] {
  return readdirSync(join(root, "plugins"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, "plugins", entry.name))
    .filter((dir) => readdirSync(dir).includes("plugin.json"))
    .map((dir) => ({
      manifest: join(dir, "plugin.json"),
      manifestVersion: versionOf(join(dir, "plugin.json")),
      packageVersion: versionOf(join(dir, "package.json")),
    }));
}

/** Gives a manifest its package's version, keeping the rest of the file as it is. */
export function withVersion(text: string, version: string): string {
  const next = text.replace(/("version"\s*:\s*)"[^"]*"/, `$1${JSON.stringify(version)}`);
  if (next === text && !text.includes(`"version": ${JSON.stringify(version)}`)) {
    throw new Error("The manifest has no version to change");
  }
  return next;
}

if (import.meta.main) {
  const check = process.argv.includes("--check");
  const different = manifestVersions().filter((m) => m.manifestVersion !== m.packageVersion);
  for (const m of different) {
    if (check) {
      console.error(`${m.manifest}: ${m.manifestVersion}, its package ${m.packageVersion}`);
    } else {
      writeFileSync(m.manifest, withVersion(readFileSync(m.manifest, "utf8"), m.packageVersion));
      console.log(`${m.manifest}: ${m.manifestVersion} → ${m.packageVersion}`);
    }
  }
  if (check && different.length > 0) process.exit(1);
}
