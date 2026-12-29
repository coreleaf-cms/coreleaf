import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkBoundaries, lockfileProblems } from "./check-boundaries.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * A pnpm 9 lockfile, as pnpm writes it: each workspace's dependencies
 * (a version, or `link:` to another workspace), then each snapshot's.
 */
function lock(
  importers: Record<string, Record<string, string>>,
  snapshots: Record<string, Record<string, string>> = {},
): string {
  const lines = ["lockfileVersion: '9.0'", "", "importers:", ""];
  for (const [path, dependencies] of Object.entries(importers)) {
    lines.push(`  ${path}:`, "    dependencies:");
    for (const [name, version] of Object.entries(dependencies)) {
      lines.push(
        `      '${name}':`,
        `        specifier: ${version}`,
        `        version: ${version}`,
      );
    }
    lines.push("");
  }
  lines.push("packages:", "");
  for (const key of Object.keys(snapshots)) lines.push(`  '${key}':`, "    resolution: {}", "");
  lines.push("snapshots:", "");
  for (const [key, dependencies] of Object.entries(snapshots)) {
    const entries = Object.entries(dependencies);
    if (entries.length === 0) {
      lines.push(`  '${key}': {}`, "");
      continue;
    }
    lines.push(`  '${key}':`, "    dependencies:");
    for (const [name, version] of entries) lines.push(`      '${name}': ${version}`);
    lines.push("");
  }
  return lines.join("\n");
}

const LOCK_ONE = lock({ "packages/render": { preact: "11.2.0" } }, { "preact@11.2.0": {} });

/** A repository with only `packages/render`, its manifest and one source file. */
function repo(options: {
  dependencies?: Record<string, string>;
  source?: string;
  lockfile?: string;
}) {
  const root = mkdtempSync(join(tmpdir(), "cms-boundaries-"));
  dirs.push(root);
  mkdirSync(join(root, "packages/render/src"), { recursive: true });
  writeFileSync(
    join(root, "packages/render/package.json"),
    JSON.stringify({
      name: "@coreleaf/render",
      dependencies: options.dependencies ?? { "@coreleaf/schema": "workspace:*", preact: "11.2.0" },
    }),
  );
  writeFileSync(
    join(root, "packages/render/src/index.ts"),
    options.source ??
      'import { h } from "preact";\nimport { isSafeHref } from "@coreleaf/schema";\n',
  );
  writeFileSync(join(root, "pnpm-lock.yaml"), options.lockfile ?? LOCK_ONE);
  return root;
}

