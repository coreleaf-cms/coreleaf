import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { nameOfPath, type Registry, startRegistry } from "./registry.ts";

const dirs: string[] = [];
const registries: Registry[] = [];
afterEach(async () => {
  for (const registry of registries.splice(0)) await registry.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "cms-registry-"));
  dirs.push(dir);
  return dir;
}

/** A tarball of a package with no files but its package.json. */
function tarball(name: string, version: string): string {
  const dir = temp();
  mkdirSync(join(dir, "package"));
  writeFileSync(
    join(dir, "package/package.json"),
    JSON.stringify({ name, version, type: "module" }),
  );
  const file = join(dir, `${name.replace("/", "-").replace("@", "")}-${version}.tgz`);
  execFileSync("tar", ["-czf", file, "-C", dir, "package"]);
  return file;
}

const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms);

async function registry(tarballs: string[], time: (version: string) => Date): Promise<Registry> {
  const started = await startRegistry({
    tarballs,
    time: (_name, version) => time(version),
    upstream: null,
  });
  registries.push(started);
  return started;
}

describe("the local registry", () => {
  it("reads a package's name from npm's paths, scoped or not", () => {
    expect(nameOfPath("/coreleaf")).toEqual({ name: "coreleaf", tarball: null });
    expect(nameOfPath("/@coreleaf%2fcore")).toEqual({ name: "@coreleaf/core", tarball: null });
    expect(nameOfPath("/@coreleaf/core/-/core-0.6.0.tgz")).toEqual({
      name: "@coreleaf/core",
      tarball: "core-0.6.0.tgz",
    });
  });

  it("serves each version with its publish date, its integrity and a tarball URL of npm's form", async () => {
    const file = tarball("@coreleaf/core", "0.6.0");
    const date = new Date("2026-12-20T10:00:00.000Z");
    const { url } = await registry([file], () => date);
    const doc = (await (await fetch(`${url}@coreleaf%2fcore`)).json()) as {
      "dist-tags": { latest: string };
      time: Record<string, string>;
      versions: Record<string, { dist: { tarball: string; integrity: string } }>;
    };
    expect(doc["dist-tags"].latest).toBe("0.6.0");
    expect(doc.time["0.6.0"]).toBe(date.toISOString());
    const dist = doc.versions["0.6.0"]?.dist;
    expect(dist?.tarball).toBe(`${url}@coreleaf/core/-/core-0.6.0.tgz`);
    const bytes = Buffer.from(await (await fetch(dist?.tarball ?? "")).arrayBuffer());
    expect(`sha512-${createHash("sha512").update(bytes).digest("base64")}`).toBe(dist?.integrity);
    expect(bytes.equals(readFileSync(file))).toBe(true);
  });

  it("answers 404 for another package when it has no upstream, and refuses a publish", async () => {
    const { url } = await registry([tarball("coreleaf", "0.6.0")], () => new Date());
    expect((await fetch(`${url}zod`)).status).toBe(404);
    expect((await fetch(`${url}coreleaf`, { method: "PUT", body: "{}" })).status).toBe(405);
  });
});

/** Installs a site that depends on `coreleaf@^1.0.0`: the version it got, or null when pnpm failed. */
async function install(url: string, workspace: string): Promise<string | null> {
  const dir = temp();
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "site", private: true, dependencies: { coreleaf: "^1.0.0" } }),
  );
  writeFileSync(join(dir, "pnpm-workspace.yaml"), workspace);
  const env: Record<string, string | undefined> = { ...process.env, pnpm_config_registry: url };
  for (const key of Object.keys(env))
    if (/^pnpm_config_minimum_release_age/i.test(key)) delete env[key];
  // Asynchronous: the registry answers from this same process.
  let output = "";
  const status = await new Promise<number | null>((done) => {
    const child = spawn("pnpm", ["install"], { cwd: dir, env });
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.once("close", done);
  });
  // A refusal must be the release age's, not the network's or anything else.
  if (status !== 0) return /minimumReleaseAge/.test(output) ? null : `failed: ${output}`;
  const installed = JSON.parse(
    readFileSync(join(dir, "node_modules/coreleaf/package.json"), "utf8"),
  ) as { version: string };
  return installed.version;
}

const EXCLUDE = 'minimumReleaseAgeExclude:\n  - coreleaf\n  - create-coreleaf\n  - "@coreleaf/*"\n';

// What a site's pnpm-workspace.yaml must do (ADR 0062), tested with pnpm itself.
describe("a CoreLeaf published a minute before", () => {
  it("is held back by pnpm's default age unless the site excludes CoreLeaf", async () => {
    const { url } = await registry(
      [tarball("coreleaf", "1.0.0"), tarball("coreleaf", "1.0.1")],
      (version) => (version === "1.0.0" ? ago(3 * DAY) : ago(60 * 1000)),
    );
    expect(await install(url, "")).toBe("1.0.0");
    expect(await install(url, EXCLUDE)).toBe("1.0.1");
  }, 120_000);

  it("fails in strict mode, a minimumReleaseAge the site set itself, unless the site excludes CoreLeaf", async () => {
    const { url } = await registry([tarball("coreleaf", "1.0.1")], () => ago(60 * 1000));
    expect(await install(url, "minimumReleaseAge: 1440\n")).toBeNull();
    expect(await install(url, `minimumReleaseAge: 1440\n${EXCLUDE}`)).toBe("1.0.1");
  }, 120_000);
});
