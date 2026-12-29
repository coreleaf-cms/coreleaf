import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { BASE_THEME, PackageNameSchema } from "@coreleaf/schema";
import {
  SemverSchema,
  type ThemeManifest,
  ThemeManifestSchema,
  versionSatisfies,
} from "@coreleaf/schema/manifests";
import { checkInside, packageFolder, Refused, readJson, record } from "./package-files.ts";
import type { UploadedChoice } from "./plugin-discovery.ts";

export { realFileInside } from "./package-files.ts";

/** Why a theme cannot be used: the field at fault, and a message for the site's owner. */
export interface ThemeProblem {
  /** `package.json type`, `theme.json tokens.colors.primary`, `module`… */
  readonly field: string;
  readonly message: string;
}

/** A theme package found from `cms.config.ts` or the base theme, read without running it. */
export interface DiscoveredTheme {
  /** What `cms.config.ts` says (a package name or a path), or the base theme's name. */
  readonly source: string;
  readonly base: boolean;
  /** Uploaded from the admin, kept under `<dataDir>/themes` (ADR 0044). */
  readonly uploaded: boolean;
  /** From its `package.json`, when it could be read. */
  readonly name: string | null;
  readonly version: string | null;
  /** The package's real folder. */
  readonly root: string | null;
  readonly manifest: ThemeManifest | null;
  /** `null` when the theme can be activated. */
  readonly problem: ThemeProblem | null;
}

export interface ThemeDiscoveryOptions {
  /** The base theme's folder (`@coreleaf/theme-base`). */
  baseDir: string;
  /** `cms.config.ts` `themes`: package names or paths. */
  themes: readonly string[];
  /** Where names and relative paths are resolved from: the folder of `cms.config.ts`. */
  siteDir: string;
  /** The CMS's version, for `engines.cms`. */
  coreVersion: string;
  /**
   * The uploaded themes (ADR 0044), one version each: after those of
   * `cms.config.ts`, which win over an upload with the same name.
   */
  uploaded?: readonly UploadedChoice[] | undefined;
  /** The `preact` the server runs, for a plugin's peer range. */
  preactVersion: string;
}

/** The versions a theme is checked against. */
export type PackageVersions = Pick<ThemeDiscoveryOptions, "coreVersion" | "preactVersion">;

function discover(
  source: string,
  base: boolean,
  folder: () => string,
  options: PackageVersions,
  uploaded = false,
): DiscoveredTheme {
  let name: string | null = null;
  let version: string | null = null;
  let root: string | null = null;
  try {
    const dir = folder();
    try {
      root = realpathSync(dir);
    } catch {
      throw new Refused("themes", `${source} is not a folder`);
    }
    // A theme is files (ADR 0058): package.json is optional, theme.json then names it.
    const hasPackage = existsSync(join(root, "package.json"));
    if (hasPackage) {
      const pkg = record(readJson(join(root, "package.json"), "package.json"));
      if (typeof pkg["name"] === "string" && PackageNameSchema.safeParse(pkg["name"]).success) {
        name = pkg["name"];
      } else throw new Refused("package.json name", "package.json has no valid name");
      if (typeof pkg["version"] === "string" && SemverSchema.safeParse(pkg["version"]).success) {
        version = pkg["version"];
      } else throw new Refused("package.json version", "package.json has no valid version");
      const files = pkg["files"];
      if (
        Array.isArray(files) &&
        !files.some((file) => file === "theme.json" || file === "./theme.json")
      ) {
        throw new Refused("package.json files", "theme.json must be in the files of package.json");
      }
    }
    const parsed = ThemeManifestSchema.safeParse(readJson(join(root, "theme.json"), "theme.json"));
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      const path = issue?.path.join(".") ?? "";
      throw new Refused(
        path === "" ? "theme.json" : `theme.json ${path}`,
        issue?.message ?? "Invalid theme.json",
      );
    }
    const manifest = parsed.data;
    if (!hasPackage) {
      if (manifest.name === undefined) {
        throw new Refused(
          "theme.json name",
          "A theme without package.json gives its name in theme.json",
        );
      }
      if (manifest.version === undefined) {
        throw new Refused(
          "theme.json version",
          "A theme without package.json gives its version in theme.json",
        );
      }
      name = manifest.name;
      version = manifest.version;
    }
    if (manifest.name !== undefined && manifest.name !== name) {
      throw new Refused(
        "theme.json name",
        `theme.json says "${manifest.name}", package.json "${name}"`,
      );
    }
    if (manifest.version !== undefined && manifest.version !== version) {
      throw new Refused(
        "theme.json version",
        `theme.json says ${manifest.version}, package.json ${version}`,
      );
    }
    if (!versionSatisfies(options.coreVersion, manifest.engines.cms)) {
      throw new Refused(
        "theme.json engines.cms",
        `The theme needs CMS ${manifest.engines.cms}; this is ${options.coreVersion}`,
      );
    }
    manifest.assets.forEach((asset, index) => {
      checkInside(root ?? "", asset.path, `theme.json assets.${index}.path`);
    });
    return { source, base, uploaded, name, version, root, manifest, problem: null };
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return {
      source,
      base,
      uploaded,
      name,
      version,
      root,
      manifest: null,
      problem: { field: error.field, message: error.message },
    };
  }
}

/**
 * The themes a site can activate (ADR 0026): the base theme, then those of
 * `cms.config.ts`. Only `package.json` and `theme.json` are read; no module
 * is imported. A theme that cannot be used comes with its problem; a second
 * theme with a name already listed is refused.
 */
export function discoverThemes(options: ThemeDiscoveryOptions): DiscoveredTheme[] {
  const found = [discover(BASE_THEME, true, () => options.baseDir, options)];
  for (const source of options.themes) {
    const theme = discover(
      source,
      false,
      () => packageFolder(source, options.siteDir, "themes"),
      options,
    );
    const taken = found.find((other) => other.name !== null && other.name === theme.name);
    found.push(
      taken === undefined || theme.problem !== null
        ? theme
        : {
            ...theme,
            manifest: null,
            problem: {
              field: "themes",
              message: `Another theme is already called "${theme.name}" (${taken.source})`,
            },
          },
    );
  }
  // An uploaded theme the config also declares is ignored: the config wins (ADR 0044).
  for (const choice of options.uploaded ?? []) {
    if (found.some((theme) => theme.name === choice.name)) continue;
    found.push(
      discover(`upload:${choice.name}@${choice.version}`, false, () => choice.root, options, true),
    );
  }
  return found;
}

/** One theme package, by its folder, read as `discoverThemes` reads each (`cms check`). */
/**
 * Reads a theme found before again, from the same source (ADR 0058): in
 * development, after its files changed.
 */
export function rediscoverTheme(theme: DiscoveredTheme, options: PackageVersions): DiscoveredTheme {
  const folder = theme.root ?? theme.source;
  return discover(theme.source, theme.base, () => folder, options, theme.uploaded);
}

export function discoverTheme(
  dir: string,
  options: PackageVersions,
  uploaded?: { name: string; version: string },
): DiscoveredTheme {
  return uploaded === undefined
    ? discover(dir, false, () => dir, options)
    : discover(`upload:${uploaded.name}@${uploaded.version}`, false, () => dir, options, true);
}
