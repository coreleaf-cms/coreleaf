// Packs every published package and checks what each tarball holds and what a
// site installs from them (ADR 0062): `node scripts/packages.ts <out folder>`,
// after `pnpm build`, and `--site` to also install a site from the tarballs.
// Nothing is published: the tarballs stay in the out folder.
//
// The published packages are the Changesets `fixed` group (one version for
// all). For each one:
// - every path in its tarball must match its list (`ALLOWED`) and none may be
//   a test, a fixture, a tsconfig or a secret (`NEVER`);
// - its package.json has no `workspace:` left, exact `dependencies`, no
//   "development" condition (.pnpmfile.mjs drops it), every `exports` and
//   `bin` target in the tarball, and an internal package says it is one;
// - none of its dependencies is a tool (`TOOLS`).
//
// `--site` then makes the sites' lockfiles and tests a site, in this order,
// against a local registry (scripts/registry.ts) that serves the tarballs:
// 1. every package but `create-coreleaf` is packed and checked;
// 2. a site's folder is written as `create-coreleaf` writes it, and pnpm and
//    npm make its lockfiles with every CoreLeaf version dated three days back
//    and no third-party package younger than a day; npm's URLs of the local
//    registry become npm's own, and both must list sharp for every platform;
// 3. `create-coreleaf` is packed with the lockfiles in `lockfiles/`;
// 4. with every version dated a minute back, `pnpm create coreleaf` and
//    `npm create coreleaf` create a site each: the install keeps the
//    lockfile, asks to approve no script, installs no development tool, and
//    the server answers its health check. In strict mode (an age the site set
//    itself) pnpm installs with CoreLeaf excluded and refuses without;
// 5. `pnpm create coreleaf blog --starter blog` creates a site that installs
//    with its sample content and shows it on its home page. With `--docker`
//    (Linux, CI), that site's image is built from its Dockerfile against the
//    registry, run with a volume, installed, and recreated: the content, a
//    picture and the admin's sign-in must survive, and SIGTERM must stop it
//    cleanly.
// The tarballs left in the out folder are the ones to publish: never repack.
//
// `--unlocked` is the weekly job's (ADR 0062): with every CoreLeaf version
// dated three days back, a site created with each package manager in
// `--managers` (default `pnpm,npm`) installs with no lockfile, so its
// indirect dependencies are today's; its server starts, the web installer
// creates the first admin, and the home page renders. `SITE_PNPM` names the
// pnpm the sites use (the one on the PATH by default), to test another major.
//
// `--published <version>` creates, from npm itself, a site of each starter with
// pnpm and with npm, as anyone creates one: each installs that exact version,
// starts, creates its first admin and renders its home page, the blog one with
// its sample content. By hand after a release, from the "From npm" workflow.
//
// `--audit` audits the lockfiles of the last published `create-coreleaf`:
// the ones the sites made since have. Nothing published, nothing to audit.
// It records the number of packages and their size on disk, and the pnpm and
// npm versions tested, and writes a summary to $GITHUB_STEP_SUMMARY when CI
// sets it.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  LOCKFILES,
  type PackageManager,
  PNPM_WORKSPACE,
  STARTERS,
  writeSite,
} from "../packages/create-coreleaf/src/site.ts";
import { NPM_REGISTRY, type Registry, startRegistry } from "./registry.ts";

const ROOT = join(import.meta.dirname, "..");
const WORKSPACES = ["apps", "packages", "plugins", "themes"];

/** The packages with a stable API: the rest say they have none. */
export const PUBLIC = new Set([
  "coreleaf",
  "create-coreleaf",
  "@coreleaf/plugin-kit",
  "@coreleaf/admin-ui",
  "@coreleaf/sdk",
]);
export const INTERNAL_PREFIX = "Internal package of CoreLeaf: no stable API.";

/** What any tarball may hold. */
const COMMON = [
  /^package\.json$/,
  /^README\.md$/,
  /^LICENSE$/,
  /^NOTICE$/,
  /^CHANGELOG\.md$/,
  /^dist\/.+/,
];

/** What a package may hold besides `COMMON`, from its `files`. */
const ALLOWED: Record<string, RegExp[]> = {
  coreleaf: [/^bin\/cms(\.js)?$/, /^schemas\/[^/]+\.schema\.json$/, /^client\/[^/]+\.(js|css)$/],
  "create-coreleaf": [
    /^bin\/[^/]+\.(js|d\.ts)$/,
    /^lockfiles\/(pnpm-lock\.yaml|package-lock\.json)$/,
    /^starters\/[a-z-]+\/.+/,
    /^starters\/LICENSE$/,
    /^agents-reference\.md$/,
    /^docker\/(Dockerfile\.(pnpm|npm)|dockerignore)$/,
  ],
  "@coreleaf/admin-ui": [/^src\/.+\.(ts|tsx|css)$/], // its styles.css has Tailwind read src/
  "@coreleaf/db": [/^migrations\/.+\.(sql|json)$/],
  "@coreleaf/plugin-forms": [/^plugin\.json$/, /^styles\.css$/],
  "@coreleaf/plugin-map": [/^plugin\.json$/, /^styles\.css$/],
  "@coreleaf/plugin-pages": [/^plugin\.json$/],
  "@coreleaf/plugin-posts": [/^plugin\.json$/],
  "@coreleaf/plugin-sections": [/^plugin\.json$/, /^styles\.css$/],
  "@coreleaf/plugin-seo": [/^plugin\.json$/],
  "@coreleaf/theme-base": [
    /^theme\.json$/,
    /^styles\.css$/,
    /^layout\.liquid$/,
    /^(templates|parts)\/.+\.liquid$/,
    /^locales\/[^/]+\.json$/,
    /^islands\/[^/]+\.js$/,
  ],
};

