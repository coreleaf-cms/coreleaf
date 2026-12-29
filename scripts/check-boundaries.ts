// Checks the dependency boundaries that lint rules cannot see (phase 2, Q9; ADR 0022; phase 3, Q1):
// - no admin dependency in the manifest of a server package;
// - a single version of prosemirror-model, of preact, of es-module-lexer and of yauzl in what the
//   shipped workspaces reach in the lockfile: a tooling workspace (`TOOLING_WORKSPACES`, the docs)
//   may reach others, and nothing that ships may depend on one;
// - @coreleaf/render depends on and imports only @coreleaf/schema, preact and liquidjs, the theme
//   engine (ADR 0058), with one copy of liquidjs in the lockfile;
// - no server package imports commander, which liquidjs installs for its command line only;
// - nodemailer, one copy: only the server depends on it, and imports only its mailer and its SMTP
//   transport, never its index, which loads every transport (ADR 0059);
// - no `dangerouslySetInnerHTML` in the render nor in themes, through h() too (Biome sees only JSX).
//   The render writes the text of two script elements as strings, each escaped in one audited
//   function, because Preact would escape their quotes: the import map (`importMapText`) and
//   plugins' JSON-LD (`jsonLdText`, ADR 0038), a data block that never runs;
// - a bundled plugin imports only the public API (`@coreleaf/plugin-kit`), preact and zod (the
//   names an uploaded plugin shares with the server), and no package of the core depends on one
//   (ADR 0045); the server only ships them. Its browser code (`src/client/`) may also import
//   what its build bundles into its islands, listed here: Leaflet for the map (phase 4 step 5c).
//   Its admin code (`src/admin/`) imports only what the admin's import map shares: React,
//   ReactDOM and @coreleaf/admin-ui (ADR 0037), never the server's names;
// - a single version of leaflet, bundled only by the map plugin's island;
// - a test fixture (`fixtures/*`, phase 4 task 6) is private, imports what an upload may (its
//   browser code only preact), and no package depends on one: it reaches a site only as a zip.
// Run by `pnpm lint`; tested by `scripts/check-boundaries.test.ts`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SERVER_PACKAGES = [
  "packages/schema",
  "packages/db",
  "packages/core",
  "packages/sdk",
  "packages/plugin-kit",
  "packages/render",
  "apps/server",
];

const ADMIN_DEPENDENCY = [
  /^react(-dom)?$/,
  /^vite$/,
  /^@vitejs\//,
  /^tailwindcss$/,
  /^@tailwindcss\//,
  /^radix-ui$/,
  /^@radix-ui\//,
  /^@tiptap\//,
  /^@tanstack\//,
  /^lucide-react$/,
  /^class-variance-authority$/,
  /^clsx$/,
  /^tailwind-merge$/,
  /^@types\/react(-dom)?$/,
  /^@coreleaf\/(admin|admin-ui|editor)$/,
];

// The server ships the admin's build as static files (ADR 0018); Biome still refuses imports of its code.
const ALLOWED: Readonly<Record<string, readonly string[]>> = { "apps/server": ["@coreleaf/admin"] };

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

/** Packages that must have one version in the lockfile, and why. */
const SINGLE_COPY: Readonly<Record<string, string>> = {
  "prosemirror-model": "the editor and the server must share one (ADR 0022)",
  preact: "the render, themes and islands must share one runtime (ADR 0005)",
  "es-module-lexer":
    "`cms check` parses third parties' files with it: one audited copy (phase 4 step 2e)",
  yauzl: "uploads are unzipped with it before any code runs: one audited copy (ADR 0044)",
  leaflet: "the map plugin bundles it in its island: one audited copy (phase 4 step 5c)",
  liquidjs: "themes are rendered with it: one audited copy (ADR 0058)",
  nodemailer: "the site's mail goes through it, with its credentials: one audited copy (ADR 0059)",
};

