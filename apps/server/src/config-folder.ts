import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { ConfigFiles } from "@coreleaf/core";
import { CONFIG_FOLDERS, isConfigFile, SETTINGS_FILE } from "@coreleaf/schema";

const ITEM_FOLDERS: readonly string[] = Object.values(CONFIG_FOLDERS);

/** Paths relative to the config folder, with `/` on every platform. */
const portable = (path: string) => path.split(sep).join("/");

async function listFiles(root: string, folder = root): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(root, path)));
    else files.push(portable(relative(root, path)));
  }
  return files.sort();
}

/** Whether a path is where the CMS writes items: `<folder>/<slug>.json`. */
function isItemPath(path: string): boolean {
  const parts = path.split("/");
  return (
    parts.length === 2 &&
    ITEM_FOLDERS.includes(parts[0] ?? "") &&
    (parts[1] ?? "").endsWith(".json")
  );
}

/** Whether a file on disk is one the CMS wrote: an item or settings file with a known format. */
async function isManaged(root: string, path: string): Promise<boolean> {
  if (path !== SETTINGS_FILE && !isItemPath(path)) return false;
  try {
    return isConfigFile(JSON.parse(await readFile(join(root, path), "utf8")));
  } catch {
    return false;
  }
}

export interface ConfigFolderRead {
  files: ConfigFiles;
  /** Files in the folder that are not config files; not imported. */
  ignored: string[];
}

/**
 * Reads `settings.json` and the `.json` files of the item folders (ADR 0010).
 * Anything else is listed as ignored. The folder must exist.
 */
export async function readConfigFolder(directory: string): Promise<ConfigFolderRead> {
  const root = resolve(directory);
  if (!existsSync(root)) throw new Error(`The config folder ${root} does not exist`);
  const files = new Map<string, string>();
  const ignored: string[] = [];
  for (const path of await listFiles(root)) {
    if (path === SETTINGS_FILE || isItemPath(path)) {
      files.set(path, await readFile(join(root, path), "utf8"));
    } else {
      ignored.push(path);
    }
  }
  return { files, ignored };
}

/** The slugs that have a file in the item folders, by kind; for the boot check. */
export async function slugsInConfigFolder(
  directory: string,
): Promise<{ kind: keyof typeof CONFIG_FOLDERS; slug: string; path: string }[]> {
  const root = resolve(directory);
  if (!existsSync(root)) return [];
  const kinds = Object.entries(CONFIG_FOLDERS) as [keyof typeof CONFIG_FOLDERS, string][];
  return (await listFiles(root)).flatMap((path) => {
    if (!isItemPath(path)) return [];
    const [folder, file] = path.split("/") as [string, string];
    const kind = kinds.find(([, name]) => name === folder)?.[0];
    return kind === undefined ? [] : [{ kind, slug: basename(file, ".json"), path }];
  });
}

export interface ConfigFolderWrite {
  written: string[];
  /** Config files of items that no longer exist. */
  removed: string[];
  /** Files that are not config files the CMS recognizes: kept as they were. */
  kept: string[];
}

/**
 * Replaces the config files of a folder (ADR 0010). The new folder is built
 * next to it, with every file the CMS does not recognize copied over, and
 * then swapped in with renames, so a failure never leaves it half-written.
 * Recognized files (a known `formatVersion`) that are not in `files` are
 * removed; anything else is kept.
 */
export async function writeConfigFolder(
  directory: string,
  files: ConfigFiles,
): Promise<ConfigFolderWrite> {
  const root = resolve(directory);
  const parent = dirname(root);
  const id = randomUUID().slice(0, 8);
  const staging = join(parent, `.${basename(root)}.new-${id}`);
  const previous = join(parent, `.${basename(root)}.old-${id}`);
  const removed: string[] = [];
  const kept: string[] = [];
  const exists = existsSync(root);

  await mkdir(parent, { recursive: true });
  try {
    await mkdir(staging);
    if (exists) {
      for (const path of await listFiles(root)) {
        if (files.has(path)) continue;
        if (await isManaged(root, path)) {
          removed.push(path);
          continue;
        }
        kept.push(path);
        await mkdir(dirname(join(staging, path)), { recursive: true });
        await cp(join(root, path), join(staging, path), { preserveTimestamps: true });
      }
    }
    for (const [path, text] of files) {
      await mkdir(dirname(join(staging, path)), { recursive: true });
      await writeFile(join(staging, path), text, "utf8");
    }
    if (exists) await rename(root, previous);
    try {
      await rename(staging, root);
    } catch (error) {
      if (exists) await rename(previous, root);
      throw error;
    }
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
  if (exists) await rm(previous, { recursive: true, force: true });
  return { written: [...files.keys()], removed, kept };
}
