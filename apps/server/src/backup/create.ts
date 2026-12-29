import { randomBytes } from "node:crypto";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
} from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import type { ConfigFiles, StorageDriver } from "@coreleaf/core";
import { copySqliteFileInWorker, mediaKeysInSqliteFile } from "@coreleaf/db";
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  type BackupChecksums,
  type BackupManifest,
  BUCKET_MEDIA_FOLDER,
  CHECKSUMS_PATH,
  CONFIG_EXPORT_FOLDER,
  DATABASE_PATH,
  LOCAL_MEDIA_FOLDER,
  MANIFEST_PATH,
  PACKAGES_FOLDER,
  SITE_CONFIG_PATH,
} from "./manifest.ts";
import { createTarWriter, type TarWriter } from "./tar.ts";

/** The folders of `<CMS_DATA_DIR>` a backup holds: the uploaded plugins and themes. */
export const PACKAGE_FOLDERS = ["plugins", "themes"] as const;
const MARGIN_MIN_BYTES = 16 * 1024 * 1024;

/** What a backup reads from a site (ADR 0060): built by `backupSourceOf` in the server. */
export interface BackupSource {
  /** The SQLite database file. */
  databaseFile: string;
  dataDir: string;
  /** The local storage's folder (`CMS_UPLOADS_DIR`), copied whatever the storage. */
  uploadsDir: string;
  /** `cms.config.ts`, copied when it exists. */
  siteConfigFile: string;
  storage: StorageDriver;
  configFiles: ConfigFiles;
  /** The uploaded plugins and theme in use: the backup fails when a package is gone. */
  packagesInUse: readonly { kind: "plugin" | "theme"; name: string; version: string }[];
  manifest: Pick<
    BackupManifest,
    "coreVersion" | "plugins" | "theme" | "encryptionKeyId" | "environment"
  >;
}

export interface BackupOptions {
  /** Where to write the archive; it must not exist. */
  file: string;
  /** Copies the bucket's files too (`--include-bucket-media`). */
  includeBucketMedia: boolean;
  now?: (() => Date) | undefined;
  /** Free bytes of a folder; for tests. */
  freeBytes?: ((folder: string) => number) | undefined;
}

export interface BackupResult {
  file: string;
  bytes: number;
  manifest: BackupManifest;
  /** Media files gone while the backup was made, by storage key. */
  missingMedia: string[];
}

const defaultFreeBytes = (folder: string): number => {
  const stats = statfsSync(folder);
  return Number(stats.bavail) * Number(stats.bsize);
};

const isMissing = (error: unknown) =>
  error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT";

/** Regular files and folders under `root`, as `/` paths; links and anything else are skipped. */
async function* walk(root: string, prefix = ""): AsyncGenerator<{ path: string; folder: boolean }> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(join(root, prefix), { withFileTypes: true });
  } catch (error) {
    if (isMissing(error)) return;
    throw error;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      yield { path, folder: true };
      yield* walk(root, path);
    } else if (entry.isFile()) {
      yield { path, folder: false };
    }
  }
}