/** What no tarball may hold, whatever its list says. */
const NEVER = [
  /(^|\/)[^/]+\.test\.[^/]+$/,
  /(^|\/)(test-data|e2e|fixtures|__snapshots__)\//,
  /(^|\/)\.env/,
  /(^|\/)tsconfig[^/]*\.json$/,
  /\.tsbuildinfo$/,
  /(^|\/)node_modules\//,
];

/** Development tools: neither a dependency of a package nor installed in a site. */
export const TOOLS = new Set([
  "drizzle-kit",
  "@tanstack/react-router",
  "@tanstack/router-plugin",
  "vite",
  "@vitejs/plugin-react",
  "typescript",
  "vitest",
  "@biomejs/biome",
  "@playwright/test",
  "@changesets/cli",
]);

const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

export interface PackedManifest {
  name: string;
  version: string;
  private?: boolean;
  license?: string;
  description?: string;
  exports?: unknown;
  bin?: string | Record<string, string>;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

/** The paths an `exports` value points at, and whether it has a "development" condition. */
function exportTargets(value: unknown, out: { targets: string[]; development: boolean }): void {
  if (typeof value === "string") out.targets.push(value);
  else if (Array.isArray(value)) for (const inner of value) exportTargets(inner, out);
  else if (value !== null && typeof value === "object")
    for (const [key, inner] of Object.entries(value)) {
      if (key === "development") out.development = true;
      exportTargets(inner, out);
    }
}

const inTarball = (paths: ReadonlySet<string>, target: string) => {
  const path = target.replace(/^\.\//, "");
  if (!path.includes("*")) return paths.has(path);
  const [before = "", after = ""] = path.split("*");
  return [...paths].some((p) => p.startsWith(before) && p.endsWith(after));
};

/** Why a tarball may not be published: empty when it may. */
/** What a tarball must have to be published: not private, a license, and its files. */
export function publishableProblems(manifest: PackedManifest, paths: readonly string[]): string[] {
  const name = manifest.name;
  const problems: string[] = [];
  if (manifest.private === true) problems.push(`${name}: it is still private`);
  if (manifest.license === undefined) problems.push(`${name}: it declares no license`);
  for (const file of ["LICENSE", "NOTICE"])
    if (!paths.includes(file)) problems.push(`${name}: ${file} is not in it`);
  return problems;
}

export function tarballProblems(manifest: PackedManifest, paths: readonly string[]): string[] {
  const problems: string[] = [];
  const name = manifest.name;
  const allowed = [...COMMON, ...(ALLOWED[name] ?? [])];
  for (const path of paths) {
    if (NEVER.some((rule) => rule.test(path)))
      problems.push(`${name}: ${path} must not be published`);
    else if (!allowed.some((rule) => rule.test(path)))
      problems.push(`${name}: ${path} is not in its list`);
  }

  const kinds = ["dependencies", "optionalDependencies", "peerDependencies"] as const;
  for (const kind of kinds)
    for (const [dependency, spec] of Object.entries(manifest[kind] ?? {})) {
      if (spec.startsWith("workspace:"))
        problems.push(`${name}: ${kind} ${dependency} is still ${spec}`);
      else if (kind !== "peerDependencies" && !EXACT.test(spec))
        problems.push(`${name}: ${kind} ${dependency} is ${spec}, not an exact version`);
      if (kind !== "peerDependencies" && TOOLS.has(dependency))
        problems.push(`${name}: ${dependency} is a development tool, not a dependency`);
    }

  const files = new Set(paths);
  const exports = { targets: [] as string[], development: false };
  exportTargets(manifest.exports, exports);
  if (exports.development)
    problems.push(`${name}: its exports still have the "development" condition`);
  for (const target of exports.targets)
    if (!inTarball(files, target))
      problems.push(`${name}: exports point at ${target}, which is not in it`);
  const bins =
    typeof manifest.bin === "string" ? [manifest.bin] : Object.values(manifest.bin ?? {});
  for (const bin of bins)
    if (!files.has(bin.replace(/^\.\//, ""))) problems.push(`${name}: bin ${bin} is not in it`);

  if (!PUBLIC.has(name) && !(manifest.description ?? "").startsWith(INTERNAL_PREFIX))
    problems.push(`${name}: an internal package's description starts "${INTERNAL_PREFIX}"`);
  return problems;
}

/** The installed packages' names, from pnpm's store folder names (`@scope+name@1.2.3...`). */
export function installedNames(storeEntries: readonly string[]): string[] {
  const names = new Set<string>();
  for (const entry of storeEntries) {
    if (entry.startsWith(".") || entry === "node_modules" || entry === "lock.yaml") continue;
    const at = entry.indexOf("@", 1);
    if (at <= 0) continue;
    names.add(entry.slice(0, at).replace("+", "/"));
  }
  return [...names].sort();
}

interface Packed {
  manifest: PackedManifest;
  file: string;
  size: number;
  integrity: string;
  paths: string[];
}

/** The Changesets `fixed` group, each with its folder. */
export function publishedPackages(): { name: string; dir: string }[] {
  const config = JSON.parse(readFileSync(join(ROOT, ".changeset/config.json"), "utf8")) as {
    fixed: string[][];
  };
  const names = config.fixed[0] ?? [];
  const dirs = new Map<string, string>();
  for (const top of WORKSPACES)
    for (const entry of readdirSync(join(ROOT, top), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = join(ROOT, top, entry.name);
      try {
        const name = (
          JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name: string }
        ).name;
        dirs.set(name, dir);
      } catch {}
    }
  return names.map((name) => {
    const dir = dirs.get(name);
    if (dir === undefined)
      throw new Error(`${name}, in the fixed group, is not a workspace package`);
    return { name, dir };
  });
}

function pack(dir: string, out: string): Packed {
  // The repository's license and notice go in every tarball, copied only for it.
  const copied = ["LICENSE", "NOTICE"].filter((file) => !existsSync(join(dir, file)));
  for (const file of copied) cpSync(join(ROOT, file), join(dir, file));
  let json: string;
  try {
    json = execFileSync("pnpm", ["pack", "--pack-destination", out, "--json"], {
      cwd: dir,
      encoding: "utf8",
    });
  } finally {
    for (const file of copied) rmSync(join(dir, file), { force: true });
  }
  const report = JSON.parse(json) as {
    filename: string;
    size: number;
    integrity: string;
    files: { path: string }[];
  };
  const manifest = JSON.parse(
    execFileSync("tar", ["-xzOf", report.filename, "package/package.json"], { encoding: "utf8" }),
  ) as PackedManifest;
  return {
    manifest,
    file: report.filename,
    size: report.size,
    integrity: report.integrity,
    paths: report.files.map((f) => f.path).sort(),
  };
}

function diskSize(path: string): number {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) return 0;
  if (!stat.isDirectory()) return stat.size;
  let total = 0;
  for (const entry of readdirSync(path)) total += diskSize(join(path, entry));
  return total;
}

/** sharp's binaries a site's lockfile must list, so it installs on each of them. */
export const SHARP_PLATFORMS = [
  "@img/sharp-linux-x64",
  "@img/sharp-linux-arm64",
  "@img/sharp-darwin-arm64",
  "@img/sharp-darwin-x64",
  "@img/sharp-win32-x64",
];

/** npm's lockfile records the registry it ran against: the local one becomes npm's. */
export function npmLockForNpm(text: string, localUrl: string): string {
  return text.replaceAll(localUrl, `${NPM_REGISTRY}/`);
}

/** Why a site's lockfile may not ship: empty when it may. */
export function lockfileProblems(file: string, text: string): string[] {
  const problems: string[] = [];
  if (/127\.0\.0\.1|localhost/.test(text)) problems.push(`${file} names the local registry`);
  // pnpm records a URL only for a tarball off the registry it ran against: a site behind a mirror would bypass it.
  if (/\btarball: /.test(text)) problems.push(`${file} pins tarball URLs`);
  for (const platform of SHARP_PLATFORMS)
    if (!text.includes(platform)) problems.push(`${file} does not list ${platform}`);
  return problems;
}

interface Run {
  status: number | null;
  output: string;
}

/** Runs a command without blocking: the registry answers from this process. */
function run(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<Run> {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.once("error", (error) => done({ status: null, output: `${output}${error.message}` }));
    child.once("close", (status) => done({ status, output }));
  });
}

/** The environment of an install against a registry: no age set, a fresh npm cache. */
function installEnv(registry: Pick<Registry, "url">, npmCache: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env))
    if (!/^(npm|pnpm)_config_/i.test(key)) env[key] = value;
  return {
    ...env,
    pnpm_config_registry: registry.url,
    pnpm_config_dlx_cache_max_age: "0",
    npm_config_registry: registry.url,
    npm_config_cache: npmCache,
    npm_config_yes: "true",
    npm_config_update_notifier: "false",
  };
}

const DAY = 24 * 60 * 60 * 1000;

async function withRegistry<T>(
  tarballs: readonly string[],
  date: Date,
  work: (registry: Registry, env: NodeJS.ProcessEnv) => Promise<T>,
): Promise<T> {
  const registry = await startRegistry({ tarballs, time: () => date, upstream: NPM_REGISTRY });
  const npmCache = mkdtempSync(join(tmpdir(), "cms-npm-cache-"));
  try {
    return await work(registry, installEnv(registry, npmCache));
  } finally {
    await registry.close();
    rmSync(npmCache, { recursive: true, force: true });
  }
}

const must = (step: string, result: Run) => {
  if (result.status !== 0)
    throw new Error(`${step} failed (exit code ${result.status}):\n${result.output}`);
};

/** Step 2: the lockfiles of a site of this version, written into `create-coreleaf`. */
async function makeLockfiles(
  packed: readonly Packed[],
  version: string,
  into: string,
): Promise<string[]> {
  const nodeRange = (
    JSON.parse(readFileSync(join(ROOT, "apps/server/package.json"), "utf8")) as {
      engines: { node: string };
    }
  ).engines.node;
  return withRegistry(
    packed.map((p) => p.file),
    new Date(Date.now() - 3 * DAY),
    async (registry, env) => {
      const problems: string[] = [];
      rmSync(into, { recursive: true, force: true });
      mkdirSync(into, { recursive: true });
      for (const packageManager of ["pnpm", "npm"] as const) {
        const dir = mkdtempSync(join(tmpdir(), `cms-lock-${packageManager}-`));
        writeSite({
          dir,
          name: "site",
          starter: "blank",
          packageManager,
          version,
          nodeRange,
          lockfile: null,
        });
        if (packageManager === "pnpm")
          // An age set here is strict: a third-party package younger than a day fails it.
          must(
            "pnpm's lockfile",
            await run("pnpm", ["install", "--lockfile-only"], dir, {
              ...env,
              pnpm_config_minimum_release_age: "1440",
            }),
          );
        else
          must(
            "npm's lockfile",
            await run(
              "npm",
              [
                "install",
                "--package-lock-only",
                `--before=${new Date(Date.now() - DAY).toISOString()}`,
              ],
              dir,
              env,
            ),
          );
        const file = LOCKFILES[packageManager];
        let text = readFileSync(join(dir, file), "utf8");
        if (packageManager === "npm") text = npmLockForNpm(text, registry.url);
        problems.push(...lockfileProblems(file, text));
        writeFileSync(join(into, file), text);
        rmSync(dir, { recursive: true, force: true });
      }
      return problems;
    },
  );
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        typeof address === "object" && address !== null
          ? done(address.port)
          : fail(new Error("no port")),
      );
    });
  });
}

