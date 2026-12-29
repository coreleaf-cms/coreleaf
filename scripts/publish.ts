// Publishes CoreLeaf's tarballs to npm (ADR 0062): `node scripts/publish.ts
// <tarball folder> [--registry <url>] [--dry-run]`. The folder is the one
// `scripts/packages.ts <folder> --site` wrote and tested: what is published
// is those very files, never a new build.
//
// It can run again after a failure halfway: a version already in the
// registry is skipped, so each run publishes only what is missing. The
// internal packages go first, then `coreleaf`, then `create-coreleaf`: a site
// created while the run is halfway cannot find a `create-coreleaf` that
// points to a version not yet there.
//
// From CI, npm's trusted publishing signs each package with its provenance
// (`--provenance`) and needs no token. By hand (the first time, when npm
// only lets a package that exists get a trusted publisher), npm asks for the
// one-time password of the account's second factor.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";

export interface Tarball {
  readonly name: string;
  readonly version: string;
  readonly file: string;
}

/** The order of publishing: internal packages, then `coreleaf`, then `create-coreleaf`. */
export function publishOrder(tarballs: readonly Tarball[]): Tarball[] {
  const rank = (name: string) => (name === "create-coreleaf" ? 2 : name === "coreleaf" ? 1 : 0);
  return [...tarballs].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}

/** A tarball's name and version, from the package.json inside it. */
function readTarball(file: string): Tarball {
  const out = spawnSync("tar", ["-xzOf", file, "package/package.json"], { encoding: "utf8" });
  if (out.status !== 0) throw new Error(`${file} is not a package's tarball`);
  const manifest = JSON.parse(out.stdout) as { name: string; version: string; private?: boolean };
  if (manifest.private === true) throw new Error(`${manifest.name} is private in its tarball`);
  return { name: manifest.name, version: manifest.version, file };
}

export interface Npm {
  /** Whether the registry already has this version. */
  has(name: string, version: string): boolean;
  /** Publishes a tarball; false when npm failed. */
  publish(file: string): boolean;
}

/** Publishes what is missing, in order; stops at the first failure. */
export function publishAll(
  tarballs: readonly Tarball[],
  npm: Npm,
  log: (line: string) => void,
): { published: string[]; skipped: string[]; failed?: string } {
  const published: string[] = [];
  const skipped: string[] = [];
  for (const tarball of publishOrder(tarballs)) {
    const id = `${tarball.name}@${tarball.version}`;
    if (npm.has(tarball.name, tarball.version)) {
      skipped.push(id);
      log(`skipped ${id}: already published`);
      continue;
    }
    log(`publishing ${id}`);
    if (!npm.publish(tarball.file)) {
      log(`failed ${id}: run the script again once the problem is fixed`);
      return { published, skipped, failed: id };
    }
    published.push(id);
  }
  return { published, skipped };
}

function realNpm(registry: string, dryRun: boolean): Npm {
  const inCi = process.env.GITHUB_ACTIONS === "true";
  return {
    has(name, version) {
      const out = spawnSync(
        "npm",
        ["view", `${name}@${version}`, "version", "--registry", registry],
        { encoding: "utf8" },
      );
      return out.status === 0 && out.stdout.trim() === version;
    },
    publish(file) {
      const args = ["publish", file, "--access", "public", "--registry", registry];
      if (inCi) args.push("--provenance");
      if (dryRun) args.push("--dry-run");
      return spawnSync("npm", args, { stdio: "inherit" }).status === 0;
    },
  };
}

function main(): void {
  const args = process.argv.slice(2);
  const folder = args[0];
  if (folder === undefined || folder.startsWith("--"))
    throw new Error(
      "usage: node scripts/publish.ts <tarball folder> [--registry <url>] [--dry-run]",
    );
  const at = args.indexOf("--registry");
  const registry = at === -1 ? "https://registry.npmjs.org" : (args[at + 1] ?? "");
  const dryRun = args.includes("--dry-run");
  const files = readdirSync(resolve(folder))
    .filter((name) => name.endsWith(".tgz"))
    .map((name) => join(resolve(folder), name));
  if (files.length === 0) throw new Error(`No tarballs in ${folder}`);
  const result = publishAll(files.map(readTarball), realNpm(registry, dryRun), console.log);
  console.log(
    `\n${result.published.length} published, ${result.skipped.length} already there${
      result.failed === undefined ? "." : `; stopped at ${result.failed}.`
    }`,
  );
  if (result.failed !== undefined) process.exitCode = 1;
}

if (process.argv[1] === import.meta.filename) main();
