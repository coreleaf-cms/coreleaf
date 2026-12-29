import { realpathSync } from "node:fs";
import { join } from "node:path";
import { PackageNameSchema } from "@coreleaf/schema";
import {
  type PluginManifest,
  PluginManifestSchema,
  SemverSchema,
  versionSatisfies,
} from "@coreleaf/schema/manifests";
import { checkInside, packageFolder, Refused, readJson, record } from "./package-files.ts";

/** Why a plugin cannot be used: the field at fault, and a message for the site's owner. */
export interface PluginProblem {
  /** `package.json type`, `plugin.json permissions.http:fetch.hosts`, `plugins.packages`… */
  readonly field: string;
  readonly message: string;
}

/** A plugin package, bundled or from `cms.config.ts`, read without running it (ADR 0033). */
export interface DiscoveredPlugin {
  /** What `cms.config.ts` says (a package name or a path), or a bundled plugin's folder. */
  readonly source: string;
  /** Shipped with the core (ADR 0045). */
  readonly bundled: boolean;
  /** Uploaded from the admin, kept under `<dataDir>/plugins` (ADR 0044). */
  readonly uploaded: boolean;
  /** From its `package.json`, when it could be read. */
  readonly name: string | null;
  readonly version: string | null;
  /** The package's real folder. */
  readonly root: string | null;
  readonly manifest: PluginManifest | null;
  /** `null` when the plugin can be installed and activated. */
  readonly problem: PluginProblem | null;
}

export interface PluginDiscoveryOptions {
  /** The folders of the bundled plugins (ADR 0045). */
  bundled: readonly string[];
  /** `cms.config.ts` `plugins.packages`: package names or paths. */
  packages: readonly string[];
  /** Where names and relative paths are resolved from: the folder of `cms.config.ts`. */
  siteDir: string;
  /** The CMS's version, for `engines.cms`. */
  coreVersion: string;
  /**
   * The uploaded plugins (ADR 0044), one version each: after those of
   * `cms.config.ts`, which win over an upload with the same name.
   */
  uploaded?: readonly UploadedChoice[] | undefined;
}

/** The version of an uploaded package the site uses. */
export interface UploadedChoice {
  readonly name: string;
  readonly version: string;
  readonly root: string;
}

const FIELD = "plugins.packages";

function discover(
  source: string,
  bundled: boolean,
  folder: () => string,
  options: Pick<PluginDiscoveryOptions, "coreVersion">,
  uploaded = false,
): DiscoveredPlugin {
  let name: string | null = null;
  let version: string | null = null;
  let root: string | null = null;
  try {
    const dir = folder();
    try {
      root = realpathSync(dir);
    } catch {
      throw new Refused(FIELD, `${source} is not a folder`);
    }
    const pkg = record(readJson(join(root, "package.json"), "package.json"));
    if (typeof pkg["name"] === "string" && PackageNameSchema.safeParse(pkg["name"]).success) {
      name = pkg["name"];
    } else throw new Refused("package.json name", "package.json has no valid name");
    if (typeof pkg["version"] === "string" && SemverSchema.safeParse(pkg["version"]).success) {
      version = pkg["version"];
    } else throw new Refused("package.json version", "package.json has no valid version");
    if (pkg["type"] !== "module") {
      throw new Refused(
        "package.json type",
        'A plugin is an ES module package: its package.json needs "type": "module"',
      );
    }
    const files = pkg["files"];
    if (
      Array.isArray(files) &&
      !files.some((file) => file === "plugin.json" || file === "./plugin.json")
    ) {
      throw new Refused("package.json files", "plugin.json must be in the files of package.json");
    }
    const parsed = PluginManifestSchema.safeParse(
      readJson(join(root, "plugin.json"), "plugin.json"),
    );
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      const path = issue?.path.join(".") ?? "";
      throw new Refused(
        path === "" ? "plugin.json" : `plugin.json ${path}`,
        issue?.message ?? "Invalid plugin.json",
      );
    }
    const manifest = parsed.data;
    if (manifest.name !== name) {
      throw new Refused(
        "plugin.json name",
        `plugin.json says "${manifest.name}", package.json "${name}"`,
      );
    }
    if (manifest.version !== version) {
      throw new Refused(
        "plugin.json version",
        `plugin.json says ${manifest.version}, package.json ${version}`,
      );
    }
    if (!versionSatisfies(options.coreVersion, manifest.engines.cms)) {
      throw new Refused(
        "plugin.json engines.cms",
        `The plugin needs CMS ${manifest.engines.cms}; this is ${options.coreVersion}`,
      );
    }
    checkInside(root, manifest.entry, "plugin.json entry");
    return { source, bundled, uploaded, name, version, root, manifest, problem: null };
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return {
      source,
      bundled,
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
 * The plugins a site can install (ADR 0033): the bundled ones, then those of
 * `cms.config.ts`. Only `package.json` and `plugin.json` are read; no module
 * is imported. A plugin that cannot be used comes with its problem; a second
 * plugin with a name already listed is refused.
 */
export function discoverPlugins(options: PluginDiscoveryOptions): DiscoveredPlugin[] {
  const found: DiscoveredPlugin[] = [];
  const add = (plugin: DiscoveredPlugin) => {
    const taken = found.find((other) => other.name !== null && other.name === plugin.name);
    found.push(
      taken === undefined || plugin.problem !== null
        ? plugin
        : {
            ...plugin,
            manifest: null,
            problem: {
              field: plugin.bundled ? "plugins" : FIELD,
              message: `Another plugin is already called "${plugin.name}" (${taken.source})`,
            },
          },
    );
  };
  for (const dir of options.bundled) add(discover(dir, true, () => dir, options));
  for (const source of options.packages) {
    add(discover(source, false, () => packageFolder(source, options.siteDir, FIELD), options));
  }
  // An uploaded plugin the config also declares is ignored: the config wins (ADR 0044).
  for (const choice of options.uploaded ?? []) {
    if (found.some((plugin) => plugin.name === choice.name)) continue;
    add(
      discover(`upload:${choice.name}@${choice.version}`, false, () => choice.root, options, true),
    );
  }
  return found;
}

/** One plugin package, by its folder, read as `discoverPlugins` reads each (`cms check`). */
export function discoverPlugin(
  dir: string,
  options: Pick<PluginDiscoveryOptions, "coreVersion">,
  uploaded?: { name: string; version: string },
): DiscoveredPlugin {
  return uploaded === undefined
    ? discover(dir, false, () => dir, options)
    : discover(`upload:${uploaded.name}@${uploaded.version}`, false, () => dir, options, true);
}