async function folderBytes(root: string): Promise<number> {
  let total = 0;
  for await (const entry of walk(root)) {
    if (entry.folder) continue;
    try {
      total += (await stat(join(root, entry.path))).size;
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  return total;
}

/** Adds a file from disk; `false` when it is gone. */
async function addFile(tar: TarWriter, path: string, file: string, hashes: Map<string, string>) {
  let handle: import("node:fs/promises").FileHandle;
  try {
    handle = await open(file, "r");
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
  try {
    const { size } = await handle.stat();
    hashes.set(
      path,
      await tar.file({ path, size, body: handle.createReadStream({ autoClose: false }) }),
    );
    return true;
  } finally {
    await handle.close();
  }
}

function checkSpace(
  folder: string,
  needed: number,
  free: (folder: string) => number,
  what: string,
) {
  const available = free(folder);
  const withMargin = needed + Math.max(Math.ceil(needed / 10), MARGIN_MIN_BYTES);
  if (available < withMargin) {
    throw new Error(
      `Not enough free space for ${what}: ${withMargin} bytes needed in ${folder}, ${available} free. Nothing was written.`,
    );
  }
}

/**
 * Writes a backup of a running SQLite site (ADR 0060): the database copied
 * with `VACUUM INTO` in a worker, then the uploaded packages, the local media
 * and, when asked, the bucket's; the config export and `cms.config.ts` for
 * reference. The encryption key is never written. The archive is created
 * with mode 600 under a temporary name and renamed once complete.
 */
export async function createBackup(
  source: BackupSource,
  options: BackupOptions,
): Promise<BackupResult> {
  const file = resolve(options.file);
  const folder = dirname(file);
  if (existsSync(file)) throw new Error(`${file} exists: choose another file name`);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    throw new Error(`The folder ${folder} does not exist`);
  }
  for (const used of source.packagesInUse) {
    const root = join(source.dataDir, `${used.kind}s`, used.name, used.version);
    if (!existsSync(root) || !existsSync(`${root}.json`)) {
      throw new Error(
        `The ${used.kind} ${used.name} ${used.version} is in use, but its package is missing from ${root}: the backup stopped, since a restore would start without it.`,
      );
    }
  }
  const free = options.freeBytes ?? defaultFreeBytes;
  const now = (options.now ?? (() => new Date()))();
  const temp = join(source.dataDir, "tmp", `backup-${randomBytes(6).toString("hex")}`);
  mkdirSync(temp, { recursive: true, mode: 0o700 });
  const partial = join(folder, `.${basename(file)}.partial-${randomBytes(6).toString("hex")}`);
  let tar: TarWriter | null = null;
  try {
    const databaseBytes = [source.databaseFile, `${source.databaseFile}-wal`]
      .filter((path) => existsSync(path))
      .reduce((total, path) => total + statSync(path).size, 0);
    checkSpace(temp, databaseBytes, free, "the database's copy");
    const database = join(temp, "cms.db");
    await copySqliteFileInWorker(source.databaseFile, database);

    const bucket = options.includeBucketMedia && source.storage.id !== "local";
    let needed = statSync(database).size + (await folderBytes(source.uploadsDir));
    for (const kind of PACKAGE_FOLDERS) needed += await folderBytes(join(source.dataDir, kind));
    const { keys, bytes: bucketBytes } = bucket
      ? mediaKeysInSqliteFile(database, source.storage.id)
      : { keys: [], bytes: 0 };
    needed += bucketBytes;
    checkSpace(folder, needed, free, "the backup");

    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      createdAt: now.toISOString(),
      dialect: "sqlite",
      storage: { id: source.storage.id, includesBucketMedia: bucket },
      siteConfig: existsSync(source.siteConfigFile),
      ...source.manifest,
    };
    const hashes = new Map<string, string>();
    const missingMedia: string[] = [];
    tar = createTarWriter(partial, now);
    const manifestBytes = new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
    const manifestHash = await tar.file({
      path: MANIFEST_PATH,
      size: manifestBytes.length,
      body: manifestBytes,
    });
    if (!(await addFile(tar, DATABASE_PATH, database, hashes))) {
      throw new Error("The database's copy disappeared");
    }
    rmSync(database, { force: true });
    if (manifest.siteConfig) await addFile(tar, SITE_CONFIG_PATH, source.siteConfigFile, hashes);
    for (const [path, text] of [...source.configFiles].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const bytes = new TextEncoder().encode(text);
      const inside = `${CONFIG_EXPORT_FOLDER}/${path}`;
      hashes.set(inside, await tar.file({ path: inside, size: bytes.length, body: bytes }));
    }
    for (const kind of PACKAGE_FOLDERS) {
      const root = join(source.dataDir, kind);
      for await (const entry of walk(root)) {
        const inside = `${PACKAGES_FOLDER}/${kind}/${entry.path}`;
        if (entry.folder) await tar.folder(inside);
        else await addFile(tar, inside, join(root, entry.path), hashes);
      }
    }
    for await (const entry of walk(source.uploadsDir)) {
      const inside = `${LOCAL_MEDIA_FOLDER}/${entry.path}`;
      if (entry.folder) await tar.folder(inside);
      else if (!(await addFile(tar, inside, join(source.uploadsDir, entry.path), hashes))) {
        missingMedia.push(entry.path);
      }
    }
    if (bucket) {
      // One object at a time through a temporary file: the archive needs its size first.
      const download = join(temp, "object");
      for (const key of keys) {
        const body = await source.storage.get(key);
        if (body === null) {
          missingMedia.push(key);
          continue;
        }
        await pipeline(body, createWriteStream(download, { mode: 0o600 }));
        await addFile(tar, `${BUCKET_MEDIA_FOLDER}/${key}`, download, hashes);
        rmSync(download, { force: true });
      }
    }
    const checksums: BackupChecksums = {
      files: Object.fromEntries(hashes),
      manifest: manifestHash,
      missingMedia,
    };
    const checksumBytes = new TextEncoder().encode(`${JSON.stringify(checksums, null, 2)}\n`);
    await tar.file({ path: CHECKSUMS_PATH, size: checksumBytes.length, body: checksumBytes });
    await tar.finish();
    tar = null;
    if (existsSync(file)) throw new Error(`${file} appeared while the backup was written`);
    renameSync(partial, file);
    return { file, bytes: statSync(file).size, manifest, missingMedia };
  } catch (error) {
    tar?.abort();
    rmSync(partial, { force: true });
    throw error;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
