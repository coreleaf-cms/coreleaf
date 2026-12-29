import { createHash, randomBytes } from "node:crypto";
import {
  chownSync,
  constants,
  copyFileSync,
  cpSync,
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { CMS_VERSION, LOST_SECRETS_SETTING, MAIL_JOB, type StorageDriver } from "@coreleaf/core";
import { prepareRestoredSqliteFile, sqliteFileInUse, sqliteSiteContents } from "@coreleaf/db";
import semver from "semver";
import { createKeyFile, type EncryptionKeyState } from "../encryption-key.ts";
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  BackupChecksumsSchema,
  type BackupManifest,
  BackupManifestSchema,
  BUCKET_MEDIA_FOLDER,
  CHECKSUMS_PATH,
  CONFIG_EXPORT_FOLDER,
  DATABASE_PATH,
  LOCAL_MEDIA_FOLDER,
  MANIFEST_PATH,
  PACKAGES_FOLDER,
  SITE_CONFIG_PATH,
} from "./manifest.ts";
import { ArchiveRefused, readTarGz } from "./tar-read.ts";

/** Settings a restore resets: the scheduled backups' state (ADR 0060). */
export const RESET_SETTING_PREFIXES = ["internal.backup", "internal.lease.backup"] as const;
const MANIFEST_MAX_BYTES = 1024 * 1024;
const MARGIN_MIN_BYTES = 16 * 1024 * 1024;

/** Where a site's files are: the resolved paths of its configuration. */
export interface RestoreTarget {
  dataDir: string;
  databaseFile: string;
  uploadsDir: string;
  siteConfigFile: string;
  encryption: EncryptionKeyState;
}

export interface RestoreOptions {
  archive: string;
  withoutKey: boolean;
  /** The configured bucket, when the site has one: the archive's bucket files go there. */
  storage?: StorageDriver | undefined;
  /** For tests. */
  freeBytes?: ((folder: string) => number) | undefined;
  /** The server's own check; for tests. */
  inUse?: ((file: string) => boolean) | undefined;
}

export interface RestoreResult {
  manifest: BackupManifest;
  /** Sessions and queued messages the restore dropped. */
  sessions: number;
  mail: number;
  /** Secrets to write again (without the key), by setting key. */
  lostSecrets: string[];
  /** A key file the restore created, without the key. */
  createdKeyFile: string | null;
  /** Where `cms.config.ts` was written, never active. */
  restoredConfig: string | null;
  /** Things to know: bucket files not written, another storage. */
  warnings: string[];
}

const defaultFreeBytes = (folder: string): number => {
  const stats = statfsSync(folder);
  return Number(stats.bavail) * Number(stats.bsize);
};

/** Whether a folder holds anything; a missing one does not. */
function hasContents(folder: string): boolean {
  try {
    return readdirSync(folder).length > 0;
  } catch {
    return false;
  }
}