/** The setup token in the line the server logs when the site has no user. */
export const setupToken = (log: string): string | null =>
  /#token=([A-Za-z0-9_-]+)/.exec(log)?.[1] ?? null;

/**
 * Starts a site's server in production and waits for its health check; with
 * `install`, then finishes the web installer with the token from its log and
 * renders the home page. With `sample`, the installer also loads the starter's
 * sample content, and the home page must show that text once it is loaded.
 * The problems found, none when all went well.
 */
async function serve(
  site: string,
  label: string,
  install: boolean,
  sample?: string,
): Promise<string[]> {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["node_modules/coreleaf/bin/cms.js", "start"], {
    cwd: site,
    env: { ...process.env, NODE_ENV: "production", PORT: String(port), CMS_BASE_URL: base },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (chunk: Buffer) => (log += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (log += chunk.toString()));
  const failed = (what: string) => [`${label}: ${what}\n${log}`];
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (child.exitCode !== null) return failed("the server stopped");
      try {
        up = (await fetch(`${base}/api/health`)).status === 200;
      } catch {}
    }
    if (!up) return failed("the server did not answer its health check");
    if (!install) return [];

    const token = setupToken(log);
    if (token === null) return failed("the server logged no setup token");
    const status = await fetch(`${base}/api/install`);
    if (status.status !== 200) return failed(`the installer answered ${status.status}`);
    const asks = (await status.json()) as {
      siteName: { locked: boolean };
      locale: { locked: boolean };
    };
    const installed = await fetch(`${base}/api/install`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({
        token,
        ...(!asks.siteName.locked && { siteName: "Weekly check" }),
        ...(!asks.locale.locked && { locale: "en" }),
        admin: { name: "Admin", email: "admin@example.com", password: "weekly-check-password" },
        ...(sample !== undefined && { sampleContent: true }),
      }),
    });
    if (installed.status !== 201)
      return failed(`the install answered ${installed.status}: ${await installed.text()}`);
    if (sample !== undefined) {
      const cookie = installed.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
      let state = "loading";
      for (let i = 0; i < 120 && state === "loading"; i++) {
        await new Promise((r) => setTimeout(r, 250));
        const res = await fetch(`${base}/api/system/sample-content`, { headers: { cookie } });
        state = ((await res.json()) as { status: string }).status;
      }
      if (state !== "loaded") return failed(`the sample content is ${state}, not loaded`);
    }
    const home = await fetch(`${base}/`);
    const type = home.headers.get("content-type") ?? "";
    if (home.status !== 200 || !type.startsWith("text/html"))
      return failed(`the home page answered ${home.status} ${type}`);
    if (sample !== undefined && !(await home.text()).includes(sample))
      return failed(`the home page does not show "${sample}"`);
    return [];
  } finally {
    child.kill();
  }
}

