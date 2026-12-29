import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { describe, expect, it } from "vitest";
import { run } from "../cli.ts";
import { bootTestServer, SECRET, testFolder } from "../test-helpers.ts";
import { createBackup } from "./create.ts";
import { BackupChecksumsSchema, BackupManifestSchema } from "./manifest.ts";
import { site } from "./site.test-data.ts";
import { backupSourceOf } from "./source.ts";

const system = { actor: SYSTEM_ACTOR };

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function extract(file: string): string {
  const out = join(testFolder(), "out");
  mkdirSync(out);
  execFileSync("tar", ["-xzf", file, "-C", out]);
  return out;
}

describe("cms backup (ADR 0060)", () => {
  it("copies a running site into a tar.gz the system's tar opens, with mode 600 and no key", async () => {
    const { folder, dataDir, server, key, media, pdf } = await site();
    const file = join(folder, "site.tar.gz");
    const result = await createBackup(await backupSourceOf(server), {
      file,
      includeBucketMedia: false,
    });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(result.missingMedia).toEqual([]);

    const listed = execFileSync("tar", ["-tzf", file], { encoding: "utf8" }).trim().split("\n");
    expect(listed[0]).toBe("manifest.json");
    expect(listed.at(-1)).toBe("checksums.json");
    expect(listed).toContain("database/cms.db");
    expect(listed).toContain("site/cms.config.ts");
    expect(listed).toContain("site/config-export/settings.json");
    expect(listed).toContain(`media/local/${media.storageKey}`);
    expect(listed.some((path) => path.startsWith("packages/plugins/@acme/notes/"))).toBe(true);
    expect(listed.some((path) => /encryption\.key|backups\/|snapshots\/|tmp\//.test(path))).toBe(
      false,
    );

    const out = extract(file);
    const manifest = BackupManifestSchema.parse(
      JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")),
    );
    expect(manifest.encryptionKeyId).toBe(key.key?.id);
    expect(manifest.environment).toEqual(["CMS_SMTP_PASS", "CMS_SMTP_USER"]);
    expect(manifest.plugins).toContainEqual({
      name: "@acme/notes",
      version: "1.0.0",
      status: "active",
      uploaded: true,
    });
    expect(manifest.storage).toEqual({ id: "local", includesBucketMedia: false });

    const checksums = BackupChecksumsSchema.parse(
      JSON.parse(readFileSync(join(out, "checksums.json"), "utf8")),
    );
    expect(checksums.manifest).toBe(sha256(readFileSync(join(out, "manifest.json"))));
    for (const [path, hash] of Object.entries(checksums.files)) {
      expect(sha256(readFileSync(join(out, path))), path).toBe(hash);
    }
    expect(readFileSync(join(out, "media/local", media.storageKey))).toEqual(Buffer.from(pdf));

    // The key's bytes are nowhere in the archive.
    const keyText = readFileSync(join(dataDir, "encryption.key"), "utf8").trim();
    const everything = execFileSync("tar", ["-xzOf", file]).toString("latin1");
    expect(everything.includes(keyText)).toBe(false);

    // The copied database is the site's: another server reads its setting.
    const copy = await bootTestServer({
      CMS_DATABASE_URL: `sqlite:${join(out, "database/cms.db")}`,
    });
    const settings = await copy.settings.list(system);
    expect(settings.find((setting) => setting.key === "siteName")?.value).toBe("Leaf & Co");
  });

  it("stops, writing nothing, when the package of a plugin in use is gone", async () => {
    const { folder, dataDir, server } = await site();
    const source = await backupSourceOf(server);
    execFileSync("rm", ["-rf", join(dataDir, "plugins", "@acme", "notes", "1.0.0")]);
    const file = join(folder, "site.tar.gz");
    await expect(createBackup(source, { file, includeBucketMedia: false })).rejects.toThrow(
      "The plugin @acme/notes 1.0.0 is in use, but its package is missing",
    );
    expect(existsSync(file)).toBe(false);
  });

  it("stops before copying when there is not enough free space, and never writes over a file", async () => {
    const { folder, server } = await site();
    const source = await backupSourceOf(server);
    const file = join(folder, "site.tar.gz");
    await expect(
      createBackup(source, { file, includeBucketMedia: false, freeBytes: () => 1024 }),
    ).rejects.toThrow("Not enough free space");
    expect(readdirSync(folder).filter((name) => name.includes("site.tar.gz"))).toEqual([]);
    writeFileSync(file, "mine");
    await expect(createBackup(source, { file, includeBucketMedia: false })).rejects.toThrow(
      "exists: choose another file name",
    );
    expect(readFileSync(file, "utf8")).toBe("mine");
  });

  it("runs from the command line, relative to where it was typed", async () => {
    const folder = testFolder();
    const env = {
      CMS_AUTH_SECRET: SECRET,
      CMS_DATA_DIR: join(folder, "data"),
      CMS_SITE_DIR: folder,
      INIT_CWD: folder,
    };
    const result = await run(["backup", "site.tar.gz"], env, new PassThrough());
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain(`Backed up the site to ${join(folder, "site.tar.gz")}`);
    expect(result.output).toContain("The site has no encryption key");
    expect(statSync(join(folder, "site.tar.gz")).mode & 0o777).toBe(0o600);
    await expect(
      run(["backup", "other.tar.gz", "--media"], env, new PassThrough()),
    ).rejects.toThrow("Unknown option --media");
  });
});
