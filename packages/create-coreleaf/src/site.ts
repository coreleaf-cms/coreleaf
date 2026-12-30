// The files of a new site's folder (ADR 0061): what `create-coreleaf` writes
// before it installs. The CMS itself is a dependency, never copied in.
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The starters `create-coreleaf` knows (ADR 0063), each a folder in `starters/`. */
export const STARTERS = ["blank", "blog"] as const;
export type Starter = (typeof STARTERS)[number];

/**
 * Where the starters are: the repository's `starters/` when this runs from
 * the monorepo, or the copy packed into `create-coreleaf` (scripts/packages.ts).
 */
export function startersDir(): string {
  const repo = new URL("../../../", import.meta.url);
  if (
    existsSync(new URL("packages/create-coreleaf/package.json", repo)) &&
    existsSync(new URL("starters/blank/cms.config.ts", repo))
  ) {
    return fileURLToPath(new URL("starters", repo));
  }
  return fileURLToPath(new URL("../starters", import.meta.url));
}

/** What of a starter's folder is not the site's: its sample content goes in `content/`, by variant. */
const NOT_COPIED = new Set(["content", "source"]);

/** The variant of a starter's sample content a site gets (ADR 0063): each starter has one now. */
export const CONTENT_VARIANT = "default";

/**
 * Copies a starter into the site: its `cms.config.ts`, its theme and the rest,
 * and its sample content's variant into `content/`, which the installer offers
 * to load. Returns the paths written, relative to the site.
 */
function copyStarter(from: string, dir: string): string[] {
  const written: string[] = [];
  for (const entry of readdirSync(from)) {
    if (NOT_COPIED.has(entry) || entry.startsWith(".")) continue;
    cpSync(join(from, entry), join(dir, entry), { recursive: true });
    written.push(entry);
  }
  const content = join(from, "content", CONTENT_VARIANT);
  if (existsSync(content)) {
    cpSync(content, join(dir, "content"), { recursive: true });
    written.push("content");
  }
  return written;
}

export type PackageManager = "pnpm" | "npm";

export interface SiteOptions {
  /** The site's folder, absolute. */
  readonly dir: string;
  /** The site's name, for its `package.json` and README. */
  readonly name: string;
  readonly starter: Starter;
  /** Where the starters are; default `startersDir()`. */
  readonly startersDir?: string;
  readonly packageManager: PackageManager;
  /** The CMS's version, which is `create-coreleaf`'s own (one version for all). */
  readonly version: string;
  /** The Node versions the CMS runs on, its `engines.node`. */
  readonly nodeRange: string;
  /**
   * The lockfile made for this version before it was published, for this
   * package manager (ADR 0062), or null when there is none: run from the
   * monorepo, `create-coreleaf` has none, and the install resolves anew.
   */
  readonly lockfile: string | null;
}

/** Each package manager's lockfile, in the site and in `create-coreleaf`'s `lockfiles/`. */
export const LOCKFILES: Readonly<Record<PackageManager, string>> = {
  pnpm: "pnpm-lock.yaml",
  npm: "package-lock.json",
};

/**
 * A pnpm site's settings. pnpm holds back a version younger than a day, and
 * checks every entry of the lockfile again: without these exclusions, a site
 * created the day of a release would install the previous one, or, with an
 * age of its own (strict), fail. The age itself is never set here.
 */
export const PNPM_WORKSPACE = `# pnpm's settings for this site. CoreLeaf is excluded from the release age, so a
# site created the day of a release installs it: its lockfile holds no other
# package younger than a day. Do not set minimumReleaseAge here without keeping
# these exclusions.
minimumReleaseAgeExclude:
  - coreleaf
  - create-coreleaf
  - "@coreleaf/*"
`;

/** The lockfile as the site holds it: npm's names the project, pnpm's does not. */
export function siteLockfile(packageManager: PackageManager, text: string, name: string): string {
  if (packageManager === "pnpm") return text;
  const lock = JSON.parse(text) as { name?: string; packages?: Record<string, { name?: string }> };
  lock.name = name;
  const root = lock.packages?.[""];
  if (root !== undefined) root.name = name;
  return `${JSON.stringify(lock, null, 2)}\n`;
}