interface SiteReport {
  packageManager: PackageManager;
  names: string[];
  bytes: number;
}

const APPROVAL = /approv|ignored build scripts/i;

/** npm's lockfile, as the tree it installs: each path's version and integrity. */
function npmTree(text: string): string {
  const lock = JSON.parse(text) as {
    packages?: Record<string, { version?: string; integrity?: string }>;
  };
  return JSON.stringify(
    Object.entries(lock.packages ?? {})
      .filter(([path]) => path !== "")
      .map(([path, entry]) => [path, entry.version, entry.integrity])
      .sort(),
  );
}

/** Whether two npm lockfiles install the same tree; npm rewrites the root entry. */
export const sameNpmTree = (a: string, b: string) => npmTree(a) === npmTree(b);

/** The packages an npm site installed: its lockfile's paths present on disk (sharp's other platforms are not). */
function npmInstalled(site: string): string[] {
  const lock = JSON.parse(readFileSync(join(site, "package-lock.json"), "utf8")) as {
    packages: Record<string, unknown>;
  };
  const names = new Set<string>();
  for (const path of Object.keys(lock.packages)) {
    const at = path.lastIndexOf("node_modules/");
    if (at !== -1 && existsSync(join(site, path)))
      names.add(path.slice(at + "node_modules/".length));
  }
  return [...names].sort();
}

/** The arguments of `docker run` for a site's image: its port on loopback only, its volume, its secrets. */
export function dockerRunArgs(
  name: string,
  image: string,
  port: number,
  volume: string,
  env: Readonly<Record<string, string>>,
): string[] {
  return [
    "run",
    "--detach",
    "--name",
    name,
    "--publish",
    `127.0.0.1:${port}:3000`,
    "--volume",
    `${volume}:/data`,
    ...Object.entries(env).flatMap(([key, value]) => ["--env", `${key}=${value}`]),
    image,
  ];
}

/**
 * `--docker`: the blog site's image, built from its own Dockerfile against the
 * registry (so a Linux host: the build reaches it through the host's network),
 * run with a volume and installed with its sample content; then the container
 * is recreated, as a deploy does, and the content, a picture and the admin's
 * sign-in must still be there. SIGTERM must stop it with exit code 0, and the
 * image must not hold `.env`.
 */