/** What @coreleaf/render may depend on and import (phase 3, Q1; ADR 0058). */
const RENDER_ALLOWED = [
  /^@coreleaf\/schema(\/manifests)?$/,
  /^preact(\/|$)/,
  /^preact-render-to-string(\/|$)/,
  /^liquidjs$/,
];
const RENDER_ALLOWED_TEXT = "only @coreleaf/schema, preact and liquidjs are allowed";

/** Installed with liquidjs for its command line, never imported by the core (ADR 0058). */
const NEVER_IMPORTED = ["commander"];
const RENDER_DIR = "packages/render";

type Manifest = Partial<Record<string, Record<string, string>>>;

function readManifest(root: string, dir: string): Manifest {
  return JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8"));
}

function adminDependencies(root: string): string[] {
  const problems: string[] = [];
  for (const dir of SERVER_PACKAGES) {
    if (!existsSync(join(root, dir, "package.json"))) continue;
    const manifest = readManifest(root, dir);
    for (const field of DEPENDENCY_FIELDS) {
      for (const name of Object.keys(manifest[field] ?? {})) {
        if (ALLOWED[dir]?.includes(name)) continue;
        if (ADMIN_DEPENDENCY.some((pattern) => pattern.test(name))) {
          problems.push(`${dir}/package.json: ${field} has "${name}", an admin dependency`);
        }
      }
    }
  }
  return problems;
}

/**
 * Workspaces that only build tools for people, never shipped nor imported by
 * what ships: what they alone reach is left out of the single-copy rules, and
 * nothing else may depend on them. Adding one is a decision recorded in an
 * ADR (ADR 0050: `apps/docs`, the documentation's Astro).
 */
export const TOOLING_WORKSPACES: readonly string[] = ["apps/docs"];

interface LockGraph {
  /** A workspace's path, and what it depends on: snapshot keys, or `workspace:<path>`. */
  readonly importers: Map<string, string[]>;
  /** A snapshot's key (`name@version(peers)`), and the snapshot keys it depends on. */
  readonly snapshots: Map<string, string[]>;
}

const WORKSPACE = "workspace:";
const unquote = (text: string) => text.trim().replace(/^'(.*)'$/, "$1");

/** The lines of a top-level section of the lockfile's last document (pnpm 12 writes two). */
function section(lockfile: string, name: string): string[] {
  const start = lockfile.lastIndexOf(`\n${name}:\n`);
  if (start === -1) return [];
  const lines = lockfile.slice(start + name.length + 3).split("\n");
  const end = lines.findIndex((line) => /^\S/.test(line));
  return end === -1 ? lines : lines.slice(0, end);
}

/** Where `link:<relative>` of a workspace points, as a workspace path. */
function linked(from: string, target: string): string {
  const parts = from === "." ? [] : from.split("/");
  for (const part of target.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }
  return parts.length === 0 ? "." : parts.join("/");
}

/** The dependency graph of a pnpm 9 lockfile: its workspaces and its snapshots. */
export function lockGraph(lockfile: string): LockGraph {
  const importers = new Map<string, string[]>();
  let importer: string | undefined;
  let inDependencies = false;
  let dependency: string | undefined;
  for (const line of section(lockfile, "importers")) {
    const top = /^ {2}(\S.*):$/.exec(line);
    if (top?.[1] !== undefined) {
      importer = unquote(top[1]);
      importers.set(importer, []);
      continue;
    }
    const field = /^ {4}(\w+):/.exec(line);
    if (field?.[1] !== undefined) {
      inDependencies = /^(dependencies|devDependencies|optionalDependencies)$/.test(field[1]);
      continue;
    }
    const name = /^ {6}(\S.*):$/.exec(line);
    if (name?.[1] !== undefined) {
      dependency = unquote(name[1]);
      continue;
    }
    const version = /^ {8}version: (.+)$/.exec(line);
    if (version?.[1] === undefined || !inDependencies) continue;
    if (importer === undefined || dependency === undefined) continue;
    const value = unquote(version[1]);
    importers
      .get(importer)
      ?.push(
        value.startsWith("link:")
          ? `${WORKSPACE}${linked(importer, value.slice(5))}`
          : `${dependency}@${value}`,
      );
  }
  const snapshots = new Map<string, string[]>();
  let snapshot: string | undefined;
  for (const line of section(lockfile, "snapshots")) {
    const top = /^ {2}(\S.*):(?: \{\})?$/.exec(line);
    if (top?.[1] !== undefined) {
      snapshot = unquote(top[1]);
      snapshots.set(snapshot, []);
      continue;
    }
    const field = /^ {4}(\w+):/.exec(line);
    if (field?.[1] !== undefined) {
      inDependencies = /^(dependencies|optionalDependencies)$/.test(field[1]);
      continue;
    }
    const edge = /^ {6}(\S.*?): (.+)$/.exec(line);
    if (edge?.[1] === undefined || edge[2] === undefined || !inDependencies) continue;
    if (snapshot === undefined) continue;
    snapshots.get(snapshot)?.push(`${unquote(edge[1])}@${unquote(edge[2])}`);
  }
  return { importers, snapshots };
}

