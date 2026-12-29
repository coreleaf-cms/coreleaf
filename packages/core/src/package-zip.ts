import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm, statfs } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import { ValidationError } from "./errors.ts";
import { checkPackage } from "./package-check.ts";
import type { PackageVersions } from "./theme-discovery.ts";

/**
 * Reading a theme or plugin uploaded as a zip (ADR 0044), before any of its
 * code runs: every entry is checked from the central directory, then
 * extracted while its real bytes are counted.
 */

/** The largest zip accepted, as uploaded (compressed): checked on the body, before disk. */
export const ZIP_UPLOAD_MAX_BYTES = 50 * 1024 * 1024;
/** The largest package once extracted. */
export const PACKAGE_MAX_BYTES = 50 * 1024 * 1024;
/** The largest file of a package. */
export const PACKAGE_FILE_MAX_BYTES = 20 * 1024 * 1024;
/** The most files and folders a package holds. */
export const PACKAGE_MAX_ENTRIES = 2000;
/** How much more than its compressed size a file may grow, past `BOMB_FLOOR` bytes. */
export const ZIP_MAX_RATIO = 100;
const BOMB_FLOOR = 1024 * 1024;
/** Free space wanted beyond the package itself. */
const SPACE_MARGIN = 16 * 1024 * 1024;

const S_IFMT = 0o170000;
const S_IFREG = 0o100000;
const S_IFDIR = 0o040000;
const S_IFLNK = 0o120000;
/** `versionMadeBy`'s high byte: 3 is Unix, whose mode bits are in the high half of the attributes. */
const UNIX = 3;
const ENCRYPTED = 0x1;

/** A package read from a zip. */
export interface ExtractedPackage {
  /** The package's folder: the destination, or its single top folder. */
  readonly root: string;
  /** The files, relative to `root`, sorted. */
  readonly files: readonly string[];
  /** Bytes of the files. */
  readonly bytes: number;
  /**
   * SHA-256 of the files' paths and contents, not of the zip: the same files
   * zipped again give the same hash (ADR 0044, versions are immutable).
   */
  readonly hash: string;
}

const refuse = (code: string, message: string, file?: string): ValidationError =>
  new ValidationError([
    {
      path: ["body"],
      message,
      code,
      ...(file !== undefined && { params: { file } }),
    },
  ]);

interface Checked {
  entry: Entry;
  name: string;
  directory: boolean;
}

/** Why a name cannot be a path of the package, or null. */
function nameProblem(name: string): [code: string, message: string] | null {
  if (name.includes("\0")) return ["zip_nul", "has a NUL character"];
  if (name.includes("\\")) return ["zip_backslash", "has a backslash: paths use /"];
  if (name.startsWith("/") || /^[A-Za-z]:/.test(name)) return ["zip_absolute_path", "is absolute"];
  const segments = name.replace(/\/$/, "").split("/");
  if (segments.some((segment) => segment === "." || segment === "..")) {
    return ["zip_path_traversal", 'has a "." or ".." component'];
  }
  if (segments.some((segment) => segment === ""))
    return ["zip_empty_component", "has an empty component"];
  return null;
}

/** The entry's kind from its attributes: only regular files and folders are accepted. */
function kindOf(
  entry: Entry,
  name: string,
): "file" | "directory" | [code: string, message: string] {
  const unix = entry.versionMadeBy >> 8 === UNIX;
  const mode = unix ? (entry.externalFileAttributes >>> 16) & S_IFMT : 0;
  if (mode === S_IFLNK)
    return ["zip_symlink", "is a symbolic link: a package holds only files and folders"];
  if (mode !== 0 && mode !== S_IFREG && mode !== S_IFDIR) {
    return ["zip_special_file", "is not a regular file or folder (a device, a FIFO or a socket)"];
  }
  const directory = name.endsWith("/") || mode === S_IFDIR;
  if (directory && entry.uncompressedSize > 0) {
    return ["zip_special_file", "is a folder with contents of its own"];
  }
  return directory ? "directory" : "file";
}

