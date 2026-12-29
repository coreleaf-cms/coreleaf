// `create-coreleaf [folder] [--starter <name>] [--yes] [--no-install]`.
// bin/create-coreleaf.js has checked Node before loading this.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import {
  folderProblem,
  LOCKFILES,
  type PackageManager,
  packageManagerOf,
  platformNote,
  runnerProblem,
  runScript,
  STARTERS,
  type Starter,
  writeSite,
} from "./site.ts";

export interface MainIO {
  /** Asks a question and returns the answer, or the default for an empty one. */
  readonly ask: (question: string, fallback: string) => Promise<string>;
  readonly log: (line: string) => void;
  readonly cwd: string;
  /** Installs the site's dependencies; resolves with the exit code. */
  readonly install: (dir: string, packageManager: PackageManager) => Promise<number>;
  /** The operating system, `process.platform` when left out. */
  readonly platform?: string;
}

const USAGE = `Usage: create-coreleaf [folder] [options]

  --starter <name>  the starter: ${STARTERS.join(", ")} (asked when missing)
  --yes, -y         asks nothing: the folder's name and the blank starter
  --no-install      writes the files and installs nothing`;

function manifest(): { version: string; engines: { node: string } } {
  return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
    engines: { node: string };
  };
}

/** The lockfile this version was published with, for a package manager. */
function lockfileOf(packageManager: PackageManager): string | null {
  const url = new URL(`../lockfiles/${LOCKFILES[packageManager]}`, import.meta.url);
  return existsSync(url) ? readFileSync(url, "utf8") : null;
}

const isStarter = (name: string): name is Starter => (STARTERS as readonly string[]).includes(name);

export async function run(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  io: MainIO,
): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    io.log(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    return 1;
  }
  const { values, positionals } = parsed;
  if (values.help === true) {
    io.log(USAGE);
    return 0;
  }
  if (positionals.length > 1) {
    io.log(`One folder only.\n\n${USAGE}`);
    return 1;
  }
  const runner = runnerProblem(env);
  if (runner !== null) {
    io.log(runner);
    return 1;
  }
  const note = platformNote(io.platform ?? process.platform);
  if (note !== null) io.log(note);
  const yes = values.yes === true;

  const folder =
    positionals[0] ?? (yes ? "coreleaf-site" : await io.ask("The site's folder", "coreleaf-site"));
  const dir = resolve(io.cwd, folder);
  const problem = folderProblem(dir);
  if (problem !== null) {
    io.log(problem);
    return 1;
  }

  const starter =
    values.starter ??
    (yes ? "blank" : await io.ask(`The starter (${STARTERS.join(", ")})`, "blank"));
  if (!isStarter(starter)) {
    io.log(
      `There is no starter "${starter}": the starters are ${STARTERS.join(", ")}. Nothing was written.`,
    );
    return 1;
  }

  const packageManager = packageManagerOf(env);
  const { version, engines } = manifest();
  writeSite({
    dir,
    name: basename(dir),
    starter,
    packageManager,
    version,
    nodeRange: engines.node,
    lockfile: lockfileOf(packageManager),
  });
  io.log(`Created a CoreLeaf site in ${dir}, with the ${starter} starter.`);

  if (values.install !== false) {
    io.log(`Installing with ${packageManager}…`);
    const code = await io.install(dir, packageManager);
    if (code !== 0) {
      io.log(
        `${packageManager} install failed (exit code ${code}). Fix the problem it printed, then run it again in ${dir}.`,
      );
      return 1;
    }
  }

  io.log(
    [
      "",
      "Next:",
      `  cd ${folder}`,
      ...(values.install === false ? [`  ${packageManager} install`] : []),
      `  ${runScript(packageManager, "dev")}`,
      "Then open http://localhost:3000/admin/ to create the administrator.",
    ].join("\n"),
  );
  return 0;
}

function parse(argv: readonly string[]) {
  return parseArgs({
    args: [...argv],
    allowPositionals: true,
    allowNegative: true,
    options: {
      starter: { type: "string" },
      yes: { type: "boolean", short: "y" },
      install: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
}

function install(dir: string, packageManager: PackageManager): Promise<number> {
  return new Promise((resolvePromise) => {
    const child = spawn(packageManager, ["install"], {
      cwd: dir,
      stdio: "inherit",
      // npm and pnpm are .cmd scripts on Windows.
      shell: process.platform === "win32",
    });
    child.once("error", () => resolvePromise(1));
    child.once("exit", (code) => resolvePromise(code ?? 1));
  });
}

/** The command line's entry: questions on the terminal. */
export async function main(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): Promise<number> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await run(argv, env, {
      async ask(question, fallback) {
        const answer = (await terminal.question(`${question} (${fallback}): `)).trim();
        return answer === "" ? fallback : answer;
      },
      log: (line) => console.log(line),
      cwd: env["INIT_CWD"] ?? process.cwd(),
      install,
    });
  } finally {
    terminal.close();
  }
}
