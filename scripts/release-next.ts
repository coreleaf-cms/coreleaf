// For the update test of the release archive (ADR 0061): `node
// scripts/release-next.ts <folder of an archive and its SHA256SUMS>` writes,
// next to them, the archive of a later version: the same CMS, its version
// suffixed `-next`, with one more core migration, so that starting it has a
// migration pending. It is never published. CI installs the first version,
// updates to this one with the guide's steps, and goes back.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The migration the next version adds: a table nothing else uses. */
export const NEXT_MIGRATION = "29990101000000_release_check";
export const NEXT_TABLE = "cms_release_check";

function next(folder: string): void {
  const archive = readdirSync(folder).find(
    (name) => /^coreleaf-.+\.tar\.gz$/.test(name) && !name.includes("-next-"),
  );
  if (archive === undefined) throw new Error(`No release archive in ${folder}`);
  const match = /^coreleaf-(.+)-([a-z0-9]+-[a-z0-9]+)\.tar\.gz$/.exec(archive);
  if (match?.[1] === undefined || match[2] === undefined)
    throw new Error(`Not an archive's name: ${archive}`);
  const [version, platform] = [match[1], match[2]];
  const nextVersion = `${version}-next`;
  const work = mkdtempSync(join(tmpdir(), "cms-release-next-"));
  try {
    execFileSync("tar", ["-xzf", join(folder, archive), "-C", work]);
    const root = join(work, `coreleaf-${nextVersion}`);
    execFileSync("mv", [join(work, `coreleaf-${version}`), root]);

    const migration = join(root, "node_modules/@coreleaf/db/migrations/sqlite", NEXT_MIGRATION);
    mkdirSync(migration, { recursive: true });
    writeFileSync(
      join(migration, "migration.sql"),
      `CREATE TABLE \`${NEXT_TABLE}\` (\`id\` integer PRIMARY KEY);\n`,
    );

    // The CMS's version is the core's (`CMS_VERSION`); the archive's package says the same.
    for (const file of ["package.json", "node_modules/@coreleaf/core/package.json"]) {
      const manifest = JSON.parse(readFileSync(join(root, file), "utf8"));
      writeFileSync(
        join(root, file),
        `${JSON.stringify({ ...manifest, version: nextVersion }, null, 2)}\n`,
      );
    }
    const stamp = readFileSync(join(root, "VERSION"), "utf8").replace(
      /^version=.*$/m,
      `version=${nextVersion}`,
    );
    writeFileSync(join(root, "VERSION"), stamp);

    const name = `coreleaf-${nextVersion}-${platform}.tar.gz`;
    execFileSync("tar", ["-czf", join(folder, name), "-C", work, `coreleaf-${nextVersion}`]);
    const sum = createHash("sha256")
      .update(readFileSync(join(folder, name)))
      .digest("hex");
    writeFileSync(
      join(folder, "SHA256SUMS"),
      `${readFileSync(join(folder, "SHA256SUMS"), "utf8")}${sum}  ${name}\n`,
    );
    console.log(`Wrote ${name}, version ${nextVersion}, with the migration ${NEXT_MIGRATION}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [folder] = process.argv.slice(2);
  if (folder === undefined) {
    console.error("Usage: node scripts/release-next.ts <folder of an archive and its SHA256SUMS>");
    process.exit(1);
  }
  next(folder);
}
