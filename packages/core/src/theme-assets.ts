import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { THEME_ASSET_TYPES, type ThemeAssetKind, themeAssetExtension } from "@coreleaf/schema";
import type { ThemeManifest } from "@coreleaf/schema/manifests";
import { realFileInside } from "./theme-discovery.ts";

/** Where the active theme's files are served (ADR 0029). */
export const THEME_ASSETS_PREFIX = "/assets/theme/";

/** Where running plugins' files are served, under their segment (ADR 0036). */
export const PLUGIN_ASSETS_PREFIX = "/assets/plugin/";

/** What the files of one theme may weigh in all: they are held in memory. */
export const THEME_ASSETS_MAX_BYTES = 50 * 1024 * 1024;

export interface ThemeAssetFile {
  /** As `theme.json` lists it: `./styles/site.css`. */
  readonly path: string;
  readonly kind: ThemeAssetKind;
  /** From the extension's allowlist, never from the file. */
  readonly type: string;
  readonly body: Uint8Array<ArrayBuffer>;
}

/** A theme's files, read when it is activated (ADR 0029). */
export interface ThemeAssets {
  /** From the content of every file: another content is another URL. */
  readonly hash: string;
  /** By URL path, `/assets/theme/<name>/<hash>/<path>`. A URL is only ever a key here. */
  readonly files: ReadonlyMap<string, ThemeAssetFile>;
  /** The URL of a listed file, by its path in `theme.json`. */
  url(path: string): string;
}

function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Why a file of the theme cannot be served: the field at fault and a message. */
export class ThemeAssetError extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.name = "ThemeAssetError";
    this.field = field;
  }
}

/**
 * Reads every file `theme.json` lists into memory, checking again that each
 * stays in the package, and hashes their content.
 */
export function readThemeAssets(
  name: string,
  root: string,
  manifest: ThemeManifest,
  maxBytes = THEME_ASSETS_MAX_BYTES,
): ThemeAssets {
  return readPackageAssets({
    base: `${THEME_ASSETS_PREFIX}${name}`,
    root,
    paths: manifest.assets.map((asset) => asset.path),
    file: "theme.json",
    owner: "theme",
    maxBytes,
  });
}

/**
 * Reads the files a package lists into memory (a theme's, or a plugin's,
 * ADR 0036), checking again that each stays in the package, and hashes their
 * content: served under `<base>/<hash>/<path>`.
 */
export function readPackageAssets(options: {
  base: string;
  root: string;
  paths: readonly string[];
  /** The manifest, for the fields of errors: `theme.json`, `plugin.json`. */
  file: string;
  owner: string;
  maxBytes?: number | undefined;
}): ThemeAssets {
  const { root, file: manifestFile, owner } = options;
  const maxBytes = options.maxBytes ?? THEME_ASSETS_MAX_BYTES;
  // Every file is checked and measured before any is read: only what fits is held in memory.
  const found = options.paths.map((path, index) => {
    const field = `${manifestFile} assets.${index}.path`;
    const extension = themeAssetExtension(path);
    if (extension === null) throw new ThemeAssetError(field, `${path} is not served`);
    try {
      const real = realFileInside(root, path);
      return { path, field, extension, real, size: statSync(real).size };
    } catch (error) {
      throw new ThemeAssetError(field, (error as Error).message);
    }
  });
  const total = found.reduce((sum, file) => sum + file.size, 0);
  if (total > maxBytes) {
    throw new ThemeAssetError(
      `${manifestFile} assets`,
      `The ${owner}'s files weigh ${megabytes(total)} in all; the limit is ${megabytes(maxBytes)}, as they are held in memory`,
    );
  }
  const read: ThemeAssetFile[] = found.map(({ path, field, extension, real }) => {
    let body: Uint8Array<ArrayBuffer>;
    try {
      body = new Uint8Array(readFileSync(real));
    } catch (error) {
      throw new ThemeAssetError(field, (error as Error).message);
    }
    const { kind, mime } = THEME_ASSET_TYPES[extension];
    return { path, kind, type: mime, body };
  });
  const hasher = createHash("sha256");
  for (const file of [...read].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    hasher.update(file.path).update("\0").update(String(file.body.byteLength)).update("\0");
    hasher.update(file.body);
  }
  const hash = hasher.digest("hex").slice(0, 16);
  const base = `${options.base}/${hash}/`;
  const files = new Map(read.map((file) => [`${base}${file.path.slice(2)}`, file]));
  const listed = new Set(read.map((file) => file.path));
  return {
    hash,
    files,
    url(path) {
      if (!listed.has(path)) throw new Error(`${path} is not among the ${owner}'s assets`);
      return `${base}${path.slice(2)}`;
    },
  };
}
