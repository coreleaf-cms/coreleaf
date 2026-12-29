import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { archiveProblems, listFiles, thirdPartyLicenses } from "./release.ts";

const STORE = "node_modules/.pnpm";
const own = (name: string, path: string) =>
  `${STORE}/@coreleaf+${name}@file+home+runner+work/node_modules/@coreleaf/${name}/${path}`;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "cms-release-"));
  dirs.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

describe("the list of what the release archive holds", () => {
  it("passes the server, its CLI, the deployment files and every package's build", () => {
    expect(
      archiveProblems([
        "VERSION",
        "THIRD_PARTY_LICENSES",
        "package.json",
        "README.md",
        "bin/cms",
        "dist/main.js",
        "dist/main.d.ts",
        "client/islands.js",
        "client/preview.css",
        "deploy/cms.service",
        "deploy/cms.config.ts",
        "deploy/cloudflared/config.yml",
        "node_modules/@coreleaf/core",
        own("core", "dist/index.js"),
        own("core", "package.json"),
        own("db", "migrations/sqlite/20260101_core/migration.sql"),
        own("plugin-forms", "plugin.json"),
        own("plugin-forms", "styles.css"),
        own("theme-base", "theme.json"),
        own("theme-base", "templates/index.liquid"),
        own("theme-base", "islands/menu.js"),
        `${STORE}/zod@4.6.7/node_modules/zod/index.js`,
        // A third party's own tests and sources are its business.
        `${STORE}/semver@7.8.6/node_modules/semver/test/fixtures/x.js`,
        `${STORE}/hono@4.13.23/node_modules/hono/src/index.ts`,
      ]),
    ).toEqual([]);
  });

  it("refuses anything else, and tests, sources and secrets wherever they are", () => {
    expect(
      archiveProblems([
        "src/main.ts",
        "pnpm-lock.yaml",
        "client/tsconfig.json",
        "dist/test-data/zip.js",
        "dist/backup/site.test.js",
        "deploy/.env",
        "node_modules/.pnpm/x/node_modules/x/.env.production",
        "dist/data/cms.db",
        own("core", "src/index.ts"),
        own("core", "dist/entries.test.js"),
        own("admin", "e2e/install.spec.ts"),
        own("plugin-map", "tsconfig.json"),
        own("theme-base", "fixtures/page.json"),
      ]),
    ).toEqual([
      "src/main.ts: not on the list of what the archive holds",
      "pnpm-lock.yaml: not on the list of what the archive holds",
      "client/tsconfig.json: not on the list of what the archive holds",
      "dist/test-data/zip.js: a test, a fixture or a source, never in the archive",
      "dist/backup/site.test.js: a test, a fixture or a source, never in the archive",
      "deploy/.env: never in the archive",
      "node_modules/.pnpm/x/node_modules/x/.env.production: never in the archive",
      "dist/data/cms.db: never in the archive",
      `${own("core", "src/index.ts")}: a test, a fixture or a source, never in the archive`,
      `${own("core", "dist/entries.test.js")}: a test, a fixture or a source, never in the archive`,
      `${own("admin", "e2e/install.spec.ts")}: a test, a fixture or a source, never in the archive`,
      `${own("plugin-map", "tsconfig.json")}: not part of a CoreLeaf package's build`,
      `${own("theme-base", "fixtures/page.json")}: a test, a fixture or a source, never in the archive`,
    ]);
  });

  it("lists files and links, not the folders they are in", () => {
    const dir = folder({ "dist/main.js": "", "node_modules/.pnpm/a/x.js": "" });
    symlinkSync(".pnpm/a", join(dir, "node_modules/a"));
    expect(listFiles(dir).sort()).toEqual([
      "dist/main.js",
      "node_modules/.pnpm/a/x.js",
      "node_modules/a",
    ]);
  });
});

describe("the third parties' licenses", () => {
  it("lists each package once, with its license file, and leaves CoreLeaf's out", () => {
    const dir = folder({
      [`${STORE}/zod@4.6.7/node_modules/zod/package.json`]:
        '{"name":"zod","version":"4.6.7","license":"MIT"}',
      [`${STORE}/zod@4.6.7/node_modules/zod/LICENSE`]: "MIT License, zod's authors",
      [`${STORE}/@scope+lib@1.0.0/node_modules/@scope/lib/package.json`]:
        '{"name":"@scope/lib","version":"1.0.0"}',
      [`${STORE}/@coreleaf+core@file/node_modules/@coreleaf/core/package.json`]:
        '{"name":"@coreleaf/core","version":"0.4.0"}',
    });
    // The same package, linked from another one's folder: listed once.
    mkdirSync(join(dir, `${STORE}/hono@4/node_modules`), { recursive: true });
    symlinkSync(
      join(dir, `${STORE}/zod@4.6.7/node_modules/zod`),
      join(dir, `${STORE}/hono@4/node_modules/zod`),
    );
    const text = thirdPartyLicenses(join(dir, "node_modules"));
    expect(text).toContain("their licenses (2)");
    expect(text).toContain("zod@4.6.7 (MIT)\n\nMIT License, zod's authors");
    expect(text).toContain("@scope/lib@1.0.0 (see its files)\n\n(no license file in the package)");
    expect(text).not.toContain("@coreleaf");
  });
});
