// Builds the release archive (ADR 0061): `node scripts/release.ts <out folder>`,
// after `pnpm build`. CI runs it on Linux x64 with glibc and keeps what it
// writes as a private artifact; nothing is published.
//
// What it writes in the out folder:
// - `coreleaf-<version>-linux-x64.tar.gz`, the version being the CMS's
//   (`@coreleaf/core`'s): one folder, `coreleaf-<version>/`,
//   with the server, its CLI (`bin/cms`), the admin's build, the bundled
//   plugins and the base theme, compiled, with their production dependencies
//   (`pnpm deploy --prod`), the deployment files (`deploy/`), `VERSION` and
//   `THIRD_PARTY_LICENSES`. No tests, fixtures, docs, sources or tools, and
//   no Node: the server checks Node's version at start.
// - `SHA256SUMS`, next to it, in `sha256sum -c` form.
//
// Every path in the archive must match the list of what may be in it
// (`archiveProblems`), or nothing is written. `sharp` ships a native binary,
// so the archive is for the platform it was built on: `--any-platform` builds
// one for another platform, named after it, to try the script locally.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const SERVER = join(ROOT, "apps/server");

/** What the archive's top folder may hold. */
const TOP = [
  /^VERSION$/,
  /^THIRD_PARTY_LICENSES$/,
  /^package\.json$/,
  /^README\.md$/,
  /^bin\/cms(\.js)?$/, // the archive's shell launcher, and npm's
  /^schemas\/[^/]+\.schema\.json$/, // the manifests' JSON Schemas (ADR 0062)
  /^dist\/.+/,
  /^client\/[^/]+\.(js|css)$/,
  /^deploy\/.+/,
  /^node_modules\/.+/,
];

/**
 * What a CoreLeaf package may hold inside `node_modules`: what its `files`
 * lists, by kind. Its own `node_modules` holds links to its dependencies.
 */
const OWN_PACKAGE = [
  /^package\.json$/,
  /^README\.md$/,
  /^dist\/.+/,
  /^node_modules\/.+/,
  /^migrations\/.+/, // @coreleaf/db: the core's SQL migrations
  /^plugin\.json$/,
  /^styles\.css$/, // a bundled plugin's stylesheet
  // @coreleaf/theme-base: a theme is its files (ADR 0058).
  /^theme\.json$/,
  /^layout\.liquid$/,
  /^(templates|parts|locales|islands)\/.+/,
];

/** Never in the archive, wherever it is. */
const NEVER = [
  /(^|\/)\.env(\.[^/]*)?$/,
  /(^|\/)cms\.db(-wal|-shm)?$/,
  /(^|\/)encryption\.key$/,
  /(^|\/)\.git(\/|$)/,
  /\.tsbuildinfo$/,
];

/** Never in a CoreLeaf package: tests, fixtures and sources. */
const NEVER_OWN = [
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /(^|\/)(src|e2e|fixtures|test-data)\//,
  /(?<!\.d)\.[cm]?tsx?$/,
];

/**
 * A CoreLeaf package's folder in pnpm's store, and the path inside it:
 * `node_modules/.pnpm/@coreleaf+core@file+…/node_modules/@coreleaf/core/<path>`.
 */
const OWN_STORE = /^node_modules\/\.pnpm\/@coreleaf\+[^/]+\/node_modules\/@coreleaf\/[^/]+\/(.+)$/;

/** The paths of the archive's folder that are not on the list, with why. */
export function archiveProblems(paths: readonly string[]): string[] {
  const problems: string[] = [];
  for (const path of paths) {
    if (!TOP.some((rule) => rule.test(path))) {
      problems.push(`${path}: not on the list of what the archive holds`);
      continue;
    }
    if (NEVER.some((rule) => rule.test(path))) {
      problems.push(`${path}: never in the archive`);
      continue;
    }
    const own = OWN_STORE.exec(path)?.[1] ?? (path.startsWith("dist/") ? path : undefined);
    if (own === undefined) continue;
    if (NEVER_OWN.some((rule) => rule.test(own))) {
      problems.push(`${path}: a test, a fixture or a source, never in the archive`);
    } else if (!path.startsWith("dist/") && !OWN_PACKAGE.some((rule) => rule.test(own))) {
      problems.push(`${path}: not part of a CoreLeaf package's build`);
    }
  }
  return problems;
}

/** Every file and link under a folder, relative to it, with `/` separators. */
export function listFiles(folder: string, base: string = folder): string[] {
  const out: string[] = [];
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    const stat = lstatSync(path);
    if (stat.isDirectory()) out.push(...listFiles(path, base));
    else out.push(relative(base, path).split("\\").join("/"));
  }
  return out;
}

interface PackageManifest {
  readonly name?: unknown;
  readonly version?: unknown;
  readonly license?: unknown;
  readonly engines?: { readonly node?: unknown };
}

function manifestOf(folder: string): PackageManifest {
  return JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
}

