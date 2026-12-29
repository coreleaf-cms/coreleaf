// Packs a test fixture's edition as the zip an author would upload (phase 4
// task 6): `node scripts/pack-plugin.ts <fixture folder> <edition> <out.zip>`.
// Internal, for CI and the end-to-end tests; never kept in the repository.
// Authors pack with `cms pack` (the alpha's task 2), whose zip code this uses:
// deterministic, entries sorted by path, a fixed date and mode.
//
// What goes in: `manifests/<edition>/plugin.json` and `package.json`, static
// in the repository; every file the build made in `dist/<edition>/`, as
// `dist/`; the manifest's other assets (its stylesheets), from the fixture.
//
// A theme has nothing to build (ADR 0058): `node scripts/pack-plugin.ts
// --theme <folder> <out.zip>` packs its files as they are. A theme its author
// builds with a tool (fixtures/theme-tailwind) keeps the tool's files out:
// its `package.json` and its sources in `src/`, and the monorepo's
// `turbo.json`; what the build wrote goes in.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  filesIn,
  themeEntries,
  type ZipEntry,
  zipBytes,
} from "../apps/server/src/commands/pack.ts";

export { themeEntries, type ZipEntry, zipBytes };

/**
 * The entries of a fixture's edition, built in `dist` (or another folder of
 * builds): its static manifests, its build as `dist/`, its other assets.
 */
export function fixtureEntries(fixture: string, edition: string, builds?: string): ZipEntry[] {
  const manifests = join(fixture, "manifests", edition);
  const built = join(builds ?? join(fixture, "dist"), edition);
  const manifest = JSON.parse(readFileSync(join(manifests, "plugin.json"), "utf8")) as {
    assets?: { path: string }[];
  };
  const entries: ZipEntry[] = [
    { path: "plugin.json", data: readFileSync(join(manifests, "plugin.json")) },
    { path: "package.json", data: readFileSync(join(manifests, "package.json")) },
    ...filesIn(built).map((file) => ({
      path: `dist/${file}`,
      data: readFileSync(join(built, file)),
    })),
  ];
  for (const { path } of manifest.assets ?? []) {
    const file = path.replace(/^\.\//, "");
    if (file.startsWith("dist/")) continue;
    entries.push({ path: file, data: readFileSync(join(fixture, file)) });
  }
  return entries;
}

if (import.meta.main && process.argv[2] === "--theme") {
  const [, folder, out] = process.argv.slice(2);
  if (folder === undefined || out === undefined) {
    console.error("Usage: node scripts/pack-plugin.ts --theme <theme folder> <out.zip>");
    process.exit(1);
  }
  const zip = zipBytes(themeEntries(resolve(folder)));
  writeFileSync(resolve(out), zip);
  console.log(`Packed ${folder} into ${out} (${zip.length} bytes)`);
} else if (import.meta.main) {
  const [fixture, edition, out] = process.argv.slice(2);
  if (fixture === undefined || edition === undefined || out === undefined) {
    console.error("Usage: node scripts/pack-plugin.ts <fixture folder> <edition> <out.zip>");
    process.exit(1);
  }
  const zip = zipBytes(fixtureEntries(resolve(fixture), edition));
  writeFileSync(resolve(out), zip);
  console.log(`Packed ${fixture} ${edition} into ${out} (${zip.length} bytes)`);
}
