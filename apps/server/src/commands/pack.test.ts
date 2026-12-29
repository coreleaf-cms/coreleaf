import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../cli.ts";
import { PackRefused, packFolder, pluginEntries, zipBytes, zipName } from "./pack.ts";

const STARTER = resolve(import.meta.dirname, "../../../../starters/blank/themes/starter");

const folders: string[] = [];
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "cms-pack-"));
  folders.push(dir);
  return dir;
}

function plugin(files: unknown): string {
  const dir = temp();
  mkdirSync(join(dir, "dist"));
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "node_modules", "left-pad"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "@acme/notes", version: "1.2.0", type: "module", files }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({ name: "@acme/notes", version: "1.2.0" }),
  );
  writeFileSync(join(dir, "dist", "index.js"), "export default {};\n");
  writeFileSync(join(dir, "dist", ".DS_Store"), "");
  writeFileSync(join(dir, "src", "index.ts"), "export default {};\n");
  writeFileSync(join(dir, "README.md"), "# Notes\n");
  writeFileSync(join(dir, "node_modules", "left-pad", "index.js"), "");
  return dir;
}

const cli = (args: string[], cwd: string) =>
  run(args, { INIT_CWD: cwd, CMS_SITE_DIR: cwd }, new PassThrough());

describe("cms pack", () => {
  it("packs a plugin's package.json, plugin.json, README and what files lists, never its sources nor dotfiles", () => {
    const paths = pluginEntries(plugin(["dist", "plugin.json"])).map((entry) => entry.path);
    expect(paths.sort()).toEqual(["README.md", "dist/index.js", "package.json", "plugin.json"]);
  });

  it("refuses a plugin without files, a pattern, and a listed path that is missing", () => {
    expect(() => pluginEntries(plugin(undefined))).toThrow(PackRefused);
    expect(() => pluginEntries(plugin(undefined))).toThrow(/has no "files"/);
    expect(() => pluginEntries(plugin(["dist/*.js"]))).toThrow(/is a pattern/);
    expect(() => pluginEntries(plugin(["build"]))).toThrow(
      /"build" in files is not in the plugin's folder/,
    );
  });

  it("names the zip after the package, and gives the same bytes for the same files", () => {
    expect(zipName("@acme/notes", "1.2.0")).toBe("acme-notes-1.2.0.zip");
    const first = zipBytes(packFolder(STARTER).entries);
    const second = zipBytes([...packFolder(STARTER).entries].reverse());
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
  });

  it("packs a theme and checks the zip as an upload", async () => {
    const out = temp();
    const result = await cli(["pack", STARTER], out);
    expect(result.exitCode).toBe(0);
    expect(result.output).toMatch(/^Packed theme starter@1\.0\.0 into .*starter-1\.0\.0\.zip/);
    expect(result.output).toContain("No problems.");
    const zip = join(out, "starter-1.0.0.zip");
    expect(readFileSync(zip).subarray(0, 4).toString("hex")).toBe("504b0304");
  });

  it("removes a zip that fails the upload check, and says why", async () => {
    const out = temp();
    const result = await cli(["pack", plugin(["dist"]), "notes.zip"], out);
    expect(result.exitCode).toBe(1);
    expect(result.output).toMatch(
      /^The zip of @acme\/notes@1\.2\.0 failed the upload check and was removed/,
    );
    expect(existsSync(join(out, "notes.zip"))).toBe(false);
  });

  it("says what is wrong with a folder that is neither a theme nor a plugin", async () => {
    const result = await cli(["pack", temp()], temp());
    expect(result.exitCode).toBe(1);
    expect(result.output).toMatch(/has neither a theme.json nor a plugin.json/);
  });
});