/** The top folders a backup may hold, by their archive prefix. */
function knownPath(path: string): boolean {
  if (path === MANIFEST_PATH || path === CHECKSUMS_PATH || path === DATABASE_PATH) return true;
  if (path === SITE_CONFIG_PATH || path === "site" || path === "database") return true;
  if (path === PACKAGES_FOLDER || path === "media") return true;
  const prefixes = [
    `${CONFIG_EXPORT_FOLDER}`,
    `${PACKAGES_FOLDER}/plugins`,
    `${PACKAGES_FOLDER}/themes`,
    LOCAL_MEDIA_FOLDER,
    BUCKET_MEDIA_FOLDER,
  ];
  return prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** Why the site is not empty, or `null`: a restore writes only onto an empty site. */
function notEmpty(target: RestoreTarget): string | null {
  if (existsSync(target.databaseFile)) {
    const contents = sqliteSiteContents(target.databaseFile);
    if (contents.users > 0) return `its database has ${contents.users} user(s)`;
    if (contents.authoredEntries > 0) {
      return `its database has ${contents.authoredEntries} entries written by someone`;
    }
  }
  if (hasContents(target.uploadsDir)) return `its media folder ${target.uploadsDir} is not empty`;
  for (const kind of ["plugins", "themes"]) {
    if (hasContents(join(target.dataDir, kind))) {
      return `it has uploaded ${kind} in ${join(target.dataDir, kind)}`;
    }
  }
  return null;
}

/** Moves a folder or file into place, copying when it is on another file system. */
function move(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  try {
    renameSync(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    cpSync(from, to, { recursive: true, errorOnExist: true, force: false });
    rmSync(from, { recursive: true, force: true });
  }
}

/** Gives the paths to the owner of the data folder, when the restore runs as root. */
function chownLike(owner: string, paths: readonly string[]): void {
  if (typeof process.getuid !== "function" || process.getuid() !== 0) return;
  const { uid, gid } = statSync(owner);
  const visit = (path: string): void => {
    if (!existsSync(path)) return;
    const stats = lstatSync(path);
    chownSync(path, uid, gid);
    if (stats.isDirectory()) for (const child of readdirSync(path)) visit(join(path, child));
  };
  for (const path of paths) visit(path);
}

/** The first file name free among `<base>.restored.ts`, `<base>.restored-2.ts`… */
function freeName(file: string): string {
  const base = file.replace(/\.ts$/, "");
  for (let n = 1; ; n++) {
    const candidate = `${base}.restored${n === 1 ? "" : `-${n}`}.ts`;
    if (!existsSync(candidate)) return candidate;
  }
}

async function readManifest(archive: string): Promise<BackupManifest> {
  for await (const entry of readTarGz(archive)) {
    if (entry.path !== MANIFEST_PATH || entry.folder || entry.size > MANIFEST_MAX_BYTES) break;
    const chunks: Uint8Array[] = [];
    for await (const chunk of entry.body) chunks.push(chunk);
    const parsed = BackupManifestSchema.safeParse(
      JSON.parse(Buffer.concat(chunks).toString("utf8")),
    );
    if (!parsed.success) throw new ArchiveRefused("The archive's manifest.json is not valid");
    return parsed.data;
  }
  throw new ArchiveRefused(
    "The file is not a backup of the CMS: it does not start with manifest.json",
  );
}

/**
 * Restores a backup onto an empty, stopped SQLite site (ADR 0060). Before
 * writing anything it checks the manifest, the site, that no server holds
 * the database, and the key; it extracts into the data folder's file system,
 * checks every file against `checksums.json`, prepares the extracted
 * database, and puts it in place last.
 */
export async function restoreBackup(
  target: RestoreTarget,
  options: RestoreOptions,
): Promise<RestoreResult> {
  const archive = resolve(options.archive);
  const inUse = options.inUse ?? ((file: string) => sqliteFileInUse(file));
  const manifest = await readManifest(archive);
  if (manifest.format !== BACKUP_FORMAT || manifest.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new ArchiveRefused(
      `The backup's format (${manifest.format} ${manifest.formatVersion}) is newer than this CMS reads: update the CMS first`,
    );
  }
  if (semver.valid(manifest.coreVersion) !== null && semver.gt(manifest.coreVersion, CMS_VERSION)) {
    throw new ArchiveRefused(
      `The backup comes from CMS ${manifest.coreVersion}, newer than this one (${CMS_VERSION}): update the CMS first`,
    );
  }
  const why = notEmpty(target);
  if (why !== null) {
    throw new Error(`The site is not empty (${why}): a restore writes only onto an empty site.`);
  }
  if (existsSync(target.databaseFile) && inUse(target.databaseFile)) {
    throw new Error(
      "The site is running. Stop the service (sudo systemctl stop cms) and try again.",
    );
  }
  const keyId = target.encryption.key?.id ?? null;
  const rightKey = manifest.encryptionKeyId === null || manifest.encryptionKeyId === keyId;
  if (!rightKey && !options.withoutKey) {
    const where =
      target.encryption.source === "env"
        ? "CMS_ENCRYPTION_KEY"
        : `the key file ${target.encryption.file}`;
    throw new Error(
      `The backup's secrets were encrypted with the key ${manifest.encryptionKeyId}, and this site ${keyId === null ? "has no key" : `has the key ${keyId}`}. Put that key in ${where} (or set CMS_ENCRYPTION_KEY) and run the restore again. Without it, --without-key restores everything but the secrets, which you then write again; they stay in the backup, and a restore with the key brings them back.`,
    );
  }

  mkdirSync(target.dataDir, { recursive: true });
  const archiveBytes = statSync(archive).size;
  const free = (options.freeBytes ?? defaultFreeBytes)(target.dataDir);
  const needed = archiveBytes * 3 + MARGIN_MIN_BYTES;
  if (free < needed) {
    throw new Error(
      `Not enough free space to restore: about ${needed} bytes needed in ${target.dataDir}, ${free} free. Nothing was written.`,
    );
  }
  const temp = join(target.dataDir, "tmp", `restore-${randomBytes(6).toString("hex")}`);
  mkdirSync(temp, { recursive: true, mode: 0o700 });
  const warnings: string[] = [];
  try {
    const { files, manifestHash, checksumsText } = await extract(archive, temp);
    if (checksumsText === null) {
      throw new ArchiveRefused("The archive is truncated: it has no checksums.json");
    }
    const checksums = BackupChecksumsSchema.parse(JSON.parse(checksumsText));
    if (checksums.manifest !== manifestHash) {
      throw new ArchiveRefused("The archive is damaged: manifest.json does not match its checksum");
    }
    const listed = Object.keys(checksums.files);
    for (const path of listed) {
      if (files.get(path) !== checksums.files[path]) {
        throw new ArchiveRefused(
          `The archive is damaged: ${path} is missing or does not match its checksum`,
        );
      }
    }
    for (const path of files.keys()) {
      if (checksums.files[path] === undefined) {
        throw new ArchiveRefused(`The archive is damaged: ${path} is not in checksums.json`);
      }
    }
    const database = join(temp, ...DATABASE_PATH.split("/"));
    if (!files.has(DATABASE_PATH)) throw new ArchiveRefused("The archive has no database");

    const keyId = target.encryption.key?.id ?? null;
    const prepared = prepareRestoredSqliteFile(database, {
      keyId,
      withoutKey: options.withoutKey,
      mailJob: MAIL_JOB,
      resetSettingPrefixes: RESET_SETTING_PREFIXES,
      lostSecretsSetting: LOST_SECRETS_SETTING,
    });

    // The bucket's files, when the archive has them: only those the bucket lacks are written.
    const bucketRoot = join(temp, ...BUCKET_MEDIA_FOLDER.split("/"));
    const bucketFiles = [...files.keys()].filter((path) =>
      path.startsWith(`${BUCKET_MEDIA_FOLDER}/`),
    );
    if (manifest.storage.id !== "local" && !manifest.storage.includesBucketMedia) {
      warnings.push(
        `The media files are in the bucket (${manifest.storage.id}), not in the backup: point the site at that bucket, or copy it.`,
      );
    }
    if (bucketFiles.length > 0) {
      const storage = options.storage;
      if (storage === undefined || storage.id === "local") {
        warnings.push(
          `The backup has ${bucketFiles.length} files of the bucket ${manifest.storage.id}, and this site has no bucket configured: they were not restored.`,
        );
      } else {
        if (storage.id !== manifest.storage.id) {
          warnings.push(
            `The backup's bucket was ${manifest.storage.id}; its files go to this site's ${storage.id}.`,
          );
        }
        let failed = 0;
        for (const path of bucketFiles) {
          const key = path.slice(BUCKET_MEDIA_FOLDER.length + 1);
          const file = join(bucketRoot, ...key.split("/"));
          try {
            if (await storage.exists(key)) continue;
            await storage.put(key, createReadStream(file), {
              size: statSync(file).size,
              sha256: files.get(path) ?? "",
              contentType: "application/octet-stream",
            });
          } catch {
            failed += 1;
          }
        }
        if (failed > 0) {
          warnings.push(
            `${failed} of the backup's bucket files could not be written to ${storage.id} (a read-only token?): copy them on your own.`,
          );
        }
      }
    }

    // Nothing has been placed yet: check again that no server took the database meanwhile.
    if (existsSync(target.databaseFile) && inUse(target.databaseFile)) {
      throw new Error(
        "The site is running. Stop the service (sudo systemctl stop cms) and try again.",
      );
    }
    let createdKeyFile: string | null = null;
    if (options.withoutKey && target.encryption.key === null && target.encryption.source === null) {
      createdKeyFile = createKeyFile(target.dataDir).file;
    }
    const placed: string[] = [];
    // The backup's cms.config.ts first, never in use: next to the site's, or in the data
    // folder when the site's folder is not the restore's to write (a server in /opt, run as
    // its own user).
    let restoredConfig: string | null = null;
    const siteConfig = join(temp, ...SITE_CONFIG_PATH.split("/"));
    if (existsSync(siteConfig)) {
      restoredConfig = freeName(target.siteConfigFile);
      try {
        mkdirSync(dirname(restoredConfig), { recursive: true });
        copyFileSync(siteConfig, restoredConfig, constants.COPYFILE_EXCL);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "EACCES" && code !== "EPERM" && code !== "EROFS") throw error;
        restoredConfig = freeName(join(target.dataDir, basename(target.siteConfigFile)));
        copyFileSync(siteConfig, restoredConfig, constants.COPYFILE_EXCL);
      }
      placed.push(restoredConfig);
    }
    for (const kind of ["plugins", "themes"]) {
      const from = join(temp, PACKAGES_FOLDER, kind);
      const to = join(target.dataDir, kind);
      if (!existsSync(from)) continue;
      rmSync(to, { recursive: true, force: true });
      move(from, to);
      placed.push(to);
    }
    const media = join(temp, ...LOCAL_MEDIA_FOLDER.split("/"));
    if (existsSync(media)) {
      rmSync(target.uploadsDir, { recursive: true, force: true });
      move(media, target.uploadsDir);
      placed.push(target.uploadsDir);
    }
    // The database last: a restore that failed before this point leaves no site that looks complete.
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      rmSync(`${target.databaseFile}${suffix}`, { force: true });
    }
    const staging = join(
      dirname(target.databaseFile),
      `.${basename(target.databaseFile)}.restoring-${randomBytes(4).toString("hex")}`,
    );
    mkdirSync(dirname(target.databaseFile), { recursive: true });
    move(database, staging);
    renameSync(staging, target.databaseFile);
    placed.push(target.databaseFile);
    if (createdKeyFile !== null) placed.push(createdKeyFile);
    chownLike(target.dataDir, placed);
    return {
      manifest,
      sessions: prepared.sessions,
      mail: prepared.mail,
      lostSecrets: prepared.lostSecrets,
      createdKeyFile,
      restoredConfig,
      warnings,
    };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** Extracts every entry into `temp`, hashing each file; the checksums are read, not written. */
async function extract(
  archive: string,
  temp: string,
): Promise<{
  files: Map<string, string>;
  manifestHash: string | null;
  checksumsText: string | null;
}> {
  const files = new Map<string, string>();
  let manifestHash: string | null = null;
  let checksumsText: string | null = null;
  let index = 0;
  for await (const entry of readTarGz(archive)) {
    if (index++ === 0 && entry.path !== MANIFEST_PATH) {
      throw new ArchiveRefused("The archive does not start with manifest.json");
    }
    if (checksumsText !== null)
      throw new ArchiveRefused("The archive goes on after checksums.json");
    if (!knownPath(entry.path)) {
      throw new ArchiveRefused(`The archive holds ${entry.path}, which a backup never has`);
    }
    const out = join(temp, ...entry.path.split("/"));
    if (entry.folder) {
      mkdirSync(out, { recursive: true });
      continue;
    }
    if (files.has(entry.path) || (entry.path === MANIFEST_PATH && manifestHash !== null)) {
      throw new ArchiveRefused(`The archive holds ${entry.path} twice`);
    }
    const hash = createHash("sha256");
    if (entry.path === CHECKSUMS_PATH || entry.path === MANIFEST_PATH) {
      const chunks: Uint8Array[] = [];
      for await (const chunk of entry.body) {
        hash.update(chunk);
        chunks.push(chunk);
      }
      if (entry.path === MANIFEST_PATH) manifestHash = hash.digest("hex");
      else checksumsText = Buffer.concat(chunks).toString("utf8");
      continue;
    }
    mkdirSync(dirname(out), { recursive: true });
    await pipeline(
      entry.body,
      new Transform({
        transform(chunk: Buffer, _encoding, done) {
          hash.update(chunk);
          done(null, chunk);
        },
      }),
      createWriteStream(out, { flags: "wx", mode: 0o600 }),
    );
    files.set(entry.path, hash.digest("hex"));
  }
  return { files, manifestHash, checksumsText };
}