/** Why the folder cannot be the new site's, or null when it can: it must be new or empty. */
export function folderProblem(dir: string): string | null {
  if (!existsSync(dir)) return null;
  const entries = readdirSync(dir);
  if (entries.length === 0) return null;
  return `${dir} is not empty (${entries.length} ${entries.length === 1 ? "entry" : "entries"}): create the site in a new folder. Nothing was written.`;
}

/**
 * Why the package manager that ran `create-coreleaf` cannot make the site, or
 * null when it can: Yarn and Bun are not supported in the alpha (ADR 0062).
 */
export function runnerProblem(env: Readonly<Record<string, string | undefined>>): string | null {
  const agent = env["npm_config_user_agent"] ?? "";
  const runner = agent.startsWith("yarn/") ? "Yarn" : agent.startsWith("bun/") ? "Bun" : null;
  if (runner === null) return null;
  return `${runner} is not supported yet: create the site with pnpm or npm, as \`pnpm create coreleaf\` or \`npm create coreleaf\`. Nothing was written.`;
}

/**
 * What to say on Windows, where the alpha runs only through WSL2; null on any
 * other system. It is advice: the site is still written.
 */
export function platformNote(platform: string): string | null {
  if (platform !== "win32") return null;
  return "CoreLeaf's alpha does not support Windows itself: create and run the site inside WSL2 (https://learn.microsoft.com/windows/wsl/install), in a folder of its Linux file system.";
}

/** The package manager that ran `create-coreleaf`, from what it says about itself. */
export function packageManagerOf(
  env: Readonly<Record<string, string | undefined>>,
): PackageManager {
  return env["npm_config_user_agent"]?.startsWith("pnpm/") === true ? "pnpm" : "npm";
}

/** A folder's name as a package name: lowercase letters, digits and dashes. */
export function packageNameOf(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "coreleaf-site" : slug.slice(0, 214);
}

/** The command that runs a `package.json` script with this package manager. */
export function runScript(packageManager: PackageManager, script: string): string {
  return packageManager === "pnpm" ? `pnpm ${script}` : `npm run ${script}`;
}

/**
 * The site's two secrets, each 32 random bytes. \`CMS_AUTH_SECRET\` signs the
 * sessions; \`CMS_ENCRYPTION_KEY\` encrypts the secrets typed in the admin, and
 * backups never hold it.
 */
function env(): string {
  return `# The site's secrets: never commit this file, and keep a copy of
# CMS_ENCRYPTION_KEY somewhere safe. Backups do not hold it, and without it the
# secrets typed in the admin (SMTP, API keys) cannot be read.
CMS_AUTH_SECRET=${randomBytes(32).toString("base64url")}
CMS_ENCRYPTION_KEY=${randomBytes(32).toString("base64")}
`;
}

/**
 * The variables of `.env`, without their values, for git (ADR 0062): whoever
 * clones the site copies it to `.env` and generates the two secrets.
 */
export const ENV_EXAMPLE = `# Copy to .env and fill in, for a clone of the site: .env is never committed.

# Signs the sessions; a new one signs everyone out. Generate one with:
#   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
CMS_AUTH_SECRET=

# Encrypts the secrets typed in the admin. Use the site's own key, from a safe
# copy: a new one cannot read the secrets the site already has. A new site
# generates one with:
#   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
CMS_ENCRYPTION_KEY=
`;

const GITIGNORE = `# The site's secrets and data. config/, the exported configuration, is meant
# for git: it is not listed here.
.env
data/
node_modules/
`;

function packageJson(options: SiteOptions): string {
  return `${JSON.stringify(
    {
      name: packageNameOf(options.name),
      private: true,
      type: "module",
      engines: { node: options.nodeRange },
      scripts: { dev: "cms dev", start: "cms start", check: "cms check" },
      dependencies: { coreleaf: options.version },
    },
    null,
    2,
  )}\n`;
}

function readme(options: SiteOptions): string {
  const dev = runScript(options.packageManager, "dev");
  return `# ${options.name}

A CoreLeaf site.

- \`${dev}\` starts it in development. The first time, open
  http://localhost:3000/admin/ to create the administrator.
- \`${runScript(options.packageManager, "start")}\` starts it in production.
- \`${runScript(options.packageManager, "check")}\` checks a theme or a plugin before uploading it.

\`cms.config.ts\` holds what is defined in code; \`.env\` the site's secrets;
\`data/\` its database and uploads; \`config/\`, once exported, its settings for git.

The themes in \`themes/\` are yours: edit them, and CoreLeaf never updates
them. The site starts with the one \`cms.config.ts\` names in \`defaultTheme\`;
**Appearance** in the admin also offers the base theme, which is updated with
CoreLeaf.
`;
}