async function testImage(site: string, registry: string): Promise<string[]> {
  const tag = `cms-site-check-${process.pid}`;
  const name = tag;
  const volume = `${tag}-data`;
  const docker = (args: readonly string[]) => run("docker", args, site, process.env);
  const removeAll = async () => {
    await docker(["rm", "--force", name]);
    await docker(["volume", "rm", "--force", volume]);
    await docker(["image", "rm", "--force", tag]);
  };
  if (process.platform !== "linux")
    return [
      "--docker needs Linux: the image's build reaches the registry through the host's network",
    ];
  // The install stage reads the registry from its environment, in this copy of the
  // Dockerfile only: the site's own never names one, and .npmrc never enters the image.
  const dockerfile = join(site, "Dockerfile");
  const own = readFileSync(dockerfile, "utf8");
  if (!own.includes("WORKDIR /site\n")) return ["the site's Dockerfile has no WORKDIR /site"];
  writeFileSync(
    dockerfile,
    own.replace(
      "WORKDIR /site\n",
      `WORKDIR /site\nENV npm_config_registry=${registry} pnpm_config_registry=${registry}\n`,
    ),
  );
  try {
    const built = await docker(["build", "--network", "host", "--tag", tag, "."]);
    if (built.status !== 0) return [`the blog site's image did not build:\n${built.output}`];
    const inside = await docker(["run", "--rm", "--entrypoint", "ls", tag, "-a", "/site"]);
    if (inside.output.split(/\s+/).includes(".env")) return ["the site's image holds .env"];

    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    const env = {
      CMS_BASE_URL: base,
      CMS_AUTH_SECRET: randomBytes(32).toString("base64url"),
      CMS_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    };
    const logs = async () => (await docker(["logs", name])).output;
    const start = async (): Promise<string | null> => {
      const started = await docker(dockerRunArgs(name, tag, port, volume, env));
      if (started.status !== 0) return `the container did not start:\n${started.output}`;
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 500));
        try {
          if ((await fetch(`${base}/api/health`)).ok) return null;
        } catch {}
      }
      return `the container did not answer its health check:\n${await logs()}`;
    };

    const first = await start();
    if (first !== null) return [first];
    const token = setupToken(await logs());
    if (token === null) return [`the container logged no setup token:\n${await logs()}`];
    const admin = { email: "admin@example.com", password: "image-check-password" };
    const installed = await fetch(`${base}/api/install`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({
        token,
        siteName: "Image check",
        locale: "en",
        admin: { name: "Admin", ...admin },
        sampleContent: true,
      }),
    });
    if (installed.status !== 201)
      return [`the image's install answered ${installed.status}: ${await installed.text()}`];
    const cookie = installed.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    let state = "loading";
    for (let i = 0; i < 240 && state === "loading"; i++) {
      await new Promise((r) => setTimeout(r, 250));
      const res = await fetch(`${base}/api/system/sample-content`, { headers: { cookie } });
      state = ((await res.json()) as { status: string }).status;
    }
    if (state !== "loaded") return [`the image's sample content is ${state}, not loaded`];
    const picture = (await (await fetch(`${base}/`)).text()).match(
      /<img[^>]+src="(\/media\/[^"]+)"/,
    )?.[1];
    if (picture === undefined) return ["the image's home page shows no picture"];

    // A deploy: the container goes, another starts on the same volume.
    const stopped = await docker(["stop", name]);
    const exit = (await docker(["inspect", "--format", "{{.State.ExitCode}}", name])).output.trim();
    if (stopped.status !== 0 || exit !== "0")
      return [`SIGTERM stopped the container with exit code ${exit}:\n${await logs()}`];
    await docker(["rm", name]);
    const second = await start();
    if (second !== null) return [`after recreating it: ${second}`];
    const problems: string[] = [];
    if (!(await (await fetch(`${base}/`)).text()).includes("Welcome to your new site"))
      problems.push("after recreating the container, the sample content is gone");
    if (!(await fetch(`${base}${picture}`)).ok)
      problems.push(`after recreating the container, ${picture} is gone`);
    const signIn = await fetch(`${base}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify(admin),
    });
    if (!signIn.ok)
      problems.push(
        `after recreating the container, the admin's sign-in answered ${signIn.status}`,
      );
    if (problems.length === 0) {
      const bytes = Number(
        (await docker(["image", "inspect", "--format", "{{.Size}}", tag])).output.trim(),
      );
      console.log(
        `The blog site's image (${(bytes / 1e6).toFixed(0)} MB) stopped cleanly on SIGTERM and kept its content, a picture and the admin's sign-in when its container was recreated.`,
      );
    }
    return problems;
  } finally {
    await removeAll();
    writeFileSync(dockerfile, own);
  }
}

