// `cms dev` (the alpha's task 2): the server in development for a site's
// folder. The site's themes are watched by the server itself (ADR 0058); this
// command watches what the server reads once, at start, `cms.config.ts` and
// `.env`, and starts the server again when either changes.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, type FSWatcher, readFileSync, watch } from "node:fs";
import { createServer } from "node:net";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSiteEnv, siteDirOf } from "../site/site-env.ts";

/** The files the server reads at start: a change to one starts it again. */
export const RESTART_FILES = ["cms.config.ts", ".env"] as const;

export interface DevOptions {
  /** The environment as the command got it, before the site's `.env`. */
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly args: readonly string[];
  /** Starts the server; the default runs this build's `main` in a child process. */
  readonly start?: (env: Record<string, string>) => ChildProcess;
  readonly log?: (line: string) => void;
  /** How long a burst of file events is waited out before one restart. */
  readonly settleMs?: number;
}

export interface DevSession {
  /** The port the server was started on. */
  readonly port: number;
  /** Resolves when the session ends, with the server's exit code. */
  readonly done: Promise<number>;
  stop(): void;
}

export class DevRefused extends Error {}

/** How to make each secret of a site's `.env` (ADR 0062). */
const GENERATE: Readonly<Record<string, string>> = {
  CMS_AUTH_SECRET: `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`,
  CMS_ENCRYPTION_KEY:
    "the site's own key, from a safe copy (a new one cannot read the secrets the site has); a new site generates one with " +
    `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`,
};

/**
 * What a site without `.env` lacks to start, or null when it has what it
 * needs: the variables `.env.example` lists, and `CMS_AUTH_SECRET`, that the
 * environment does not set, each with how to make it.
 */
export function missingEnv(
  site: string,
  env: Readonly<Record<string, string | undefined>>,
): string | null {
  if (existsSync(join(site, ".env")) || env["CMS_AUTH_SECRET"]) return null;
  const example = join(site, ".env.example");
  const listed = existsSync(example)
    ? [...readFileSync(example, "utf8").matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1] ?? "")
    : [];
  const missing = [...new Set(["CMS_AUTH_SECRET", ...listed])].filter((name) => !env[name]);
  const lines = missing.map((name) => `- ${name}: ${GENERATE[name] ?? "see .env.example"}`);
  const first = existsSync(example)
    ? "Copy .env.example to .env and fill in:"
    : "Write a .env there with:";
  return `${site} has no .env, and the server needs its secrets. ${first}\n${lines.join("\n")}`;
}

/** `--port <n>` or `--port=<n>`, else the site's `PORT`, else 3000. */
export function devPort(args: readonly string[], env: Record<string, string | undefined>): number {
  const index = args.findIndex((arg) => arg === "--port" || arg.startsWith("--port="));
  const unknown = args.filter(
    (_arg, i) => !(i === index || (i === index + 1 && args[index] === "--port")),
  );
  if (unknown.length > 0) throw new DevRefused(`Unknown option ${unknown.join(", ")}`);
  const raw =
    index === -1
      ? (env["PORT"] ?? "3000")
      : args[index] === "--port"
        ? args[index + 1]
        : args[index]?.slice("--port=".length);
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new DevRefused(`--port needs a port number, from 1 to 65535 (got "${raw ?? ""}")`);
  }
  return port;
}

/** Whether something already listens on the port, on any address. */
export function portInUse(port: number): Promise<boolean> {
  return new Promise((resolvePromise) => {
    const probe = createServer();
    probe.once("error", (error: NodeJS.ErrnoException) => {
      resolvePromise(error.code === "EADDRINUSE" || error.code === "EACCES");
    });
    probe.once("listening", () => probe.close(() => resolvePromise(false)));
    probe.listen(port);
  });
}

/**
 * A local base URL follows the port the server runs on; any other is the
 * site's own, kept as it is.
 */
export function devBaseUrl(baseUrl: string | undefined, port: number): string | undefined {
  if (baseUrl === undefined) return undefined;
  try {
    const url = new URL(baseUrl);
    if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return baseUrl;
    url.port = String(port);
    return url.href.replace(/\/$/, "");
  } catch {
    return baseUrl;
  }
}