/** A snapshot key's package name and version: `@a/b@1.0.0(peer@2)` is `@a/b` and `1.0.0`. */
function packageOf(key: string): { name: string; version: string } {
  const at = key.indexOf("@", 1);
  return { name: key.slice(0, at), version: key.slice(at + 1).split("(")[0] ?? "" };
}

/**
 * Problems of the lockfile: a package of `SINGLE_COPY` in more than one
 * version among what the shipped workspaces reach (everything but
 * `TOOLING_WORKSPACES`), and a shipped workspace that depends on a tooling
 * one, directly or through another workspace.
 */
export function lockfileProblems(
  lockfile: string,
  tooling: readonly string[] = TOOLING_WORKSPACES,
): string[] {
  const { importers, snapshots } = lockGraph(lockfile);
  const problems: string[] = [];
  const reached = new Set<string>();
  for (const start of importers.keys()) {
    if (tooling.includes(start)) continue;
    const seen = new Set<string>([`${WORKSPACE}${start}`]);
    const queue = [...(importers.get(start) ?? [])];
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      if (seen.has(next)) continue;
      seen.add(next);
      if (next.startsWith(WORKSPACE)) {
        const path = next.slice(WORKSPACE.length);
        if (tooling.includes(path)) {
          problems.push(
            `${start} depends on ${path}, a tooling workspace: nothing that ships may depend on one`,
          );
          continue;
        }
        queue.push(...(importers.get(path) ?? []));
        continue;
      }
      reached.add(next);
      queue.push(...(snapshots.get(next) ?? []));
    }
  }
  for (const [name, reason] of Object.entries(SINGLE_COPY)) {
    const versions = new Set(
      [...reached].map(packageOf).flatMap((one) => (one.name === name ? [one.version] : [])),
    );
    if (versions.size > 1) {
      problems.push(
        `pnpm-lock.yaml has ${versions.size} versions of ${name} (${[...versions].sort().join(", ")}); ${reason}`,
      );
    }
  }
  return problems;
}

/** Bare specifiers imported or re-exported by a source file. */
export function importsOf(source: string): string[] {
  const specifiers = source.matchAll(
    /(?:^|\s)(?:import|export)\s[^;]*?from\s+["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|^\s*import\s+["']([^"']+)["']/gm,
  );
  return [...specifiers]
    .map((match) => match[1] ?? match[2] ?? match[3] ?? "")
    .filter((name) => !name.startsWith("./") && !name.startsWith("../"));
}