/** Step 4: a site created with each package manager, as a developer would. */
async function testSites(
  packed: readonly Packed[],
  version: string,
  lockfiles: string,
  image: boolean,
): Promise<{ problems: string[]; sites: SiteReport[] }> {
  return withRegistry(
    packed.map((p) => p.file),
    new Date(Date.now() - 60 * 1000),
    async (registry, env) => {
      const problems: string[] = [];
      const sites: SiteReport[] = [];
      for (const packageManager of ["pnpm", "npm"] as const) {
        const parent = mkdtempSync(join(tmpdir(), `cms-create-${packageManager}-`));
        const site = join(parent, "site");
        const args =
          packageManager === "pnpm"
            ? ["create", `coreleaf@${version}`, "site", "--yes"]
            : ["create", `coreleaf@${version}`, "--", "site", "--yes"];
        const created = await run(packageManager, args, parent, { ...env, INIT_CWD: parent });
        if (created.status !== 0) {
          problems.push(
            `${packageManager} create coreleaf failed (exit code ${created.status}):\n${created.output}`,
          );
          continue;
        }
        if (APPROVAL.test(created.output))
          problems.push(`${packageManager}'s install asked for an approval:\n${created.output}`);
        const file = LOCKFILES[packageManager];
        const shipped = readFileSync(join(lockfiles, file), "utf8");
        const kept = readFileSync(join(site, file), "utf8");
        if (packageManager === "pnpm" ? kept !== shipped : !sameNpmTree(kept, shipped))
          problems.push(`${packageManager}'s install changed the site's ${file}`);
        if (
          packageManager === "pnpm" &&
          readFileSync(join(site, "pnpm-workspace.yaml"), "utf8") !== PNPM_WORKSPACE
        )
          problems.push("pnpm's install changed the site's pnpm-workspace.yaml");
        const installed =
          packageManager === "pnpm"
            ? installedNames(readdirSync(join(site, "node_modules/.pnpm")))
            : npmInstalled(site);
        for (const tool of installed.filter((n) => TOOLS.has(n)))
          problems.push(`a ${packageManager} site installs ${tool}, a development tool`);
        problems.push(...(await serve(site, `a ${packageManager} site`, false)));
        sites.push({
          packageManager,
          names: installed,
          bytes: diskSize(join(site, "node_modules")),
        });

        if (packageManager === "pnpm") {
          // An age the site set itself turns pnpm strict.
          const strict = async (workspace: string) => {
            writeFileSync(join(site, "pnpm-workspace.yaml"), workspace);
            rmSync(join(site, "node_modules"), { recursive: true, force: true });
            return run("pnpm", ["install", "--frozen-lockfile"], site, env);
          };
          if ((await strict(`minimumReleaseAge: 1440\n${PNPM_WORKSPACE}`)).status !== 0)
            problems.push(
              "in strict mode, pnpm refused a CoreLeaf published a minute before, with CoreLeaf excluded",
            );
          const refused = await strict("minimumReleaseAge: 1440\n");
          if (refused.status === 0)
            problems.push(
              "in strict mode, pnpm installed a CoreLeaf published a minute before without the exclusion: the test proves nothing",
            );
          else if (!/minimumReleaseAge/.test(refused.output))
            problems.push(
              `in strict mode, pnpm failed for another reason than the release age:\n${refused.output}`,
            );
        }
        rmSync(parent, { recursive: true, force: true });
      }

      // The blog starter: its theme and sample content, from the tarballs.
      const parent = mkdtempSync(join(tmpdir(), "cms-create-blog-"));
      const created = await run(
        "pnpm",
        ["create", `coreleaf@${version}`, "blog", "--starter", "blog"],
        parent,
        { ...env, INIT_CWD: parent },
      );
      if (created.status !== 0)
        problems.push(`pnpm create coreleaf --starter blog failed:\n${created.output}`);
      else {
        problems.push(
          ...(await serve(join(parent, "blog"), "a blog site", true, "Welcome to your new site")),
        );
        if (image) problems.push(...(await testImage(join(parent, "blog"), registry.url)));
      }
      rmSync(parent, { recursive: true, force: true });
      return { problems, sites };
    },
  );
}
/** The weekly job: a site of each package manager, installed with no lockfile. */
async function testUnlocked(
  packed: readonly Packed[],
  version: string,
  managers: readonly PackageManager[],
  pnpm: string,
): Promise<{ problems: string[]; sites: SiteReport[] }> {
  return withRegistry(
    packed.map((p) => p.file),
    new Date(Date.now() - 3 * DAY),
    async (_registry, env) => {
      const problems: string[] = [];
      const sites: SiteReport[] = [];
      for (const packageManager of managers) {
        const command = packageManager === "pnpm" ? pnpm : "npm";
        const parent = mkdtempSync(join(tmpdir(), `cms-unlocked-${packageManager}-`));
        const site = join(parent, "site");
        const args =
          packageManager === "pnpm"
            ? ["create", `coreleaf@${version}`, "site", "--yes", "--no-install"]
            : ["create", `coreleaf@${version}`, "--", "site", "--yes", "--no-install"];
        const created = await run(command, args, parent, { ...env, INIT_CWD: parent });
        if (created.status !== 0) {
          problems.push(`${packageManager} create coreleaf failed:\n${created.output}`);
          continue;
        }
        rmSync(join(site, LOCKFILES[packageManager]), { force: true });
        const installed = await run(command, ["install"], site, env);
        if (installed.status !== 0) {
          problems.push(
            `a ${packageManager} site without a lockfile did not install:\n${installed.output}`,
          );
          continue;
        }
        if (APPROVAL.test(installed.output))
          problems.push(`${packageManager}'s install asked for an approval:\n${installed.output}`);
        problems.push(...(await serve(site, `a ${packageManager} site without a lockfile`, true)));
        const names =
          packageManager === "pnpm"
            ? installedNames(readdirSync(join(site, "node_modules/.pnpm")))
            : npmInstalled(site);
        sites.push({ packageManager, names, bytes: diskSize(join(site, "node_modules")) });
        rmSync(parent, { recursive: true, force: true });
      }
      return { problems, sites };
    },
  );
}

/** A version as `--published` takes it: exact, never a range or a tag. */
export const EXACT_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** The command that creates a site of `starter` from `create-coreleaf@version`. */
export function createArgs(
  packageManager: PackageManager,
  version: string,
  starter: string,
): string[] {
  const own = [starter, "--yes", "--starter", starter];
  return packageManager === "pnpm"
    ? ["create", `coreleaf@${version}`, ...own]
    : ["create", `coreleaf@${version}`, "--", ...own];
}

