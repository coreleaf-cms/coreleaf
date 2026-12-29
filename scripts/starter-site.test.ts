// The alpha's exit criterion, automated (the alpha, task 3): a site created
// with `create-coreleaf --yes` starts with `cms dev`, and an edit to its
// theme's front page shows at the next request, without a restart.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../packages/create-coreleaf/src/main.ts";

const ROOT = join(import.meta.dirname, "..");
const CLI = join(ROOT, "apps/server/src/cli.ts");

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, resolve));
  const address = probe.address();
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  if (address === null || typeof address === "string") throw new Error("No port");
  return address.port;
}

/** `cms dev` in the site's folder, from the sources, as `pnpm dev` runs it there. */
function startDev(site: string, port: number): { child: ChildProcess; output: () => string } {
  let output = "";
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    // The site's own .env is read; nothing of this process's CMS_ variables.
    if (value !== undefined && !key.startsWith("CMS_") && key !== "NODE_ENV") env[key] = value;
  }
  const child = spawn(
    process.execPath,
    ["--conditions=development", CLI, "dev", "--port", String(port)],
    { cwd: site, env: { ...env, INIT_CWD: site }, stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout?.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  cleanups.push(() => child.kill("SIGTERM"));
  return { child, output: () => output };
}

async function ready(url: string, output: () => string): Promise<void> {
  for (let i = 0; i < 300; i++) {
    try {
      if ((await fetch(`${url}/api/health`)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`cms dev did not start:\n${output()}`);
}

async function until(check: () => boolean, output: () => string): Promise<void> {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 50));
  if (!check()) throw new Error(`Timed out:\n${output()}`);
}

describe("a site created with --yes", () => {
  it("shows an edit to its theme's front page at the next request, without a restart", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "cms-starter-site-"));
    cleanups.push(() => rmSync(cwd, { recursive: true, force: true }));
    const lines: string[] = [];
    const code = await run(
      ["--yes", "--no-install"],
      {},
      {
        ask: async (_question, fallback) => fallback,
        log: (line) => lines.push(line),
        cwd,
        install: async () => 0,
      },
    );
    expect(code, lines.join("\n")).toBe(0);
    const site = join(cwd, "coreleaf-site");

    const port = await freePort();
    const url = `http://localhost:${port}`;
    const { output } = startDev(site, port);
    await ready(url, output);

    const before = await (await fetch(`${url}/`)).text();
    expect(before, output()).toContain("<code>themes/starter/templates/home.liquid</code>");

    const home = join(site, "themes/starter/templates/home.liquid");
    writeFileSync(home, `<p class="edited">Edited by hand</p>\n${readFileSync(home, "utf8")}`);
    // The server reads the theme again once the file settles (150 ms) and logs it.
    await until(
      () => output().includes("The theme ./themes/starter changed on disk: reloaded"),
      output,
    );
    const after = await (await fetch(`${url}/`)).text();
    expect(after, output()).toContain('<p class="edited">Edited by hand</p>');
    // The same process: it never restarted.
    expect(output().match(/CMS server listening on/g)).toHaveLength(1);
  }, 60_000);
});
