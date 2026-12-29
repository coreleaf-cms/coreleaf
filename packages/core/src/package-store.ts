import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import semver from "semver";
import { z } from "zod";
import { ConflictError, ValidationError } from "./errors.ts";
import { PayloadTooLargeError } from "./media.ts";
import { readUploadedPackage, ZIP_UPLOAD_MAX_BYTES } from "./package-zip.ts";
import type { UploadedChoice } from "./plugin-discovery.ts";
import type { PackageVersions } from "./theme-discovery.ts";

/**
 * The themes and plugins uploaded from the admin (ADR 0044): each version in
 * a folder of its own, `<dataDir>/plugins/<name>/<version>/` (and `themes/`),
 * immutable, with what was uploaded beside it in `<version>.json`.
 */

export type PackageKind = "plugin" | "theme";

/** An uploaded version on disk. */
export interface StoredVersion {
  readonly kind: PackageKind;
  readonly name: string;
  readonly version: string;
  /** The package's folder. */
  readonly root: string;
  /** Of its files, not of the zip (`extractPackageZip`). */
  readonly hash: string;
  readonly uploadedAt: string;
}

export type StoreResult =
  | { status: "stored"; version: StoredVersion }
  /** The same files under the same version: nothing changed. */
  | { status: "alreadyStored"; version: StoredVersion };

export interface PackageStore {
  /** `<dataDir>/plugins` or `<dataDir>/themes`. */
  folderOf(kind: PackageKind): string;
  /** The uploaded versions of a kind, or of one package, the newest first. */
  versions(kind: PackageKind, name?: string): StoredVersion[];
  /**
   * Reads, checks and keeps an uploaded zip (ADR 0044). Refused, before
   * anything is kept: a package `cms.config.ts` declares (`declared`), and
   * other files under a version already uploaded.
   */
  store(zipPath: string, options: StoreOptions): Promise<StoreResult>;
  /**
   * Runs `work` holding the package's lock: a second upload or update of the
   * same package meanwhile is refused with a conflict (409), never queued.
   */
  locked<T>(name: string, work: () => Promise<T>): Promise<T>;
  /**
   * Writes an uploaded zip to `<dataDir>/tmp/packages` and runs `work` with
   * its path; the file is removed after. Past `ZIP_UPLOAD_MAX_BYTES` (or when
   * the declared length is) it stops with 413, before the limit is on disk.
   */
  receive<T>(
    body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
    declaredLength: number | null,
    work: (zipPath: string) => Promise<T>,
  ): Promise<T>;
  /** Empties `<dataDir>/tmp/packages`: at boot, what a crash left behind. */
  cleanTemp(): Promise<void>;
  /** Deletes an uploaded version: its record first, then its folder. */
  remove(kind: PackageKind, name: string, version: string): Promise<void>;
}

/** Previous versions kept besides the one in use (ADR 0044). */
export const PREVIOUS_VERSIONS_KEPT = 2;

/**
 * Which uploaded versions retention deletes (ADR 0044): of those older than
 * `current`, all but the newest `keep`. Never a version newer than the one in
 * use (an update not made yet), nor one in `protect` (a rollback's target, a
 * module still in memory).
 */
export function versionsToDelete(
  stored: readonly string[],
  current: string,
  protect: ReadonlySet<string>,
  keep = PREVIOUS_VERSIONS_KEPT,
): string[] {
  return stored
    .filter((version) => semver.lt(version, current))
    .sort(semver.rcompare)
    .slice(Math.max(keep, 0))
    .filter((version) => !protect.has(version));
}

export interface StoreOptions {
  /** Whether `cms.config.ts` (or the core) declares the package. */
  declared: (kind: PackageKind, name: string) => boolean;
  /** The kind expected: a theme uploaded as a plugin is refused, and the other way round. */
  kind?: PackageKind | undefined;
}

export interface PackageStoreOptions {
  dataDir: string;
  versions: PackageVersions;
  /** What an uploaded zip may weigh; default `ZIP_UPLOAD_MAX_BYTES`. For tests. */
  maxZipBytes?: number | undefined;
}

const MetadataSchema = z.object({ hash: z.string(), uploadedAt: z.string() });

/** An npm package name: also safe as a path of one or two folders. */
const PACKAGE_NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

const kindFolder = (kind: PackageKind) => (kind === "plugin" ? "plugins" : "themes");

