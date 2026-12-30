import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createArgs,
  dockerRunArgs,
  EXACT_VERSION,
  INTERNAL_PREFIX,
  installedNames,
  lockfileProblems,
  npmLockForNpm,
  type PackedManifest,
  PUBLIC,
  publishableProblems,
  publishedPackages,
  SHARP_PLATFORMS,
  sameNpmTree,
  setupToken,
  sitePackageJson,
  TOOLS,
  tarballProblems,
} from "./packages.ts";

const internal = (name: string, more: Partial<PackedManifest> = {}): PackedManifest => ({
  name,
  version: "0.6.0",
  description: `${INTERNAL_PREFIX} Its own words.`,
  ...more,
});

describe("what a tarball needs to be published", () => {
  it("is not private, declares a license and holds LICENSE and NOTICE", () => {
    const manifest = internal("@coreleaf/core", { license: "Apache-2.0" });
    expect(publishableProblems(manifest, ["package.json", "LICENSE", "NOTICE"])).toEqual([]);
    expect(
      publishableProblems({ name: "coreleaf", version: "0.6.0", private: true }, ["LICENSE"]),
    ).toEqual([
      "coreleaf: it is still private",
      "coreleaf: it declares no license",
      "coreleaf: NOTICE is not in it",
    ]);
  });
});

describe("what a tarball may hold", () => {
  it("passes a package's build, its list's extras and exact dependencies", () => {
    expect(
      tarballProblems(
        internal("@coreleaf/plugin-map", {
          exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
          dependencies: { "@coreleaf/plugin-kit": "0.6.0" },
          peerDependencies: { preact: "^11.2.0" },
        }),
        [
          "package.json",
          "README.md",
          "dist/index.js",
          "dist/index.d.ts",
          "plugin.json",
          "styles.css",
        ],
      ),
    ).toEqual([]);
  });

  it("refuses tests, fixtures, a tsconfig, a secret and what is not in its list", () => {
    const problems = tarballProblems(internal("@coreleaf/admin-ui"), [
      "src/button.tsx",
      "src/button.test.tsx",
      "dist/test-data/site.js",
      "tsconfig.json",
      ".env",
      "scripts/build.ts",
    ]);
    expect(problems).toEqual([
      "@coreleaf/admin-ui: src/button.test.tsx must not be published",
      "@coreleaf/admin-ui: dist/test-data/site.js must not be published",
      "@coreleaf/admin-ui: tsconfig.json must not be published",
      "@coreleaf/admin-ui: .env must not be published",
      "@coreleaf/admin-ui: scripts/build.ts is not in its list",
    ]);
  });

  it("refuses workspace: specs, ranges outside peerDependencies and a tool as a dependency", () => {
    expect(
      tarballProblems(
        internal("@coreleaf/core", {
          dependencies: { "@coreleaf/db": "workspace:*", zod: "^4.6.7", "drizzle-kit": "1.0.0" },
          optionalDependencies: { sharp: "~0.35.6" },
          peerDependencies: { preact: "workspace:^" },
        }),
        ["dist/index.js"],
      ),
    ).toEqual([
      "@coreleaf/core: dependencies @coreleaf/db is still workspace:*",
      "@coreleaf/core: dependencies zod is ^4.6.7, not an exact version",
      "@coreleaf/core: drizzle-kit is a development tool, not a dependency",
      "@coreleaf/core: optionalDependencies sharp is ~0.35.6, not an exact version",
      "@coreleaf/core: peerDependencies preact is still workspace:^",
    ]);
  });

  it("refuses a development condition and exports or a bin that point outside the tarball", () => {
    expect(
      tarballProblems(
        {
          name: "coreleaf",
          version: "0.6.0",
          bin: { cms: "bin/cms.js" },
          exports: {
            ".": { development: "./src/index.ts", default: "./dist/index.js" },
            "./schemas/*": "./schemas/*",
            "./missing": "./dist/missing.js",
          },
        },
        ["dist/index.js", "schemas/theme.schema.json"],
      ),
    ).toEqual([
      'coreleaf: its exports still have the "development" condition',
      "coreleaf: exports point at ./src/index.ts, which is not in it",
      "coreleaf: exports point at ./dist/missing.js, which is not in it",
      "coreleaf: bin bin/cms.js is not in it",
    ]);
  });

  it("asks only the internal packages to say they have no stable API", () => {
    expect(tarballProblems({ name: "@coreleaf/sdk", version: "0.6.0" }, [])).toEqual([]);
    expect(
      tarballProblems({ name: "@coreleaf/db", version: "0.6.0", description: "The database." }, []),
    ).toHaveLength(1);
  });
});

describe("the published packages", () => {
  it("are the Changesets fixed group, each a workspace package, the public ones among them", () => {
    const published = publishedPackages();
    const config = JSON.parse(
      readFileSync(join(import.meta.dirname, "../.changeset/config.json"), "utf8"),
    ) as {
      fixed: string[][];
    };
    expect(published.map((p) => p.name)).toEqual(config.fixed[0]);
    for (const name of PUBLIC) expect(published.map((p) => p.name)).toContain(name);
  });

  it("do not depend on a development tool", () => {
    for (const { dir, name } of publishedPackages()) {
      const manifest = JSON.parse(
        readFileSync(join(dir, "package.json"), "utf8"),
      ) as PackedManifest;
      const runtime = { ...manifest.dependencies, ...manifest.optionalDependencies };
      expect(
        Object.keys(runtime).filter((d) => TOOLS.has(d)),
        name,
      ).toEqual([]);
    }
  });
});