/** yauzl's own refusals of a name, as our codes. */
function openError(error: unknown): ValidationError {
  const message = error instanceof Error ? error.message : String(error);
  const name = message.replace(/^[^:]*:\s*/, "");
  if (message.startsWith("invalid characters in fileName")) {
    return refuse("zip_backslash", `${name} has a backslash: paths use /`, name);
  }
  if (message.startsWith("absolute path"))
    return refuse("zip_absolute_path", `${name} is absolute`, name);
  if (message.startsWith("invalid relative path")) {
    return refuse("zip_path_traversal", `${name} has a "." or ".." component`, name);
  }
  return refuse("zip_invalid", `The file is not a zip this server can read: ${message}`);
}

/** Every entry, checked, before anything is written. */
async function readEntries(zip: ZipFile): Promise<Checked[]> {
  const checked: Checked[] = [];
  const seen = new Map<string, string>();
  let declared = 0;
  try {
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      const problem = nameProblem(name);
      if (problem !== null) throw refuse(problem[0], `${name} ${problem[1]}`, name);
      if ((entry.generalPurposeBitFlag & ENCRYPTED) !== 0) {
        throw refuse("zip_encrypted", `${name} is encrypted`, name);
      }
      const kind = kindOf(entry, name);
      if (Array.isArray(kind)) throw refuse(kind[0], `${name} ${kind[1]}`, name);
      // One file per name on every system: "A.js" and "a.js" collide on macOS and Windows.
      const key = name.replace(/\/$/, "").normalize("NFC").toLowerCase();
      const other = seen.get(key);
      if (other !== undefined) {
        throw refuse(
          "zip_duplicate_name",
          `${name} and ${other} are the same name on some systems`,
          name,
        );
      }
      seen.set(key, name);
      if (checked.length + 1 > PACKAGE_MAX_ENTRIES) {
        throw refuse(
          "zip_too_many_files",
          `The package has more than ${PACKAGE_MAX_ENTRIES} files and folders`,
        );
      }
      if (entry.uncompressedSize > PACKAGE_FILE_MAX_BYTES) {
        throw refuse(
          "zip_file_too_large",
          `${name} is larger than ${PACKAGE_FILE_MAX_BYTES} bytes`,
          name,
        );
      }
      declared += entry.uncompressedSize;
      if (declared > PACKAGE_MAX_BYTES) {
        throw refuse(
          "zip_too_large",
          `The package is larger than ${PACKAGE_MAX_BYTES} bytes extracted`,
        );
      }
      checked.push({ entry, name: name.replace(/\/$/, ""), directory: kind === "directory" });
    }
  } catch (error) {
    throw error instanceof ValidationError ? error : openError(error);
  }
  return checked;
}

/** The package's folder within the zip: its single top folder, when everything is in one. */
function topFolder(entries: readonly Checked[]): string {
  const files = entries.filter((entry) => !entry.directory);
  const [first] = files;
  if (first === undefined) return "";
  const head = first.name.split("/")[0] ?? "";
  const one = first.name.includes("/") && files.every((entry) => entry.name.startsWith(`${head}/`));
  return one ? `${head}/` : "";
}

/** Counts the real bytes as they are inflated, whatever the headers say. */
function counter(name: string, compressed: number, totals: { bytes: number }): Transform {
  let bytes = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      totals.bytes += chunk.length;
      if (bytes > PACKAGE_FILE_MAX_BYTES) {
        done(
          refuse(
            "zip_file_too_large",
            `${name} is larger than ${PACKAGE_FILE_MAX_BYTES} bytes`,
            name,
          ),
        );
      } else if (totals.bytes > PACKAGE_MAX_BYTES) {
        done(
          refuse(
            "zip_too_large",
            `The package is larger than ${PACKAGE_MAX_BYTES} bytes extracted`,
          ),
        );
      } else if (bytes > BOMB_FLOOR && bytes > Math.max(compressed, 1) * ZIP_MAX_RATIO) {
        done(
          refuse(
            "zip_bomb",
            `${name} grows more than ${ZIP_MAX_RATIO} times its compressed size: refused as a zip bomb`,
            name,
          ),
        );
      } else {
        done(null, chunk);
      }
    },
  });
}

/** Whether the disk holding `dir` has room for `bytes` and a margin. */
async function checkSpace(dir: string, bytes: number): Promise<void> {
  const stats = await statfs(dir);
  const free = Number(stats.bavail) * Number(stats.bsize);
  if (free < bytes + SPACE_MARGIN) {
    throw refuse(
      "zip_no_space",
      `There is not enough free disk space to extract the package: it needs ${bytes + SPACE_MARGIN} bytes, ${free} are free`,
    );
  }
}