function renderProblems(root: string): string[] {
  if (!existsSync(join(root, RENDER_DIR, "package.json"))) return [];
  const allowed = (name: string) => RENDER_ALLOWED.some((pattern) => pattern.test(name));
  const manifest = readManifest(root, RENDER_DIR);
  const problems = Object.keys(manifest["dependencies"] ?? {})
    .filter((name) => !allowed(name))
    .map(
      (name) => `${RENDER_DIR}/package.json: dependencies has "${name}"; ${RENDER_ALLOWED_TEXT}`,
    );
  const src = join(root, RENDER_DIR, "src");
  if (!existsSync(src)) return problems;
  for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    for (const name of importsOf(readFileSync(join(src, file), "utf8"))) {
      if (!allowed(name)) {
        problems.push(`${RENDER_DIR}/src/${file} imports "${name}"; ${RENDER_ALLOWED_TEXT}`);
      }
    }
  }
  return problems;
}

const foldersIn = (root: string, parent: string): string[] =>
  existsSync(join(root, parent))
    ? readdirSync(join(root, parent)).map((name) => `${parent}/${name}`)
    : [];

/** Source directories that never insert raw HTML (phase 3, addition 15), bundled plugins too. */
function rawHtmlDirs(root: string): string[] {
  const own = [
    ...foldersIn(root, "themes"),
    ...foldersIn(root, "plugins"),
    ...foldersIn(root, "fixtures"),
  ].map((dir) => `${dir}/src`);
  return [`${RENDER_DIR}/src`, ...own].filter((dir) => existsSync(join(root, dir)));
}

/** What a bundled plugin's code may import (ADR 0045): the public API, preact and zod. */
const PLUGIN_ALLOWED = [/^@coreleaf\/plugin-kit$/, /^preact(\/|$)/, /^zod$/];

/** What a bundled plugin's admin code (`src/admin/`) may import (ADR 0037): the shared names. */
const PLUGIN_ADMIN_ALLOWED = [/^react(\/jsx-runtime)?$/, /^react-dom$/, /^@coreleaf\/admin-ui$/];

/** What a bundled plugin's browser code (`src/client/`) bundles into its islands, by plugin. */
const PLUGIN_CLIENT_BUNDLED: Readonly<Record<string, readonly RegExp[]>> = {
  "plugins/map": [/^leaflet(\/|$)/],
};

function bundledPluginProblems(root: string): string[] {
  const problems: string[] = [];
  const plugins = foldersIn(root, "plugins").filter((dir) =>
    existsSync(join(root, dir, "package.json")),
  );
  const names = new Set(
    plugins.map((dir) =>
      String((readManifest(root, dir) as Record<string, unknown>)["name"] ?? ""),
    ),
  );
  for (const dir of plugins) {
    const src = join(root, dir, "src");
    if (!existsSync(src)) continue;
    for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
      const area = file.split(/[\\/]/)[0];
      const client = area === "client";
      const bundled = client ? (PLUGIN_CLIENT_BUNDLED[dir] ?? []) : [];
      if (area === "admin") {
        for (const name of importsOf(readFileSync(join(src, file), "utf8"))) {
          if (PLUGIN_ADMIN_ALLOWED.some((pattern) => pattern.test(name))) continue;
          problems.push(
            `${dir}/src/${file} imports "${name}"; a bundled plugin's admin code imports only react, react/jsx-runtime, react-dom and @coreleaf/admin-ui (ADR 0037)`,
          );
        }
        continue;
      }
      for (const name of importsOf(readFileSync(join(src, file), "utf8"))) {
        if (PLUGIN_ALLOWED.some((pattern) => pattern.test(name))) continue;
        if (bundled.some((pattern) => pattern.test(name))) continue;
        problems.push(
          `${dir}/src/${file} imports "${name}"; a bundled plugin uses only @coreleaf/plugin-kit, preact and zod${client ? ", and what its islands bundle" : ""}`,
        );
      }
    }
  }
  // The core never depends on a plugin; the server ships them, and nothing else may.
  for (const dir of SERVER_PACKAGES.filter((dir) => dir !== "apps/server")) {
    if (!existsSync(join(root, dir, "package.json"))) continue;
    const manifest = readManifest(root, dir);
    for (const field of DEPENDENCY_FIELDS) {
      for (const name of Object.keys(manifest[field] ?? {})) {
        if (names.has(name)) {
          problems.push(
            `${dir}/package.json: ${field} has "${name}"; the core never depends on a plugin`,
          );
        }
      }
    }
  }
  return problems;
}