/** `--published`: a site of each starter, from npm, with each package manager. */
async function testPublished(
  version: string,
  managers: readonly PackageManager[],
): Promise<{ problems: string[]; summary: string[] }> {
  const npmCache = mkdtempSync(join(tmpdir(), "cms-npm-cache-"));
  const env = installEnv({ url: NPM_REGISTRY }, npmCache);
  const problems: string[] = [];
  const summary: string[] = [];
  try {
    for (const packageManager of managers)
      for (const starter of STARTERS) {
        const label = `a ${starter} site created from npm with ${packageManager}`;
        const parent = mkdtempSync(join(tmpdir(), `cms-published-${packageManager}-`));
        const site = join(parent, starter);
        const created = await run(
          packageManager,
          createArgs(packageManager, version, starter),
          parent,
          { ...env, INIT_CWD: parent },
        );
        if (created.status !== 0) {
          problems.push(`${label}: create coreleaf failed:\n${created.output}`);
          continue;
        }
        const installed = join(site, "node_modules/coreleaf/package.json");
        const got = existsSync(installed)
          ? (JSON.parse(readFileSync(installed, "utf8")) as { version: string }).version
          : "nothing";
        if (got !== version) {
          problems.push(`${label}: it installed coreleaf ${got}, not ${version}`);
          continue;
        }
        const before = problems.length;
        problems.push(
          ...(await serve(
            site,
            label,
            true,
            starter === "blog" ? "Welcome to your new site" : undefined,
          )),
        );
        if (problems.length === before)
          summary.push(
            `A ${starter} site created from npm with ${packageManager} installed coreleaf ${version}; it started, installed and rendered its home page.`,
          );
        rmSync(parent, { recursive: true, force: true });
      }
    summary.push(
      `Tested with pnpm ${await versionOf("pnpm")} and npm ${await versionOf("npm")}, Node ${process.versions.node}.`,
    );
  } finally {
    rmSync(npmCache, { recursive: true, force: true });
  }
  return { problems, summary };
}

/** The site's package.json for a lockfile: its root entry's dependencies. */
export function sitePackageJson(npmLock: string): string {
  const lock = JSON.parse(npmLock) as {
    packages?: Record<string, { dependencies?: Record<string, string> }>;
  };
  const dependencies = lock.packages?.[""]?.dependencies ?? {};
  return `${JSON.stringify({ name: "site", private: true, type: "module", dependencies }, null, 2)}\n`;
}

/**
 * Audits the lockfiles of the last published `create-coreleaf` with pnpm and
 * npm, failing on a high or critical advisory. Nothing published: no problem.
 */