/** The licenses of every third-party package in a `node_modules`, one after another. */
export function thirdPartyLicenses(nodeModules: string): string {
  const store = join(nodeModules, ".pnpm");
  const sections = new Map<string, string>();
  for (const entry of readdirSync(store)) {
    const modules = join(store, entry, "node_modules");
    if (!existsSync(modules)) continue;
    for (const folder of packageFolders(modules)) {
      if (lstatSync(folder).isSymbolicLink()) continue;
      const manifest = manifestOf(folder);
      if (typeof manifest.name !== "string" || typeof manifest.version !== "string") continue;
      if (manifest.name.startsWith("@coreleaf/")) continue;
      const id = `${manifest.name}@${manifest.version}`;
      if (sections.has(id)) continue;
      const license = typeof manifest.license === "string" ? manifest.license : "see its files";
      const file = readdirSync(folder).find((name) => /^(licen[cs]e|copying)(\.|$)/i.test(name));
      const text =
        file === undefined
          ? "(no license file in the package)"
          : readFileSync(join(folder, file), "utf8").trim();
      sections.set(id, `${id} (${license})\n\n${text}\n`);
    }
  }
  const ids = [...sections.keys()].sort();
  const head = `The third-party packages in this archive and their licenses (${ids.length}).\n`;
  return [head, ...ids.map((id) => sections.get(id))].join(`\n${"-".repeat(72)}\n\n`);
}

function packageFolders(modules: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(modules)) {
    if (name.startsWith(".")) continue;
    const path = join(modules, name);
    if (name.startsWith("@")) {
      for (const scoped of readdirSync(path)) out.push(join(path, scoped));
    } else out.push(path);
  }
  return out.filter((folder) => existsSync(join(folder, "package.json")));
}

/** `linux-x64` on Linux x64 with glibc, which the archive is for; null elsewhere. */
function supportedPlatform(): string | null {
  if (process.platform !== "linux" || process.arch !== "x64") return null;
  const header = process.report.getReport().header;
  return "glibcVersionRuntime" in header ? "linux-x64" : null;
}

function release(out: string, anyPlatform: boolean): void {
  const platform =
    supportedPlatform() ?? (anyPlatform ? `${process.platform}-${process.arch}` : null);
  if (platform === null) {
    throw new Error(
      "The archive is built on Linux x64 with glibc, the platform it runs on (sharp's binary is native). Pass --any-platform to try the script on another one.",
    );
  }
  // The CMS's version is the core's: what themes and plugins check `engines.cms` against.
  const core = manifestOf(join(ROOT, "packages/core"));
  if (typeof core.version !== "string")
    throw new Error("packages/core/package.json has no version");
  const node = manifestOf(SERVER).engines?.node;
  if (typeof node !== "string") throw new Error("apps/server/package.json has no engines.node");
  const version = core.version;
  const name = `coreleaf-${version}`;
  const work = mkdtempSync(join(tmpdir(), "cms-release-"));
  try {
    const folder = join(work, name);
    execFileSync("pnpm", ["--filter", "coreleaf", "--prod", "deploy", folder], {
      cwd: ROOT,
      stdio: "inherit",
    });
    // pnpm's own files: they name the build machine's folders, and the server
    // reads none of them. The package keeps what Node reads.
    for (const file of [
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "node_modules/.modules.yaml",
      "node_modules/.pnpm-workspace-state-v1.json",
      "node_modules/.pnpm/lock.yaml",
      "node_modules/.bin",
    ]) {
      rmSync(join(folder, file), { recursive: true, force: true });
    }
    writeFileSync(
      join(folder, "package.json"),
      `${JSON.stringify({ name: "coreleaf", version, private: true, type: "module", engines: { node } }, null, 2)}\n`,
    );
    cpSync(join(ROOT, "deploy"), join(folder, "deploy"), { recursive: true });
    const commit = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
    }).trim();
    writeFileSync(
      join(folder, "VERSION"),
      `version=${version}\ncommit=${commit}\nplatform=${platform}\nnode=${node}\n`,
    );
    writeFileSync(
      join(folder, "THIRD_PARTY_LICENSES"),
      thirdPartyLicenses(join(folder, "node_modules")),
    );

    const problems = archiveProblems(listFiles(folder));
    if (problems.length > 0) {
      throw new Error(
        `The archive would hold what it must not:\n${problems.slice(0, 50).join("\n")}`,
      );
    }

    mkdirSync(out, { recursive: true });
    const archive = `${name}-${platform}.tar.gz`;
    const owner =
      process.platform === "linux"
        ? ["--owner=0", "--group=0", "--numeric-owner", "--sort=name"]
        : ["--uid", "0", "--gid", "0"];
    execFileSync("tar", [...owner, "-czf", join(out, archive), "-C", work, name], {
      stdio: "inherit",
    });
    const bytes = readFileSync(join(out, archive));
    const sum = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(join(out, "SHA256SUMS"), `${sum}  ${archive}\n`);
    const unpacked = listFiles(folder).reduce(
      (total, path) => total + lstatSync(join(folder, path)).size,
      0,
    );
    const line = `${archive}: ${mb(statSync(join(out, archive)).size)} compressed, ${mb(unpacked)} unpacked; sha256 ${sum}`;
    console.log(line);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

if (import.meta.main) {
  const args = process.argv.slice(2);
  const out = args.find((arg) => !arg.startsWith("--"));
  if (out === undefined) {
    console.error("Usage: node scripts/release.ts <out folder> [--any-platform]");
    process.exit(1);
  }
  release(resolve(out), args.includes("--any-platform"));
}