/** Where the workspace's packages are, as `pnpm-workspace.yaml` lists them. */
const WORKSPACE_PARENTS = ["apps", "packages", "themes", "plugins", "fixtures"];

/**
 * Test fixtures (phase 4 task 6): plugins uploaded as zips in the end-to-end
 * tests. Inside the workspace they could import a package of the core and
 * still run here; an upload could not. So: what an uploaded plugin's server
 * code shares with the server, its browser code only preact, private, and no
 * package depends on one. The real barrier is `cli check --upload` on the zip.
 */
function fixtureProblems(root: string): string[] {
  const problems: string[] = [];
  const fixtures = foldersIn(root, "fixtures").filter((dir) =>
    existsSync(join(root, dir, "package.json")),
  );
  const names = new Map<string, string>();
  for (const dir of fixtures) {
    const manifest = readManifest(root, dir) as Record<string, unknown>;
    names.set(String(manifest["name"] ?? ""), dir);
    if (manifest["private"] !== true) {
      problems.push(`${dir}/package.json is not private; a test fixture is never published`);
    }
    const src = join(root, dir, "src");
    if (!existsSync(src)) continue;
    for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
      const client = file.split(/[\\/]/)[0] === "client";
      const allowed = client ? [/^preact(\/|$)/] : PLUGIN_ALLOWED;
      for (const name of importsOf(readFileSync(join(src, file), "utf8"))) {
        if (allowed.some((pattern) => pattern.test(name))) continue;
        problems.push(
          `${dir}/src/${file} imports "${name}"; a test fixture imports what an upload may: ${client ? "its browser code, preact" : "@coreleaf/plugin-kit, preact and zod"}`,
        );
      }
    }
  }
  for (const dir of WORKSPACE_PARENTS.flatMap((parent) => foldersIn(root, parent))) {
    if (!existsSync(join(root, dir, "package.json"))) continue;
    const manifest = readManifest(root, dir);
    for (const field of DEPENDENCY_FIELDS) {
      for (const name of Object.keys(manifest[field] ?? {})) {
        if (names.has(name)) {
          problems.push(
            `${dir}/package.json: ${field} has "${name}"; no package depends on a test fixture`,
          );
        }
      }
    }
  }
  return problems;
}

function rawHtmlProblems(root: string): string[] {
  return rawHtmlDirs(root).flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
      .filter((file) => /\.(ts|tsx)$/.test(file) && !/\.test\.tsx?$/.test(file))
      .filter((file) =>
        readFileSync(join(root, dir, file), "utf8").includes("dangerouslySetInnerHTML"),
      )
      .map(
        (file) =>
          `${dir}/${file} uses dangerouslySetInnerHTML; rich text and themes never insert raw HTML`,
      ),
  );
}

/**
 * The core never names a bundled plugin's slugs (ADR 0046): what depended on
 * `pages`, `posts`, `categories` or `tags` depends on roles the definitions
 * declare. Only these files may, each for its reason.
 */