async function auditPublished(): Promise<{ problems: string[]; summary: string[] }> {
  const env = { ...process.env, npm_config_update_notifier: "false" };
  const view = await run(
    "npm",
    [
      "view",
      "create-coreleaf@latest",
      "version",
      "dist.tarball",
      "--json",
      "--registry",
      NPM_REGISTRY,
    ],
    ROOT,
    env,
  );
  if (view.status !== 0) {
    if (/E404/.test(view.output))
      return { problems: [], summary: ["create-coreleaf is not published: no lockfile to audit."] };
    return { problems: [`npm view create-coreleaf failed:\n${view.output}`], summary: [] };
  }
  const { version, "dist.tarball": tarball } = JSON.parse(view.output) as {
    version: string;
    "dist.tarball": string;
  };
  const folder = mkdtempSync(join(tmpdir(), "cms-audit-"));
  try {
    const file = join(folder, "create-coreleaf.tgz");
    writeFileSync(file, Buffer.from(await (await fetch(tarball)).arrayBuffer()));
    execFileSync("tar", ["-xzf", file, "-C", folder, "package/lockfiles"]);
    const lockfiles = join(folder, "package/lockfiles");
    const pkg = sitePackageJson(readFileSync(join(lockfiles, LOCKFILES.npm), "utf8"));
    const problems: string[] = [];
    for (const packageManager of ["pnpm", "npm"] as const) {
      const site = join(folder, packageManager);
      mkdirSync(site);
      writeFileSync(join(site, "package.json"), pkg);
      const lock = LOCKFILES[packageManager];
      writeFileSync(join(site, lock), readFileSync(join(lockfiles, lock)));
      const audited =
        packageManager === "pnpm"
          ? await run("pnpm", ["audit", "--audit-level", "high"], site, env)
          : await run("npm", ["audit", "--package-lock-only", "--audit-level=high"], site, env);
      if (audited.status !== 0)
        problems.push(
          `${packageManager} audit of create-coreleaf@${version}'s ${lock}:\n${audited.output}`,
        );
    }
    return { problems, summary: [`Audited the lockfiles of create-coreleaf@${version}.`] };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const kb = (bytes: number) => `${(bytes / 1024).toFixed(0)} kB`;

/** Asked outside the repository, whose `packageManager` would switch another pnpm to its own. */
const versionOf = async (command: string) =>
  (await run(command, ["--version"], tmpdir(), process.env)).output.trim();

async function main(argv: readonly string[]): Promise<number> {
  const usage =
    "Usage: node scripts/packages.ts <out folder> [--site [--docker] | --unlocked [--managers pnpm,npm]] | --audit | --published <version>";
  const published = argv.indexOf("--published");
  if (published !== -1) {
    const version = argv[published + 1] ?? "";
    if (!EXACT_VERSION.test(version)) {
      console.error(usage);
      return 2;
    }
    const tested = await testPublished(version, ["pnpm", "npm"]);
    return report([`## Sites from npm, ${version}`, "", ...tested.summary], tested.problems);
  }
  if (argv.includes("--audit")) {
    const audit = await auditPublished();
    return report(["## Audit", "", ...audit.summary], audit.problems);
  }
  const site = argv.includes("--site");
  const unlocked = argv.includes("--unlocked");
  const at = argv.indexOf("--managers");
  const managers = (at === -1 ? "pnpm,npm" : (argv[at + 1] ?? "")).split(",");
  if (!managers.every((m): m is PackageManager => m === "pnpm" || m === "npm")) {
    console.error(usage);
    return 2;
  }
  const outArg = argv.find((a, i) => !a.startsWith("--") && argv[i - 1] !== "--managers");
  if (outArg === undefined || (site && unlocked)) {
    console.error(usage);
    return 2;
  }
  const out = resolve(outArg);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  // Step 1: everything but create-coreleaf, which carries the lockfiles.
  const all = publishedPackages();
  const creator = all.find((p) => p.name === "create-coreleaf");
  if (creator === undefined) throw new Error("create-coreleaf is not published");
  const packed = all.filter((p) => p !== creator).map(({ dir }) => pack(dir, out));
  const problems = packed.flatMap((p) => [
    ...tarballProblems(p.manifest, p.paths),
    ...publishableProblems(p.manifest, p.paths),
  ]);
  const summary: string[] = [];

  const lockfiles = join(creator.dir, "lockfiles");
  // The starters ship inside it (ADR 0063): copied from starters/, never kept there.
  const starters = join(creator.dir, "starters");
  rmSync(starters, { recursive: true, force: true });
  cpSync(join(ROOT, "starters"), starters, {
    recursive: true,
    filter: (path) => !/(^|[/\\])(node_modules|\.DS_Store)$/.test(path),
  });
  const shipsStarters = (own: Packed): string[] =>
    STARTERS.filter((name) => !own.paths.includes(`starters/${name}/cms.config.ts`)).map(
      (name) => `create-coreleaf: starters/${name}/cms.config.ts is not in it`,
    );
  if (site && problems.length === 0) {
    const version = packed.find((p) => p.manifest.name === "coreleaf")?.manifest.version;
    if (version === undefined) throw new Error("coreleaf was not packed");
    // Step 2, then 3.
    problems.push(...(await makeLockfiles(packed, version, lockfiles)));
    const own = pack(creator.dir, out);
    packed.push(own);
    problems.push(
      ...tarballProblems(own.manifest, own.paths),
      ...publishableProblems(own.manifest, own.paths),
    );
    for (const file of Object.values(LOCKFILES))
      if (!own.paths.includes(`lockfiles/${file}`))
        problems.push(`create-coreleaf: lockfiles/${file} is not in it`);
    problems.push(...shipsStarters(own));
    for (const file of ["Dockerfile.pnpm", "Dockerfile.npm", "dockerignore"])
      if (!own.paths.includes(`docker/${file}`))
        problems.push(`create-coreleaf: docker/${file} is not in it`);
    // Step 4.
    if (problems.length === 0) {
      const tested = await testSites(packed, version, lockfiles, argv.includes("--docker"));
      problems.push(...tested.problems);
      for (const s of tested.sites)
        summary.push(
          `A site created with ${s.packageManager} installs ${s.names.length} packages, ${mb(s.bytes)} on disk.`,
        );
      summary.push(
        `Tested with pnpm ${await versionOf("pnpm")} and npm ${await versionOf("npm")}, Node ${process.versions.node}.`,
      );
    }
  } else {
    // No lockfiles in it: a weekly site installs without one anyway.
    rmSync(lockfiles, { recursive: true, force: true });
    packed.push(pack(creator.dir, out));
    const own = packed.at(-1) as Packed;
    problems.push(
      ...tarballProblems(own.manifest, own.paths),
      ...publishableProblems(own.manifest, own.paths),
      ...shipsStarters(own),
    );
    if (unlocked && problems.length === 0) {
      const version = own.manifest.version;
      // biome-ignore lint/suspicious/noUndeclaredEnvVars: set by the weekly workflow; Turbo never runs this script.
      const pnpm = process.env["SITE_PNPM"] ?? "pnpm";
      const tested = await testUnlocked(packed, version, managers, pnpm);
      problems.push(...tested.problems);
      for (const s of tested.sites)
        summary.push(
          `A ${s.packageManager} site without a lockfile installed ${s.names.length} packages, ${mb(s.bytes)} on disk; it started, installed and rendered its home page.`,
        );
      summary.push(
        `Tested with pnpm ${await versionOf(pnpm)} and npm ${await versionOf("npm")}, Node ${process.versions.node}.`,
      );
    }
  }

  const rows = packed.map(
    (p) => `| ${p.manifest.name} | ${p.manifest.version} | ${p.paths.length} | ${kb(p.size)} |`,
  );
  return report(
    [
      "## Packages",
      "",
      "| Package | Version | Files | Tarball |",
      "| --- | --- | ---: | ---: |",
      ...rows,
      "",
      ...summary,
    ],
    problems,
  );
}

/** Prints the summary, also to $GITHUB_STEP_SUMMARY, and the problems: the exit code. */
function report(lines: readonly string[], problems: readonly string[]): number {
  const text = `${lines.join("\n")}\n`;
  console.log(text);
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: set by GitHub Actions; Turbo never runs this script.
  const stepSummary = process.env["GITHUB_STEP_SUMMARY"];
  if (stepSummary !== undefined) writeFileSync(stepSummary, text, { flag: "a" });
  if (problems.length > 0) {
    console.error(`Problems:\n${problems.map((p) => `- ${p}`).join("\n")}`);
    return 1;
  }
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