describe("check-boundaries", () => {
  it("passes a repository within the boundaries", () => {
    expect(checkBoundaries(repo({}))).toEqual([]);
  });

  it("fails with two copies of preact or prosemirror-model", () => {
    const lockfile = lock(
      {
        "packages/render": { preact: "11.2.0", "prosemirror-model": "1.25.13" },
        "packages/editor": { "old-thing": "1.0.0" },
      },
      {
        "preact@11.2.0": {},
        "prosemirror-model@1.25.13": {},
        // Reached through another package, not as a direct dependency.
        "old-thing@1.0.0": { preact: "10.29.0", "prosemirror-model": "1.25.12" },
        "preact@10.29.0": {},
        "prosemirror-model@1.25.12": {},
      },
    );
    const problems = lockfileProblems(lockfile);
    expect(problems).toHaveLength(2);
    expect(problems.join("\n")).toMatch(/2 versions of preact \(10\.29\.0, 11\.2\.0\)/);
    expect(problems.join("\n")).toMatch(/2 versions of prosemirror-model/);
    expect(checkBoundaries(repo({ lockfile }))).toHaveLength(2);
  });

  it("fails with two copies of es-module-lexer", () => {
    const lockfile = lock(
      {
        "packages/core": { "es-module-lexer": "2.3.2" },
        "apps/server": { "es-module-lexer": "1.7.0" },
      },
      { "es-module-lexer@2.3.2": {}, "es-module-lexer@1.7.0": {} },
    );
    expect(lockfileProblems(lockfile)).toEqual([
      expect.stringMatching(
        /^pnpm-lock\.yaml has 2 versions of es-module-lexer \(1\.7\.0, 2\.3\.2\); `cms check`/,
      ),
    ]);
  });

  it("fails with two copies of yauzl", () => {
    const lockfile = lock(
      { "packages/core": { yauzl: "3.4.0" }, "apps/server": { yauzl: "2.10.0" } },
      { "yauzl@3.4.0": {}, "yauzl@2.10.0": {} },
    );
    expect(lockfileProblems(lockfile)).toEqual([
      expect.stringMatching(
        /^pnpm-lock\.yaml has 2 versions of yauzl \(2\.10\.0, 3\.4\.0\); uploads/,
      ),
    ]);
  });

  /** The core with its audited lexer, the server on the core, and the docs' Astro with another. */
  const docsLock = (serverDependencies: Record<string, string> = {}) =>
    lock(
      {
        "packages/core": { "es-module-lexer": "2.3.2" },
        "apps/server": { "@coreleaf/core": "link:../../packages/core", ...serverDependencies },
        "apps/docs": { astro: "7.5.2(@types/node@26.6.11)" },
      },
      {
        "es-module-lexer@2.3.2": {},
        "astro@7.5.2(@types/node@26.6.11)": { "es-module-lexer": "3.0.6" },
        "es-module-lexer@3.0.6": {},
        "some-tool@1.0.0": { "es-module-lexer": "3.0.6" },
      },
    );

  it("leaves out what only a tooling workspace reaches: the docs' es-module-lexer 3", () => {
    expect(lockfileProblems(docsLock())).toEqual([]);
    // Without the exclusion, the same lockfile fails.
    expect(lockfileProblems(docsLock(), [])).toEqual([
      expect.stringMatching(/2 versions of es-module-lexer \(2\.3\.2, 3\.0\.6\)/),
    ]);
  });

  it("fails when what ships reaches that other copy too", () => {
    // The server, through a package of its own.
    expect(lockfileProblems(docsLock({ "some-tool": "1.0.0" }))).toEqual([
      expect.stringMatching(/2 versions of es-module-lexer \(2\.3\.2, 3\.0\.6\)/),
    ]);
    // The core, directly.
    const core = lock(
      { "packages/core": { "es-module-lexer": "3.0.6", other: "1.0.0" }, "apps/docs": {} },
      {
        "es-module-lexer@3.0.6": {},
        "other@1.0.0": { "es-module-lexer": "2.3.2" },
        "es-module-lexer@2.3.2": {},
      },
    );
    expect(lockfileProblems(core)).toEqual([
      expect.stringMatching(/2 versions of es-module-lexer \(2\.3\.2, 3\.0\.6\)/),
    ]);
  });

  it("refuses a shipped workspace that depends on a tooling one, directly or through another", () => {
    const lockfile = lock({
      "packages/core": { "@coreleaf/docs": "link:../../apps/docs" },
      "apps/server": { "@coreleaf/core": "link:../../packages/core" },
      "apps/docs": {},
    });
    expect(lockfileProblems(lockfile)).toEqual([
      "packages/core depends on apps/docs, a tooling workspace: nothing that ships may depend on one",
      "apps/server depends on apps/docs, a tooling workspace: nothing that ships may depend on one",
    ]);
  });

  it("does not mistake preact-render-to-string for a second preact", () => {
    const lockfile = lock(
      { "packages/render": { preact: "11.2.0", "preact-render-to-string": "6.8.3" } },
      { "preact@11.2.0": {}, "preact-render-to-string@6.8.3": { preact: "11.2.0" } },
    );
    expect(lockfileProblems(lockfile)).toEqual([]);
  });

  it("fails when @coreleaf/render imports a forbidden package", () => {
    for (const forbidden of ["@coreleaf/db", "@coreleaf/core", "coreleaf", "hono", "node:fs"]) {
      const problems = checkBoundaries(repo({ source: `import x from "${forbidden}";\n` }));
      expect(problems).toEqual([
        `packages/render/src/index.ts imports "${forbidden}"; only @coreleaf/schema, preact and liquidjs are allowed`,
      ]);
    }
    const dynamic = checkBoundaries(repo({ source: 'const db = await import("@coreleaf/db");\n' }));
    expect(dynamic).toHaveLength(1);
  });

  it("lets @coreleaf/render depend on and import liquidjs, with one copy in the lockfile", () => {
    const source = 'import { Liquid } from "liquidjs";\n';
    const dependencies = { preact: "11.2.0", liquidjs: "10.31.0" };
    expect(checkBoundaries(repo({ dependencies, source }))).toEqual([]);
    const lockfile = lock(
      { "packages/render": { liquidjs: "10.31.0" }, "apps/server": { liquidjs: "10.30.1" } },
      { "liquidjs@10.31.0": {}, "liquidjs@10.30.1": {} },
    );
    expect(lockfileProblems(lockfile)).toEqual([
      expect.stringMatching(/^pnpm-lock\.yaml has 2 versions of liquidjs \(10\.30\.1, 10\.31\.0\)/),
    ]);
  });

  it("keeps nodemailer in the server, and only its mailer and SMTP transport (ADR 0059)", () => {
    const outside = checkBoundaries(
      repo({
        dependencies: {
          "@coreleaf/schema": "workspace:*",
          preact: "11.2.0",
          nodemailer: "10.6.10",
        },
        source: 'import Mail from "nodemailer/lib/mailer";\n',
      }),
    );
    // The render's own rule refuses it too; these are the mail rule's.
    expect(outside.filter((problem) => problem.includes("sends mail"))).toEqual([
      'packages/render/package.json: dependencies has "nodemailer"; only apps/server sends mail (ADR 0059)',
      'packages/render/src/index.ts imports "nodemailer/lib/mailer"; only apps/server sends mail (ADR 0059)',
    ]);
    const root = repo({});
    mkdirSync(join(root, "apps/server/src"), { recursive: true });
    writeFileSync(join(root, "apps/server/package.json"), JSON.stringify({ name: "coreleaf" }));
    writeFileSync(
      join(root, "apps/server/src/mail.ts"),
      'import Mail from "nodemailer/lib/mailer";\nimport SMTPTransport from "nodemailer/lib/smtp-transport";\n',
    );
    expect(checkBoundaries(root)).toEqual([]);
    writeFileSync(
      join(root, "apps/server/src/mail.ts"),
      'import { createTransport } from "nodemailer";\n',
    );
    expect(checkBoundaries(root)).toEqual([
      'apps/server/src/mail.ts imports "nodemailer"; import only nodemailer/lib/mailer and nodemailer/lib/smtp-transport (ADR 0059)',
    ]);
  });

  it("fails when a server package imports commander, which liquidjs installs for its command line", () => {
    const problems = checkBoundaries(repo({ source: 'import { program } from "commander";\n' }));
    expect(problems).toContain(
      'packages/render/src/index.ts imports "commander", which liquidjs installs for its command line only',
    );
  });

  it("fails when @coreleaf/render depends on a forbidden package", () => {
    const problems = checkBoundaries(
      repo({ dependencies: { preact: "11.2.0", "@coreleaf/core": "workspace:*" } }),
    );
    expect(problems).toEqual([
      'packages/render/package.json: dependencies has "@coreleaf/core"; only @coreleaf/schema, preact and liquidjs are allowed',
    ]);
  });

  it("fails when the core, the render or the server names a bundled plugin's slug (ADR 0046)", () => {
    const root = repo({
      source: [
        'import { h } from "preact";',
        '// The posts page: "posts" in a comment does not count.',
        "/* Nor 'pages' here. */",
        'const index = "posts";',
        'export const kinds = [\'tags\', "tagged", "post"];',
        "",
      ].join("\n"),
    });
    mkdirSync(join(root, "packages/core/src"), { recursive: true });
    writeFileSync(join(root, "packages/core/src/reading.ts"), 'export const front = "pages";\n');
    writeFileSync(join(root, "packages/core/src/reading.test.ts"), 'const pages = "pages";\n');
    writeFileSync(join(root, "packages/core/src/built-ins.ts"), 'export const slug = "posts";\n');
    mkdirSync(join(root, "apps/server/src"), { recursive: true });
    writeFileSync(join(root, "apps/server/src/e2e-site.ts"), 'await create("tags");\n');
    writeFileSync(
      join(root, "apps/server/src/feeds.ts"),
      'export const url = "https://example.com"; // "categories" after a URL\n',
    );
    expect(checkBoundaries(root)).toEqual([
      'packages/core/src/reading.ts:1 names "pages", a slug of a bundled plugin; depend on a role the definition declares (ADR 0046)',
      'packages/render/src/index.ts:4 names "posts", a slug of a bundled plugin; depend on a role the definition declares (ADR 0046)',
      'packages/render/src/index.ts:5 names "tags", a slug of a bundled plugin; depend on a role the definition declares (ADR 0046)',
    ]);
  });

  it("fails when the render or a theme uses dangerouslySetInnerHTML, through h() too", () => {
    const source =
      'import { h } from "preact";\nh("div", { dangerouslySetInnerHTML: { __html: "x" } });\n';
    expect(checkBoundaries(repo({ source }))).toEqual([
      "packages/render/src/index.ts uses dangerouslySetInnerHTML; rich text and themes never insert raw HTML",
    ]);
    const root = repo({});
    mkdirSync(join(root, "themes/base/src/templates"), { recursive: true });
    writeFileSync(
      join(root, "themes/base/src/templates/single.tsx"),
      "export const Single = () => <div dangerouslySetInnerHTML={{ __html: '' }} />;\n",
    );
    expect(checkBoundaries(root)).toEqual([
      "themes/base/src/templates/single.tsx uses dangerouslySetInnerHTML; rich text and themes never insert raw HTML",
    ]);
  });

  it("fails when a bundled plugin imports more than the public API, or the core depends on one", () => {
    const root = repo({});
    mkdirSync(join(root, "plugins/sections/src"), { recursive: true });
    writeFileSync(
      join(root, "plugins/sections/package.json"),
      JSON.stringify({ name: "@coreleaf/plugin-sections" }),
    );
    writeFileSync(
      join(root, "plugins/sections/src/index.ts"),
      'import { h } from "preact";\nimport { definePlugin } from "@coreleaf/plugin-kit";\n',
    );
    // Its tests may read what they like.
    writeFileSync(
      join(root, "plugins/sections/src/index.test.ts"),
      'import { createBaseContentRegistry } from "@coreleaf/schema";\n',
    );
    expect(checkBoundaries(root)).toEqual([]);
    writeFileSync(
      join(root, "plugins/sections/src/deep.ts"),
      'import { createPlugins } from "@coreleaf/core";\nh("div", { dangerouslySetInnerHTML: { __html: "" } });\n',
    );
    mkdirSync(join(root, "packages/core"), { recursive: true });
    writeFileSync(
      join(root, "packages/core/package.json"),
      JSON.stringify({
        name: "@coreleaf/core",
        dependencies: { "@coreleaf/plugin-sections": "workspace:*" },
      }),
    );
    expect(checkBoundaries(root)).toEqual([
      "plugins/sections/src/deep.ts uses dangerouslySetInnerHTML; rich text and themes never insert raw HTML",
      'plugins/sections/src/deep.ts imports "@coreleaf/core"; a bundled plugin uses only @coreleaf/plugin-kit, preact and zod',
      'packages/core/package.json: dependencies has "@coreleaf/plugin-sections"; the core never depends on a plugin',
    ]);
  });

  it("keeps a test fixture an upload: private, its imports an upload's, no package depending on it", () => {
    const root = repo({});
    mkdirSync(join(root, "fixtures/plugin-book/src/client"), { recursive: true });
    writeFileSync(
      join(root, "fixtures/plugin-book/package.json"),
      JSON.stringify({ name: "@coreleaf/fixture-book", private: true }),
    );
    writeFileSync(
      join(root, "fixtures/plugin-book/src/index.ts"),
      'import { z } from "zod";\nimport { definePlugin } from "@coreleaf/plugin-kit";\n',
    );
    writeFileSync(
      join(root, "fixtures/plugin-book/src/client/counter.ts"),
      'import { useState } from "preact/hooks";\n',
    );
    writeFileSync(
      join(root, "fixtures/plugin-book/src/index.test.ts"),
      'import { createBaseContentRegistry } from "@coreleaf/schema";\n',
    );
    expect(checkBoundaries(root)).toEqual([]);
    writeFileSync(
      join(root, "fixtures/plugin-book/package.json"),
      JSON.stringify({ name: "@coreleaf/fixture-book" }),
    );
    writeFileSync(
      join(root, "fixtures/plugin-book/src/deep.ts"),
      'import { createPlugins } from "@coreleaf/core";\n',
    );
    writeFileSync(
      join(root, "fixtures/plugin-book/src/client/kit.ts"),
      'import { HoneypotField } from "@coreleaf/plugin-kit";\n',
    );
    mkdirSync(join(root, "apps/server"), { recursive: true });
    writeFileSync(
      join(root, "apps/server/package.json"),
      JSON.stringify({
        name: "coreleaf",
        devDependencies: { "@coreleaf/fixture-book": "workspace:*" },
      }),
    );
    expect(checkBoundaries(root).sort()).toEqual(
      [
        "fixtures/plugin-book/package.json is not private; a test fixture is never published",
        'fixtures/plugin-book/src/client/kit.ts imports "@coreleaf/plugin-kit"; a test fixture imports what an upload may: its browser code, preact',
        'fixtures/plugin-book/src/deep.ts imports "@coreleaf/core"; a test fixture imports what an upload may: @coreleaf/plugin-kit, preact and zod',
        'apps/server/package.json: devDependencies has "@coreleaf/fixture-book"; no package depends on a test fixture',
      ].sort(),
    );
  });

  it("lets only the map's browser code import what its island bundles", () => {
    const root = repo({});
    mkdirSync(join(root, "plugins/map/src/client"), { recursive: true });
    writeFileSync(
      join(root, "plugins/map/package.json"),
      JSON.stringify({ name: "@coreleaf/plugin-map" }),
    );
    writeFileSync(
      join(root, "plugins/map/src/index.ts"),
      'import { z } from "zod";\nimport { definePlugin } from "@coreleaf/plugin-kit";\n',
    );
    writeFileSync(
      join(root, "plugins/map/src/client/map.ts"),
      'import { map } from "leaflet/dist/leaflet-src.esm.js";\nimport { h } from "preact";\n',
    );
    expect(checkBoundaries(root)).toEqual([]);
    // Its server code never does, nor another plugin's browser code.
    writeFileSync(join(root, "plugins/map/src/server.ts"), 'import L from "leaflet";\n');
    mkdirSync(join(root, "plugins/sections/src/client"), { recursive: true });
    writeFileSync(
      join(root, "plugins/sections/package.json"),
      JSON.stringify({ name: "@coreleaf/plugin-sections" }),
    );
    writeFileSync(join(root, "plugins/sections/src/client/x.ts"), 'import L from "leaflet";\n');
    expect(checkBoundaries(root)).toEqual([
      'plugins/map/src/server.ts imports "leaflet"; a bundled plugin uses only @coreleaf/plugin-kit, preact and zod',
      'plugins/sections/src/client/x.ts imports "leaflet"; a bundled plugin uses only @coreleaf/plugin-kit, preact and zod, and what its islands bundle',
    ]);
  });

  it("lets a plugin's admin code import only what the admin's import map shares (ADR 0037)", () => {
    const root = repo({});
    mkdirSync(join(root, "plugins/forms/src/admin"), { recursive: true });
    writeFileSync(
      join(root, "plugins/forms/package.json"),
      JSON.stringify({ name: "@coreleaf/plugin-forms" }),
    );
    writeFileSync(
      join(root, "plugins/forms/src/admin/page.tsx"),
      'import { useState } from "react";\nimport { jsx } from "react/jsx-runtime";\nimport { Button } from "@coreleaf/admin-ui";\nimport type { Form } from "../definition.ts";\n',
    );
    expect(checkBoundaries(root)).toEqual([]);
    // Not the server's names, which its build would bundle; nor React in its server code.
    writeFileSync(join(root, "plugins/forms/src/admin/check.ts"), 'import { z } from "zod";\n');
    writeFileSync(join(root, "plugins/forms/src/index.ts"), 'import { useState } from "react";\n');
    // Sorted: the order of a folder's files is the file system's.
    expect(checkBoundaries(root).sort()).toEqual([
      'plugins/forms/src/admin/check.ts imports "zod"; a bundled plugin\'s admin code imports only react, react/jsx-runtime, react-dom and @coreleaf/admin-ui (ADR 0037)',
      'plugins/forms/src/index.ts imports "react"; a bundled plugin uses only @coreleaf/plugin-kit, preact and zod',
    ]);
  });

  it("refuses two versions of leaflet in the lockfile", () => {
    const lockfile = lock(
      { "plugins/map": { leaflet: "1.9.4" }, "apps/admin": { leaflet: "2.0.0-beta.6" } },
      { "leaflet@1.9.4": {}, "leaflet@2.0.0-beta.6": {} },
    );
    expect(lockfileProblems(lockfile)).toEqual([
      "pnpm-lock.yaml has 2 versions of leaflet (1.9.4, 2.0.0-beta.6); the map plugin bundles it in its island: one audited copy (phase 4 step 5c)",
    ]);
  });
});