const PLUGIN_SLUG_DIRS = ["packages/core/src", "packages/render/src", "apps/server/src"];
export const PLUGIN_SLUG_ALLOWED: Readonly<Record<string, string>> = {
  "packages/core/src/built-ins.ts":
    "the definitions the bundled plugins adopt, and the posts.permalink they migrate",
  "packages/core/src/package-check.ts": "it names the template targets renamed with the roles",
};
const PLUGIN_SLUG = /(["'])(posts|pages|categories|tags)\1/g;
/** Tests, their data, and the seeds of the end to end sites. */
const TEST_ONLY =
  /(\.test\.tsx?|\.test-data\.ts|(^|\/)test-helpers\.ts)$|(^|\/)(e2e-[^/]*|testing\/.*)$/;

/** `source` with its comments blanked, every offset and line kept. */
export function withoutComments(source: string): string {
  const blank = (text: string) => text.replace(/[^\n]/g, " ");
  return source
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(
      /(^|[^:\\])(\/\/[^\n]*)/gm,
      (_, before: string, comment: string) => before + blank(comment),
    );
}

function pluginSlugProblems(root: string): string[] {
  const problems: string[] = [];
  for (const dir of PLUGIN_SLUG_DIRS) {
    if (!existsSync(join(root, dir))) continue;
    for (const file of readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })) {
      const path = `${dir}/${file}`;
      if (!/\.tsx?$/.test(file) || TEST_ONLY.test(file) || path in PLUGIN_SLUG_ALLOWED) continue;
      const source = withoutComments(readFileSync(join(root, path), "utf8"));
      for (const match of source.matchAll(PLUGIN_SLUG)) {
        const line = source.slice(0, match.index).split("\n").length;
        problems.push(
          `${path}:${line} names "${match[2]}", a slug of a bundled plugin; depend on a role the definition declares (ADR 0046)`,
        );
      }
    }
  }
  return problems;
}

/** A server package's sources that import a name only a tool's command line needs. */
function neverImportedProblems(root: string): string[] {
  const problems: string[] = [];
  for (const dir of SERVER_PACKAGES) {
    const src = join(root, dir, "src");
    if (!existsSync(src)) continue;
    for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file)) continue;
      for (const name of importsOf(readFileSync(join(src, file), "utf8"))) {
        if (NEVER_IMPORTED.includes(name)) {
          problems.push(
            `${dir}/src/${file} imports "${name}", which liquidjs installs for its command line only`,
          );
        }
      }
    }
  }
  return problems;
}

/** The one package that sends mail, and what of nodemailer it may import (ADR 0059). */
const MAIL_PACKAGE = "apps/server";
const MAIL_IMPORTS = ["nodemailer/lib/mailer", "nodemailer/lib/smtp-transport"];
const isNodemailer = (name: string) => name === "nodemailer" || name.startsWith("nodemailer/");

/** nodemailer outside the server, or more of it than the mailer and the SMTP transport. */
function mailProblems(root: string): string[] {
  const problems: string[] = [];
  for (const dir of SERVER_PACKAGES) {
    if (!existsSync(join(root, dir, "package.json"))) continue;
    const manifest = readManifest(root, dir);
    if (dir !== MAIL_PACKAGE) {
      for (const field of DEPENDENCY_FIELDS) {
        if (manifest[field]?.["nodemailer"] !== undefined) {
          problems.push(
            `${dir}/package.json: ${field} has "nodemailer"; only ${MAIL_PACKAGE} sends mail (ADR 0059)`,
          );
        }
      }
    }
    const src = join(root, dir, "src");
    if (!existsSync(src)) continue;
    for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file)) continue;
      for (const name of importsOf(readFileSync(join(src, file), "utf8"))) {
        if (!isNodemailer(name)) continue;
        if (dir !== MAIL_PACKAGE) {
          problems.push(
            `${dir}/src/${file} imports "${name}"; only ${MAIL_PACKAGE} sends mail (ADR 0059)`,
          );
        } else if (!MAIL_IMPORTS.includes(name)) {
          problems.push(
            `${dir}/src/${file} imports "${name}"; import only ${MAIL_IMPORTS.join(" and ")} (ADR 0059)`,
          );
        }
      }
    }
  }
  return problems;
}

/** Every boundary problem of the repository at `root`. */
export function checkBoundaries(root: string): string[] {
  return [
    ...adminDependencies(root),
    ...lockfileProblems(readFileSync(join(root, "pnpm-lock.yaml"), "utf8")),
    ...renderProblems(root),
    ...neverImportedProblems(root),
    ...mailProblems(root),
    ...rawHtmlProblems(root),
    ...bundledPluginProblems(root),
    ...fixtureProblems(root),
    ...pluginSlugProblems(root),
  ];
}

if (import.meta.main) {
  const problems = checkBoundaries(join(import.meta.dirname, ".."));
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
  console.log("Dependency boundaries: OK");
}
