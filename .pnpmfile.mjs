// pnpm's hooks for this workspace. Only one: what a package's package.json
// looks like inside its tarball (ADR 0062).
//
// Every package is `"private": true` in the monorepo, so nothing publishes it
// by accident (`pnpm publish -r`); its tarball drops the flag, so the very
// tarball tested is the one scripts/publish.ts publishes.
//
// In the monorepo every `exports` entry has a "development" condition that
// points at `src/*.ts`, so Node and Vite run the sources without a build.
// A tarball has no `src/`: a published package with that condition would
// send a site's Vite, or anyone running Node with --conditions=development,
// to files that do not exist. The condition is dropped when packing, and
// scripts/packages.ts checks that every target left exists in the tarball.

/** @param {unknown} value */
function withoutDevelopment(value) {
  if (Array.isArray(value)) return value.map(withoutDevelopment);
  if (value === null || typeof value !== "object") return value;
  const out = {};
  for (const [key, inner] of Object.entries(value)) {
    if (key === "development") continue;
    out[key] = withoutDevelopment(inner);
  }
  return out;
}

export const hooks = {
  /** @param {Record<string, unknown>} pkg */
  beforePacking(pkg) {
    if (pkg.exports !== undefined) pkg.exports = withoutDevelopment(pkg.exports);
    delete pkg.private;
    return pkg;
  },
};