/** The published docs (ADR 0050). */
const DOCS = "https://coreleaf-cms.github.io/coreleaf";

/**
 * AGENTS.md's reference parts, the commands and the Liquid data, generated
 * with the docs' reference (\`pnpm --filter @coreleaf/docs reference\`).
 */
function agentsReference(): string {
  return readFileSync(new URL("../agents-reference.md", import.meta.url), "utf8");
}

/**
 * The site's Docker files (ADR 0062): a `Dockerfile` for its package manager
 * and a `.dockerignore`, read from \`docker/\`, which ships in the package. The
 * deployment guide shows the same files, for a site made before them.
 */
export function dockerFiles(packageManager: PackageManager): [string, string][] {
  const read = (name: string) =>
    readFileSync(new URL(`../docker/${name}`, import.meta.url), "utf8");
  return [
    ["Dockerfile", read(`Dockerfile.${packageManager}`)],
    [".dockerignore", read("dockerignore")],
  ];
}

function agents(options: SiteOptions): string {
  return `# AGENTS.md

This folder is a CoreLeaf site. CoreLeaf is a dependency (\`coreleaf\` in
\`package.json\`): never edit it in \`node_modules\`.

## The folder

- \`cms.config.ts\`: collections, plugins, themes and settings defined in code.
- \`themes/\`: the site's own themes, in Liquid. They are the user's: CoreLeaf never updates them.
- \`content/\` (some starters): the sample content the installer offers to load once.
- \`.env\`: the site's secrets. Never print nor commit it; \`.env.example\` lists its variables without values, for git.
- \`data/\`: the database and the uploads. Never edit them by hand.
- \`config/\`: the exported settings, meant for git.

## Commands

- \`${runScript(options.packageManager, "dev")}\`: the server in development; a theme reloads on save.
- \`${runScript(options.packageManager, "check")} <folder or zip>\`: checks a theme or a plugin. Run it after every change to one.

## Themes and plugins

- A theme is a folder of Liquid templates with a \`theme.json\`, listed in
  \`cms.config.ts\`: [Your first theme](${DOCS}/themes/first-theme/).
  Colors, spacing and fonts are the theme's tokens, which the admin can change:
  use \`var(--color-*)\`, \`var(--space-*)\` and \`var(--font-*)\` in its CSS.
- A plugin adds collections, blocks, hooks and admin pages, with the
  permissions it declares: [Your first plugin](${DOCS}/plugins/first-plugin/).
- Run \`${runScript(options.packageManager, "check")}\` on a theme or a plugin after each change, and fix what it says.

${agentsReference()}`;
}

/** Writes the site's folder, and returns the files written, relative to it. */
export function writeSite(options: SiteOptions): string[] {
  mkdirSync(options.dir, { recursive: true });
  const copied = copyStarter(
    join(options.startersDir ?? startersDir(), options.starter),
    options.dir,
  );
  const files: [string, string][] = [
    [".env", env()],
    [".env.example", ENV_EXAMPLE],
    [".gitignore", GITIGNORE],
    ["package.json", packageJson(options)],
    ["README.md", readme(options)],
    ["AGENTS.md", agents(options)],
    ...dockerFiles(options.packageManager),
  ];
  if (options.packageManager === "pnpm") files.push(["pnpm-workspace.yaml", PNPM_WORKSPACE]);
  if (options.lockfile !== null)
    files.push([
      LOCKFILES[options.packageManager],
      siteLockfile(options.packageManager, options.lockfile, packageNameOf(options.name)),
    ]);
  for (const [file, content] of files) {
    const path = join(options.dir, file);
    writeFileSync(path, content, file === ".env" ? { mode: 0o600 } : {});
    // A umask cannot widen it, but a file system may ignore the mode: set it again.
    if (file === ".env") chmodSync(path, 0o600);
  }
  return [...copied, ...files.map(([file]) => file)].sort();
}