/**
 * Extracts the zip at `zipPath` into `dest`, a folder that must not exist,
 * after checking every entry (ADR 0044). On any refusal `dest` is removed and
 * a `ValidationError` names the case with its code. Runs nothing it extracts.
 */
export async function extractPackageZip(zipPath: string, dest: string): Promise<ExtractedPackage> {
  let zip: ZipFile;
  try {
    zip = await yauzl.openPromise(zipPath, {
      autoClose: false,
      validateEntrySizes: true,
      strictFileNames: true,
      decodeStrings: true,
    });
  } catch (error) {
    throw openError(error);
  }
  const target = resolve(dest);
  // Only what this call created is removed on a refusal.
  let created = false;
  try {
    const entries = await readEntries(zip);
    const top = topFolder(entries);
    const declared = entries.reduce((sum, item) => sum + item.entry.uncompressedSize, 0);
    await mkdir(dirname(target), { recursive: true });
    await checkSpace(dirname(target), declared);
    await mkdir(target);
    created = true;
    const root = top === "" ? target : join(target, top);
    const totals = { bytes: 0 };
    const hashes: [path: string, hash: string][] = [];
    for (const { entry, name, directory } of entries) {
      const path = resolve(target, name);
      // Already refused by the names' checks; kept as the last word before writing.
      if (path !== target && !path.startsWith(`${target}${sep}`)) {
        throw refuse("zip_path_traversal", `${name} is outside the package`, name);
      }
      if (directory) {
        await mkdir(path, { recursive: true });
        continue;
      }
      await mkdir(dirname(path), { recursive: true });
      const hash = createHash("sha256");
      const hashing = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          hash.update(chunk);
          done(null, chunk);
        },
      });
      const stream = await zip.openReadStreamPromise(entry);
      await pipeline(
        stream,
        counter(name, entry.compressedSize, totals),
        hashing,
        createWriteStream(path, { flags: "wx", mode: 0o644 }),
      );
      if (top === "" || name.startsWith(top))
        hashes.push([name.slice(top.length), hash.digest("hex")]);
    }
    hashes.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const all = createHash("sha256");
    for (const [path, hash] of hashes) all.update(`${path}\0${hash}\n`);
    return {
      root,
      files: hashes.map(([path]) => path),
      bytes: totals.bytes,
      hash: all.digest("hex"),
    };
  } catch (error) {
    if (created) await rm(target, { recursive: true, force: true });
    if (error instanceof ValidationError) throw error;
    // An inflate or size error of yauzl: the zip is damaged.
    throw openError(error);
  } finally {
    zip.close();
  }
}

/** A package read from an uploaded zip and checked, ready to be installed. */
export interface UploadedPackage extends ExtractedPackage {
  readonly kind: "theme" | "plugin";
  readonly name: string;
  readonly version: string;
}

/**
 * Reads an uploaded zip into `dest` and checks the package as `cms check
 * --upload` does (ADR 0044): its manifest, `engines.cms`, its islands, its
 * admin modules and its server code's imports. Nothing of it runs. On a
 * problem `dest` is removed and a `ValidationError` lists each one
 * (`package_invalid`, with the file, line and column when there is one).
 */
export async function readUploadedPackage(
  zipPath: string,
  dest: string,
  versions: PackageVersions,
): Promise<UploadedPackage> {
  const extracted = await extractPackageZip(zipPath, dest);
  const check = await checkPackage(extracted.root, versions, { upload: true });
  if (
    check.kind !== null &&
    check.name !== null &&
    check.version !== null &&
    check.problems.length === 0
  ) {
    return { ...extracted, kind: check.kind, name: check.name, version: check.version };
  }
  await rm(dest, { recursive: true, force: true });
  const problems =
    check.problems.length > 0
      ? check.problems
      : [
          {
            field: "package.json",
            message: "The package has no name or version",
            file: null,
            line: null,
            column: null,
          },
        ];
  throw new ValidationError(
    problems.map(({ field, message, file, line, column }) => ({
      path: ["body"],
      message:
        file === null
          ? `${field}: ${message}`
          : `${file}${line === null ? "" : `:${line}:${column ?? 1}`}: ${message}`,
      code: "package_invalid",
      params: { field, file, line, column },
    })),
  );
}