function folders(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

export function createPackageStore(options: PackageStoreOptions): PackageStore {
  const temp = join(options.dataDir, "tmp", "packages");
  const held = new Set<string>();
  const folderOf = (kind: PackageKind) => join(options.dataDir, kindFolder(kind));

  function read(kind: PackageKind, name: string, version: string): StoredVersion | null {
    const root = join(folderOf(kind), name, version);
    try {
      if (!statSync(root).isDirectory()) return null;
      const meta = MetadataSchema.parse(
        JSON.parse(readFileSync(join(folderOf(kind), name, `${version}.json`), "utf8")),
      );
      return { kind, name, version, root, hash: meta.hash, uploadedAt: meta.uploadedAt };
    } catch {
      // A folder without its record is not a version: an interrupted upload.
      return null;
    }
  }

  function names(kind: PackageKind): string[] {
    const base = folderOf(kind);
    return folders(base).flatMap((first) =>
      first.startsWith("@")
        ? folders(join(base, first)).map((second) => `${first}/${second}`)
        : [first],
    );
  }

  function versions(kind: PackageKind, name?: string): StoredVersion[] {
    const list = (name === undefined ? names(kind) : [name]).flatMap((each) =>
      folders(join(folderOf(kind), each))
        .filter((version) => semver.valid(version) !== null)
        .flatMap((version) => read(kind, each, version) ?? []),
    );
    return list.sort((a, b) =>
      a.name === b.name ? semver.rcompare(a.version, b.version) : a.name < b.name ? -1 : 1,
    );
  }

  async function locked<T>(name: string, work: () => Promise<T>): Promise<T> {
    if (held.has(name)) {
      throw new ConflictError(
        `"${name}" is being uploaded or updated: try again when that finishes`,
        [],
        { reason: "package_busy" },
      );
    }
    held.add(name);
    try {
      return await work();
    } finally {
      held.delete(name);
    }
  }

  async function store(
    zipPath: string,
    { declared, kind: expected }: StoreOptions,
  ): Promise<StoreResult> {
    const work = join(temp, randomUUID());
    try {
      const read = await readUploadedPackage(zipPath, join(work, "package"), options.versions);
      const { kind, name, version } = read;
      if (!PACKAGE_NAME.test(name) || semver.valid(version) === null) {
        throw ValidationError.at(
          ["body"],
          `"${name}@${version}" is not a package name and version this server can keep`,
          "package_invalid",
        );
      }
      if (expected !== undefined && kind !== expected) {
        throw ValidationError.at(
          ["body"],
          kind === "theme"
            ? "The zip holds a theme: upload it in Appearance"
            : "The zip holds a plugin: upload it in Plugins",
          "package_kind",
        );
      }
      if (declared(kind, name)) {
        throw new ConflictError(
          `"${name}" is declared in cms.config.ts: the deployment manages it, so it cannot be uploaded`,
          [{ path: ["body"], message: "Declared in cms.config.ts", code: "package_declared" }],
        );
      }
      return await locked(name, async () => {
        const existing = versions(kind, name).find((item) => item.version === version);
        if (existing !== undefined) {
          if (existing.hash === read.hash) return { status: "alreadyStored", version: existing };
          throw new ConflictError(
            `${name}@${version} is already uploaded with other files: a version never changes, so give this one a new version`,
            [
              {
                path: ["body"],
                message: "Another package has this version",
                code: "version_exists",
              },
            ],
          );
        }
        const root = join(folderOf(kind), name, version);
        await mkdir(dirname(root), { recursive: true });
        // A folder an interrupted upload left, without its record, is replaced.
        if (existsSync(root)) await rm(root, { recursive: true, force: true });
        await rename(read.root, root);
        const uploadedAt = new Date().toISOString();
        await writeFile(
          join(folderOf(kind), name, `${version}.json`),
          `${JSON.stringify({ hash: read.hash, uploadedAt }, null, 2)}\n`,
        );
        return {
          status: "stored",
          version: { kind, name, version, root, hash: read.hash, uploadedAt },
        };
      });
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  async function receive<T>(
    body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
    declaredLength: number | null,
    work: (zipPath: string) => Promise<T>,
  ): Promise<T> {
    const max = options.maxZipBytes ?? ZIP_UPLOAD_MAX_BYTES;
    if (declaredLength !== null && declaredLength > max)
      throw new PayloadTooLargeError(max, "body");
    await mkdir(temp, { recursive: true });
    const path = join(temp, `${randomUUID()}.zip`);
    let bytes = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        done(bytes > max ? new PayloadTooLargeError(max, "body") : null, chunk);
      },
    });
    try {
      const source =
        body instanceof ReadableStream
          ? Readable.fromWeb(body as import("node:stream/web").ReadableStream<Uint8Array>)
          : Readable.from(body);
      await pipeline(source, limit, createWriteStream(path, { flags: "wx", mode: 0o600 }));
      return await work(path);
    } finally {
      await rm(path, { force: true });
    }
  }

  async function cleanTemp(): Promise<void> {
    await rm(temp, { recursive: true, force: true });
  }

  async function remove(kind: PackageKind, name: string, version: string): Promise<void> {
    const base = join(folderOf(kind), ...name.split("/"));
    await rm(join(base, `${version}.json`), { force: true });
    await rm(join(base, version), { recursive: true, force: true });
  }

  return { folderOf, versions, store, locked, receive, cleanTemp, remove };
}

/**
 * The version of each uploaded package the site uses (ADR 0044): the one
 * `preferred` names (the installed one) while it is kept, else the newest.
 */
export function uploadedChoices(
  store: PackageStore,
  kind: PackageKind,
  preferred: (name: string) => string | null,
): UploadedChoice[] {
  const byName = new Map<string, StoredVersion[]>();
  for (const version of store.versions(kind)) {
    byName.set(version.name, [...(byName.get(version.name) ?? []), version]);
  }
  return [...byName.entries()].flatMap(([name, versions]) => {
    const wanted = preferred(name);
    const chosen = versions.find((item) => item.version === wanted) ?? versions[0];
    return chosen === undefined ? [] : [{ name, version: chosen.version, root: chosen.root }];
  });
}
