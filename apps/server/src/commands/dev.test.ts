import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DevRefused, type DevSession, devBaseUrl, devPort, startDev } from "./dev.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function site(): string {
  const dir = mkdtempSync(join(tmpdir(), "cms-dev-"));
  writeFileSync(join(dir, "cms.config.ts"), "export default {};\n");
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A free port, found by letting the system pick one. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, resolve));
  const address = probe.address();
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  if (address === null || typeof address === "string") throw new Error("No port");
  return address.port;
}

/** Servers started by the command, as fakes: each records its environment. */
function fakeServers() {
  const started: { env: Record<string, string>; process: ChildProcess }[] = [];
  const start = (env: Record<string, string>) => {
    const fake = new EventEmitter() as unknown as ChildProcess;
    Object.assign(fake, {
      kill: () => {
        setImmediate(() => fake.emit("exit", 0, "SIGTERM"));
        return true;
      },
    });
    started.push({ env, process: fake });
    return fake;
  };
  return { started, start };
}

/** Up to 10 s: a loaded machine may deliver a file's change late; a quick one returns at once. */
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
  expect(check()).toBe(true);
}

async function dev(
  env: Record<string, string | undefined>,
  args: string[],
  start: ReturnType<typeof fakeServers>["start"],
): Promise<{ session: DevSession; lines: string[] }> {
  const lines: string[] = [];
  const session = await startDev({
    env: { CMS_AUTH_SECRET: "a-test-secret-with-at-least-32-characters", ...env },
    args,
    start,
    log: (line) => lines.push(line),
    settleMs: 20,
  });
  cleanups.push(() => session.stop());
  return { session, lines };
}

describe("cms dev", () => {
  it("reads the port from --port, then the site's PORT, then 3000", () => {
    expect(devPort([], {})).toBe(3000);
    expect(devPort([], { PORT: "4100" })).toBe(4100);
    expect(devPort(["--port", "4200"], { PORT: "4100" })).toBe(4200);
    expect(devPort(["--port=4300"], {})).toBe(4300);
    expect(() => devPort(["--port", "web"], {})).toThrow(/--port needs a port number/);
    expect(() => devPort(["--open"], {})).toThrow(/Unknown option --open/);
  });

  it("says when the port is in use, and how to pick another", async () => {
    const port = await freePort();
    const busy: Server = createServer();
    await new Promise<void>((resolve) => busy.listen(port, resolve));
    cleanups.push(() => busy.close());
    const { start, started } = fakeServers();
    const refused = startDev({
      env: { CMS_SITE_DIR: site() },
      args: ["--port", String(port)],
      start,
    });
    await expect(refused).rejects.toThrow(DevRefused);
    await expect(refused).rejects.toThrow(`Port ${port} is in use`);
    await expect(refused).rejects.toThrow(`cms dev --port ${port + 1}`);
    expect(started).toHaveLength(0);
  });

  it("says, without .env, which variables are missing and how to make them, and starts nothing", async () => {
    const folder = site();
    writeFileSync(join(folder, ".env.example"), "CMS_AUTH_SECRET=\nCMS_ENCRYPTION_KEY=\n");
    const { start, started } = fakeServers();
    const refused = startDev({
      env: { CMS_SITE_DIR: folder },
      args: ["--port", String(await freePort())],
      start,
    });
    await expect(refused).rejects.toThrow(DevRefused);
    await expect(refused).rejects.toThrow("has no .env");
    await expect(refused).rejects.toThrow("Copy .env.example to .env and fill in:");
    await expect(refused).rejects.toThrow("- CMS_AUTH_SECRET: node -e");
    await expect(refused).rejects.toThrow("- CMS_ENCRYPTION_KEY: the site's own key");
    expect(started).toHaveLength(0);
    // A variable the environment sets is not missing.
    const fromEnv = startDev({
      env: { CMS_SITE_DIR: folder, CMS_AUTH_SECRET: "a-test-secret-with-at-least-32-characters" },
      args: ["--port", String(await freePort())],
      start,
    });
    cleanups.push(() => void fromEnv.then((session) => session.stop()));
    await expect(fromEnv).resolves.toBeDefined();
  });

  it("starts the server for the site, in development, on its port, with a local base URL on that port", async () => {
    const folder = site();
    writeFileSync(
      join(folder, ".env"),
      "CMS_BASE_URL=http://localhost:3000\nCMS_LOG_LEVEL=debug\n",
    );
    const port = await freePort();
    const { start, started } = fakeServers();
    const { lines } = await dev({ CMS_SITE_DIR: folder }, ["--port", String(port)], start);
    expect(started).toHaveLength(1);
    expect(started[0]?.env).toMatchObject({
      CMS_SITE_DIR: folder,
      NODE_ENV: "development",
      PORT: String(port),
      CMS_BASE_URL: `http://localhost:${port}`,
    });
    // The server reads the site's .env itself: a change to it reaches the next start.
    expect(started[0]?.env["CMS_LOG_LEVEL"]).toBeUndefined();
    expect(lines).toContain(
      `The admin, and its installer on a new site: http://localhost:${port}/admin/`,
    );
  });

  it("keeps a base URL that is not local", () => {
    expect(devBaseUrl("https://example.com", 4000)).toBe("https://example.com");
    expect(devBaseUrl("http://127.0.0.1:3000/", 4000)).toBe("http://127.0.0.1:4000");
    expect(devBaseUrl(undefined, 4000)).toBeUndefined();
  });

  it("starts the server again when cms.config.ts or .env changes, and not for another file", async () => {
    const folder = site();
    const { start, started } = fakeServers();
    const { lines } = await dev(
      { CMS_SITE_DIR: folder },
      ["--port", String(await freePort())],
      start,
    );
    // A file system may report one write as several events, some after the
    // command's short settle: so the counts are at least, and the lines say why.
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    writeFileSync(join(folder, "notes.txt"), "nothing to restart for\n");
    await wait(300);
    expect(started).toHaveLength(1);
    writeFileSync(join(folder, ".env"), "CMS_LOG_LEVEL=debug\n");
    await until(() => started.length >= 2);
    writeFileSync(join(folder, "cms.config.ts"), "export default { site: {} };\n");
    await until(() => lines.some((line) => line.startsWith("cms.config.ts changed")));
    await until(() => started.length >= 3);
    const reasons = lines.filter((line) => line.endsWith("changed: starting the server again"));
    expect(new Set(reasons.map((line) => line.split(" ")[0]))).toEqual(
      new Set([".env", "cms.config.ts"]),
    );
  });

  it("keeps watching after the server stops by itself, and starts it when the config is fixed", async () => {
    const folder = site();
    const { start, started } = fakeServers();
    const { session, lines } = await dev(
      { CMS_SITE_DIR: folder },
      ["--port", String(await freePort())],
      start,
    );
    started[0]?.process.emit("exit", 1, null);
    expect(lines.at(-1)).toMatch(/The server stopped \(exit code 1\)\. It starts again/);
    writeFileSync(join(folder, "cms.config.ts"), "export default {};\n// fixed\n");
    await until(() => started.length === 2);
    session.stop();
    expect(await session.done).toBe(0);
  }, 30_000);
});