/** This build's server: `main.ts` from the sources, `main.js` from `dist`. */
function startMain(env: Record<string, string>): ChildProcess {
  const here = fileURLToPath(import.meta.url);
  const main = fileURLToPath(new URL(`../main${extname(here)}`, import.meta.url));
  return spawn(process.execPath, [...process.execArgv, main], { stdio: "inherit", env });
}

export async function startDev(options: DevOptions): Promise<DevSession> {
  const log = options.log ?? ((line: string) => console.log(line));
  const start = options.start ?? startMain;
  const site = siteDirOf(options.env);
  // What the site's `.env` says, read here only to know the port: the server
  // reads the file itself, so a change to it reaches the server on a restart.
  const merged: Record<string, string | undefined> = { ...options.env, CMS_SITE_DIR: site };
  loadSiteEnv(merged);
  const port = devPort(options.args, merged);
  if (await portInUse(port)) {
    throw new DevRefused(
      `Port ${port} is in use: another app may be running on it. ` +
        `Stop it, or start on another port: cms dev --port ${port + 1}`,
    );
  }

  const missing = missingEnv(site, merged);
  if (missing !== null) throw new DevRefused(missing);

  const childEnv: Record<string, string> = {};
  for (const [name, value] of Object.entries(options.env)) {
    if (value !== undefined) childEnv[name] = value;
  }
  childEnv["CMS_SITE_DIR"] = site;
  childEnv["NODE_ENV"] = "development";
  childEnv["CMS_DEV"] = "1";
  childEnv["PORT"] = String(port);
  const baseUrl = devBaseUrl(merged["CMS_BASE_URL"], port);
  if (baseUrl !== undefined) childEnv["CMS_BASE_URL"] = baseUrl;

  let stopped = false;
  let running = false;
  let finish: (code: number) => void = () => {};
  const done = new Promise<number>((resolvePromise) => {
    finish = resolvePromise;
  });

  // A server that stops by itself (a mistake in cms.config.ts, say) leaves
  // the command watching: fixing the file starts it again.
  const launch = () => {
    const current = start(childEnv);
    running = true;
    current.once("exit", (code) => {
      if (current !== child) return;
      running = false;
      if (stopped) {
        watcher?.close();
        finish(0);
      } else if (!restarting) {
        log(
          `The server stopped (exit code ${code ?? "none"}). It starts again when cms.config.ts or .env changes; Ctrl+C ends cms dev`,
        );
      }
    });
    return current;
  };
  let restarting = false;
  let child = launch();

  let timer: NodeJS.Timeout | undefined;
  const restart = (file: string) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      log(`${file} changed: starting the server again`);
      if (!running) {
        child = launch();
        return;
      }
      restarting = true;
      const previous = child;
      previous.once("exit", () => {
        restarting = false;
        if (!stopped) child = launch();
      });
      previous.kill("SIGTERM");
    }, options.settleMs ?? 200);
  };

  // What each file held when the server last started: an event whose file
  // holds the same is no change. A file system may report a write made before
  // the watch began, or one write as several events.
  const read = (file: string) => {
    try {
      return readFileSync(join(site, file), "utf8");
    } catch {
      return null;
    }
  };
  const seen = new Map<string, string | null>(RESTART_FILES.map((file) => [file, read(file)]));

  let watcher: FSWatcher | undefined;
  try {
    watcher = watch(site, (_event, name) => {
      const file = name?.toString();
      if (file === undefined || !(RESTART_FILES as readonly string[]).includes(file)) return;
      const now = read(file);
      if (now === seen.get(file)) return;
      seen.set(file, now);
      restart(file);
    });
  } catch {
    log(`Cannot watch ${site}: restart cms dev after changing cms.config.ts or .env`);
  }

  log(`The site: ${site}`);
  log(`The admin, and its installer on a new site: http://localhost:${port}/admin/`);
  return {
    port,
    done,
    stop() {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      watcher?.close();
      if (running) child.kill("SIGTERM");
      else finish(0);
    },
  };
}