describe("a site's installed packages", () => {
  it("are read from pnpm's store folder names", () => {
    expect(
      installedNames([
        ".modules.yaml",
        "lock.yaml",
        "node_modules",
        "@better-auth+core@1.7.29_@better-auth+utils@0.5.1",
        "zod@4.6.7",
        "coreleaf@file+..+packs+coreleaf-0.6.0.tgz_zod@4.6.7",
        "zod@4.6.7_x",
      ]),
    ).toEqual(["@better-auth/core", "coreleaf", "zod"]);
  });
});

describe("a site's lockfiles", () => {
  const local = "http://127.0.0.1:4873/";
  const all = SHARP_PLATFORMS.join("\n");

  it("send npm to npm's registry, not the local one", () => {
    const lock = `{"resolved": "${local}@coreleaf/core/-/core-0.6.0.tgz"}`;
    expect(npmLockForNpm(lock, local)).toBe(
      '{"resolved": "https://registry.npmjs.org/@coreleaf/core/-/core-0.6.0.tgz"}',
    );
  });

  it("must name no local registry and list sharp for every platform", () => {
    expect(lockfileProblems("pnpm-lock.yaml", all)).toEqual([]);
    expect(
      lockfileProblems(
        "pnpm-lock.yaml",
        `${all}\n    resolution: {integrity: sha512-x, tarball: https://registry.npmjs.org/zod/-/zod-4.6.7.tgz}`,
      ),
    ).toEqual(["pnpm-lock.yaml pins tarball URLs"]);
    expect(lockfileProblems("package-lock.json", `${local}\n@img/sharp-linux-x64`)).toEqual([
      "package-lock.json names the local registry",
      ...SHARP_PLATFORMS.slice(1).map((p) => `package-lock.json does not list ${p}`),
    ]);
  });

  it("compare npm's trees by version and integrity, whatever its root entry says", () => {
    const tree = (root: string, version: string) =>
      JSON.stringify({
        name: root,
        packages: { "": { name: root }, "node_modules/zod": { version, integrity: "sha512-x" } },
      });
    expect(sameNpmTree(tree("site", "4.6.7"), tree("my-blog", "4.6.7"))).toBe(true);
    expect(sameNpmTree(tree("site", "4.6.7"), tree("site", "4.6.8"))).toBe(false);
  });
});

describe("the weekly checks", () => {
  it("reads the setup token from the line the server logs", () => {
    const line =
      "No users yet. Install the site at http://127.0.0.1:4000/admin/install#token=Ab-9_x (the link works until 2026-12-28T00:00:00.000Z or the next restart)";
    expect(setupToken(`{"msg":${JSON.stringify(line)}}`)).toBe("Ab-9_x");
    expect(setupToken("Listening on http://127.0.0.1:4000")).toBeNull();
  });

  it("writes a site's package.json from its npm lockfile", () => {
    const lock = JSON.stringify({
      name: "my-site",
      packages: { "": { name: "my-site", dependencies: { coreleaf: "0.6.0" } } },
    });
    expect(JSON.parse(sitePackageJson(lock))).toEqual({
      name: "site",
      private: true,
      type: "module",
      dependencies: { coreleaf: "0.6.0" },
    });
  });
});

describe("a site created from npm", () => {
  it("takes an exact version only, never a range or a tag", () => {
    for (const ok of ["0.6.0", "1.2.3-alpha.1"]) expect(EXACT_VERSION.test(ok)).toBe(true);
    for (const bad of ["latest", "^0.6.0", "0.6", "0.6.0 || 1", "0.6.0; rm -rf /", ""])
      expect(EXACT_VERSION.test(bad)).toBe(false);
  });

  it("names that version and the starter, with npm's separator for npm", () => {
    expect(createArgs("pnpm", "0.6.0", "blog")).toEqual([
      "create",
      "coreleaf@0.6.0",
      "blog",
      "--yes",
      "--starter",
      "blog",
    ]);
    expect(createArgs("npm", "0.6.0", "blank")).toEqual([
      "create",
      "coreleaf@0.6.0",
      "--",
      "blank",
      "--yes",
      "--starter",
      "blank",
    ]);
  });
});

describe("a site's container", () => {
  it("publishes its port on loopback only, mounts the volume at /data and passes the secrets", () => {
    expect(
      dockerRunArgs("site", "image", 4100, "site-data", { CMS_BASE_URL: "http://127.0.0.1:4100" }),
    ).toEqual([
      "run",
      "--detach",
      "--name",
      "site",
      "--publish",
      "127.0.0.1:4100:3000",
      "--volume",
      "site-data:/data",
      "--env",
      "CMS_BASE_URL=http://127.0.0.1:4100",
      "image",
    ]);
  });
});
