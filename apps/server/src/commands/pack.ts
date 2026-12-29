// `cms pack` (the alpha's task 2, moved up from phase 7): a theme's or a
// plugin's folder packed into the zip the admin uploads (ADR 0044).
//
// The zip is deterministic: entries sorted by path, a fixed date and mode,
// the same compression. A version is known by its files' hash, and the same
// files packed twice give the same bytes.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { constants, crc32, deflateRawSync } from "node:zlib";

export interface ZipEntry {
  readonly path: string;
  readonly data: Uint8Array;
}

/** 1980-01-01 00:00, the first date a zip can hold. */
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const DOS_TIME = 0;
/** Made by Unix (3), version 2.0; a regular file, rw-r--r--. */
const MADE_BY = (3 << 8) | 20;
const FILE_MODE = 0o100644;
const UTF8_NAMES = 0x800;

/** A zip of the entries, the same bytes for the same entries whatever their order. */
export function zipBytes(entries: readonly ZipEntry[]): Uint8Array {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const seen = new Set<string>();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { path, data } of sorted) {
    if (seen.has(path)) throw new Error(`${path} is in the zip twice`);
    seen.add(path);
    const name = Buffer.from(path, "utf8");
    const raw = Buffer.from(data);
    const body = deflateRawSync(raw, { level: constants.Z_BEST_COMPRESSION });
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_NAMES, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(MADE_BY, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_NAMES, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((FILE_MODE << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(sorted.length, 8);
  end.writeUInt16LE(sorted.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

/** Never packed, at any depth: dotfiles and dot folders, and `node_modules`. */
const skipped = (path: string) =>
  path.split("/").some((part) => part.startsWith(".") || part === "node_modules");

/** The files under a folder, as zip paths (`/`, on every system). */
export function filesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((file) => file.split("\\").join("/"))
    .filter((file) => !skipped(file) && statSync(join(folder, file)).isFile())
    .sort();
}

/**
 * A Liquid theme's entries (ADR 0058): its files as they are. Its README and
 * a build tool's files stay out: `package.json`, sources in `src/`, and the
 * monorepo's `turbo.json`.
 */
export function themeEntries(folder: string): ZipEntry[] {
  return filesIn(folder)
    .filter(
      (file) =>
        file !== "README.md" &&
        file !== "package.json" &&
        file !== "turbo.json" &&
        !file.startsWith("src/"),
    )
    .map((file) => ({ path: file, data: readFileSync(join(folder, file)) }));
}

export class PackRefused extends Error {}

/**
 * A plugin's entries: `package.json`, `plugin.json`, a README and license if
 * there are, and what `files` of `package.json` lists: files or folders, as
 * npm reads them; no patterns. A plugin without `files` is refused, so its
 * sources and tools never ship by accident.
 */
export function pluginEntries(folder: string): ZipEntry[] {
  const pkg = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as {
    files?: unknown;
  };
  if (!Array.isArray(pkg.files) || !pkg.files.every((file) => typeof file === "string")) {
    throw new PackRefused(
      'package.json has no "files": list what the zip carries, such as ["dist", "plugin.json"]',
    );
  }
  const listed = new Set<string>(["package.json", "plugin.json"]);
  for (const file of readdirSync(folder)) {
    if (/^(README|LICENSE|LICENCE)(\.|$)/i.test(file)) listed.add(file);
  }
  for (const raw of pkg.files as string[]) {
    const entry = raw.replace(/^\.\//, "").replace(/\/+$/, "");
    if (/[*?[\]{}!]/.test(entry)) {
      throw new PackRefused(`"${raw}" in files is a pattern: list files and folders by name`);
    }
    const path = join(folder, entry);
    if (entry === "" || entry.startsWith("../") || !existsSync(path)) {
      throw new PackRefused(`"${raw}" in files is not in the plugin's folder: build it first?`);
    }
    if (statSync(path).isDirectory()) {
      for (const file of filesIn(path)) listed.add(`${entry}/${file}`);
    } else listed.add(entry);
  }
  return [...listed]
    .filter((file) => !skipped(file) && existsSync(join(folder, file)))
    .map((file) => ({ path: file, data: readFileSync(join(folder, file)) }));
}

export interface PackedFolder {
  readonly kind: "theme" | "plugin";
  readonly name: string;
  readonly version: string;
  readonly entries: ZipEntry[];
}

/** A theme (its `theme.json`) or a plugin (its `plugin.json`), ready to zip. */
export function packFolder(folder: string): PackedFolder {
  const read = (file: string) =>
    JSON.parse(readFileSync(join(folder, file), "utf8")) as { name?: unknown; version?: unknown };
  const kind = existsSync(join(folder, "theme.json"))
    ? "theme"
    : existsSync(join(folder, "plugin.json"))
      ? "plugin"
      : null;
  if (kind === null) {
    throw new PackRefused(`${folder} has neither a theme.json nor a plugin.json`);
  }
  const manifest = read(kind === "theme" ? "theme.json" : "plugin.json");
  if (typeof manifest.name !== "string" || typeof manifest.version !== "string") {
    throw new PackRefused(`${kind}.json needs a name and a version`);
  }
  const entries = kind === "theme" ? themeEntries(folder) : pluginEntries(folder);
  return { kind, name: manifest.name, version: manifest.version, entries };
}

/** `@scope/name` and `1.0.0` as a file name: `scope-name-1.0.0.zip`. */
export function zipName(name: string, version: string): string {
  return `${name.replace(/^@/, "").replace(/[^a-zA-Z0-9._-]+/g, "-")}-${version}.zip`;
}
