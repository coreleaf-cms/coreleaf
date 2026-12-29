import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fixtureEntries, themeEntries, zipBytes } from "./pack-plugin.ts";

const ROOT = join(import.meta.dirname, "..");
/** Builds with Vite and starts the server's CLI: seconds locally, longer on a CI runner. */
const BUILD_TIMEOUT = 60_000;
const FIXTURE = join(ROOT, "fixtures/plugin-guestbook");
const EDITIONS = ["1.0.0", "1.1.0"];
const STARTER = join(ROOT, "starters/blank/themes/starter");
const TAILWIND = join(ROOT, "fixtures/theme-tailwind");

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "cms-pack-"));
  dirs.push(dir);
  return dir;
};

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The names of a zip's entries, in the order its central directory lists them. */
function names(zip: Uint8Array): string[] {
  const buffer = Buffer.from(zip);
  const found: string[] = [];
  for (let at = 0; at + 46 <= buffer.length; at += 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) continue;
    const length = buffer.readUInt16LE(at + 28);
    found.push(buffer.toString("utf8", at + 46, at + 46 + length));
  }
  return found;
}

/** Builds the fixture's editions into a folder of its own, as CI does. */
function build(): string {
  const out = temp();
  const result = spawnSync(process.execPath, ["build.ts", out], { cwd: FIXTURE, encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  return out;
}

/** The server's check of a zip, as `cli check` runs it (ADR 0044). */
function check(zip: string) {
  const result = spawnSync(
    process.execPath,
    ["--conditions=development", "src/cli.ts", "check", "--json", zip],
    { cwd: join(ROOT, "apps/server"), encoding: "utf8" },
  );
  return {
    status: result.status,
    output: JSON.parse(result.stdout) as { hash?: string; problems: unknown[] },
  };
}

describe("pack-plugin", () => {
  it("makes the same bytes from the same files, whatever their order, sorted by path", () => {
    const files = [
      { path: "plugin.json", data: Buffer.from("{}") },
      { path: "dist/index.js", data: Buffer.from("export default {};\n") },
      { path: "dist/client/a.js", data: Buffer.from("") },
    ];
    const zip = zipBytes(files);
    expect(sha(zipBytes([...files].reverse()))).toBe(sha(zip));
    expect(names(zip)).toEqual(["dist/client/a.js", "dist/index.js", "plugin.json"]);
    expect(() => zipBytes([...files, files[0] as never])).toThrow(
      /plugin\.json is in the zip twice/,
    );
  });

  it(
    "packs two builds of the same source into the same zips, which the check passes with one hash",
    () => {
      const [first, second] = [build(), build()];
      const out = temp();
      for (const edition of EDITIONS) {
        const a = zipBytes(fixtureEntries(FIXTURE, edition, first));
        const b = zipBytes(fixtureEntries(FIXTURE, edition, second));
        expect(sha(b), edition).toBe(sha(a));
        expect(names(a)).toEqual([
          "dist/client/counter.js",
          "dist/index.js",
          "package.json",
          "plugin.json",
          "styles.css",
        ]);
        // The manifest is the static one in the repository, never made by the build.
        const manifest = readFileSync(join(FIXTURE, "manifests", edition, "plugin.json"));
        expect(a.length).toBeGreaterThan(manifest.length);
        const zip = join(out, `guestbook-${edition}.zip`);
        writeFileSync(zip, a);
        const checked = check(zip);
        expect(checked.output.problems, edition).toEqual([]);
        expect(checked.status).toBe(0);
        writeFileSync(join(out, "again.zip"), b);
        expect(check(join(out, "again.zip")).output.hash).toBe(checked.output.hash);
      }
    },
    BUILD_TIMEOUT,
  );

  it(
    "packs a variant that imports the core, which the check refuses",
    () => {
      const builds = build();
      const entries = fixtureEntries(FIXTURE, "1.0.0", builds).map((entry) =>
        entry.path === "dist/index.js"
          ? {
              ...entry,
              data: Buffer.concat([
                Buffer.from('import { checkPackage } from "@coreleaf/core";\n'),
                Buffer.from(entry.data),
              ]),
            }
          : entry,
      );
      const zip = join(temp(), "guestbook-core.zip");
      writeFileSync(zip, zipBytes(entries));
      const checked = check(zip);
      expect(checked.status).toBe(1);
      expect(JSON.stringify(checked.output.problems)).toMatch(
        /\\"@coreleaf\/core\\" is not shared by the server/,
      );
    },
    BUILD_TIMEOUT,
  );

  it(
    "packs the blank starter's theme files as they are, the same bytes twice, which the check passes",
    () => {
      const zip = zipBytes(themeEntries(STARTER));
      expect(sha(zipBytes(themeEntries(STARTER)))).toBe(sha(zip));
      expect(names(zip)).toEqual([
        "layout.liquid",
        "locales/en.json",
        "locales/es.json",
        "parts/entry-card.liquid",
        "styles.css",
        "templates/404.liquid",
        "templates/home.liquid",
        "templates/index.liquid",
        "templates/page.liquid",
        "templates/single.liquid",
        "theme.json",
      ]);
      const file = join(temp(), "starter.zip");
      writeFileSync(file, zip);
      const checked = check(file);
      expect(checked.output.problems).toEqual([]);
      expect(checked.status).toBe(0);
    },
    BUILD_TIMEOUT,
  );

  it(
    "packs a theme built with Tailwind: the compiled stylesheet goes in, the tool's files stay out, and the check passes",
    () => {
      // What the theme's `build` script runs (fixtures/theme-tailwind/package.json).
      const built = spawnSync(
        join(TAILWIND, "node_modules/.bin/tailwindcss"),
        ["-i", "src/styles.css", "-o", "assets/styles.css", "--minify"],
        { cwd: TAILWIND, encoding: "utf8" },
      );
      expect(built.status, built.stderr).toBe(0);
      const zip = zipBytes(themeEntries(TAILWIND));
      expect(names(zip)).toEqual([
        "assets/styles.css",
        "layout.liquid",
        "locales/en.json",
        "templates/index.liquid",
        "theme.json",
      ]);
      const css = readFileSync(join(TAILWIND, "assets/styles.css"), "utf8");
      // A utility the templates use reads the token's variable, so a change
      // in Appearance › Tokens shows without compiling again.
      expect(css).toContain(".text-site-accent{color:var(--color-accent)}");
      // The tokens themselves are the core's: the stylesheet never sets them.
      expect(css).not.toMatch(/--color-accent:/);
      // Only what the templates name is generated.
      expect(css).not.toContain(".text-red-500");
      const file = join(temp(), "theme-tailwind.zip");
      writeFileSync(file, zip);
      const checked = check(file);
      expect(checked.output.problems).toEqual([]);
      expect(checked.status).toBe(0);
    },
    BUILD_TIMEOUT,
  );
});
