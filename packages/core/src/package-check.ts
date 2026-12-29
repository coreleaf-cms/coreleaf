// `cms check` (ADR 0029, ADR 0036): reads a theme or a plugin package as the
// site would, without running it, and checks statically what the browser
// will load from it. An island's files import only Preact's modules of the
// import map and relative files the manifest lists as scripts; anything else
// fails to load in the browser, and the island never hydrates.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join, posix } from "node:path";
import { ADMIN_SHARED_MODULES, adminModulePaths, type PluginAdmin } from "@coreleaf/schema";
import { PLUGIN_ICONS, type ThemeManifest } from "@coreleaf/schema/manifests";
import { init, parse } from "es-module-lexer";
import {
  compileLiquidTheme,
  type LiquidThemeProblem,
  readLiquidThemeFiles,
} from "./liquid-theme.ts";
import { discoverPlugin } from "./plugin-discovery.ts";
import { readPackageAssets, ThemeAssetError } from "./theme-assets.ts";
import { discoverTheme, type PackageVersions } from "./theme-discovery.ts";

/** The specifiers of the islands' import map (ADR 0029): Preact, its hooks and its JSX runtime. */
export const ISLAND_IMPORTS = ["preact", "preact/hooks", "preact/jsx-runtime"] as const;
export type IslandImport = (typeof ISLAND_IMPORTS)[number];

/**
 * What the server code of a package uploaded from the admin may import by
 * name (ADR 0044): the core's own copies, given by a module hook, so a block's
 * hooks and the schemas the core checks are one instance with the core's.
 * Their versions go with `engines.cms`. Anything else is bundled.
 */
export const SERVER_SHARED_IMPORTS = [
  "@coreleaf/plugin-kit",
  "preact",
  "preact/hooks",
  "preact/jsx-runtime",
  "zod",
] as const;
export type ServerSharedImport = (typeof SERVER_SHARED_IMPORTS)[number];

/** The most files of server code the check follows. */
const SERVER_FILES_MAX = 2000;

/** The largest script the check reads: a bigger one is a problem, not a long parse. */
export const CHECK_FILE_MAX_BYTES = 5 * 1024 * 1024;

/** What is wrong with a package: the field at fault and, for a script, where. */
export interface PackageCheckProblem {
  /** `theme.json assets.2`, `package.json type`, `folder`… */
  readonly field: string;
  readonly message: string;
  /** The script, as the manifest lists it (`./islands/menu.js`). */
  readonly file: string | null;
  /** 1-based, in that script. */
  readonly line: number | null;
  readonly column: number | null;
}

export interface PackageCheck {
  /** `null` when the folder holds neither manifest, or both. */
  readonly kind: "theme" | "plugin" | null;
  readonly name: string | null;
  readonly version: string | null;
  /** The scripts whose imports were read. */
  readonly scripts: readonly string[];
  /** Empty when the package passes. */
  readonly problems: readonly PackageCheckProblem[];
  /**
   * What may be wrong but does not refuse the package: a Liquid theme's
   * variable the data model does not have, a translation a locale lacks.
   */
  readonly warnings: readonly PackageCheckProblem[];
}

const problem = (field: string, message: string): PackageCheckProblem => ({
  field,
  message,
  file: null,
  line: null,
  column: null,
});

/** `import.meta` is not an import: nothing is loaded. */
const IMPORT_META = 3;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

/** What a kind of script may import, and how its problems are worded. */
interface ScriptRules {
  /** The bare names of its import map. */
  readonly allowed: ReadonlySet<string>;
  /** "an island", "an admin module". */
  readonly what: string;
  /** The scripts it may import, as the manifest lists them. */
  readonly scripts: ReadonlySet<string>;
  /** Every file the manifest lists in the same place. */
  readonly listed: ReadonlySet<string>;
  /** Where the manifest lists them: `theme.json assets`, `plugin.json admin`. */
  readonly listName: string;
  /** Look for bundled copies of the shared libraries (admin modules). */
  readonly fingerprints: boolean;
}

/**
 * Marks of a bundled copy of a shared library (ADR 0037): React defines both
 * strings (its JSX and compiler runtimes, which may be bundled, never both),
 * ReactDOM its own internals. A safety net, not a guarantee.
 */
const FINGERPRINTS: readonly { library: string; marks: readonly string[]; external: string }[] = [
  {
    library: "ReactDOM",
    marks: ["__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE"],
    external: "react-dom",
  },
  {
    library: "React",
    marks: ["react.lazy", "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE"],
    external: "react",
  },
];

function position(source: string, offset: number): { line: number; column: number } {
  const before = source.slice(0, Math.max(0, offset));
  const lines = before.split("\n");
  return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
}

/**
 * Why `specifier`, imported by the listed script `from`, does not load in the
 * browser; `null` when it does.
 */
function refusal(specifier: string, from: string, rules: ScriptRules): string | null {
  if (rules.allowed.has(specifier)) return null;
  const names = [...rules.allowed].join(", ");
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const resolved = posix.normalize(posix.join(posix.dirname(from.slice(2)), specifier));
    if (resolved === ".." || resolved.startsWith("../")) {
      return `"${specifier}" leads outside the package`;
    }
    const path = `./${resolved}`;
    if (rules.scripts.has(path)) return null;
    if (rules.listed.has(path))
      return `"${specifier}" is listed in ${rules.listName.split(" ")[0]}, but not as a script`;
    return `"${specifier}" is not listed in ${rules.listName}, so it is not served`;
  }
  if (rules.allowed.size === 0) {
    // A Liquid theme's island (ADR 0058): no Preact, no package, nothing from elsewhere.
    return `"${specifier}" is not loaded: ${rules.what} imports only relative files listed in ${rules.listName}`;
  }
  if (specifier.startsWith("/") || SCHEME.test(specifier)) {
    return `"${specifier}" is not loaded: ${rules.what} imports only relative files of its package and ${names}`;
  }
  return `"${specifier}" is not in the import map: ${rules.what} imports only ${names} and relative files listed in ${rules.listName}${rules.fingerprints ? `; bundle it, and mark only ${names} as external` : ""}`;
}

function checkScript(
  path: string,
  field: string,
  body: Uint8Array,
  rules: ScriptRules,
): PackageCheckProblem[] {
  let source = "";
  const at = (message: string, offset: number | null): PackageCheckProblem => ({
    field,
    message,
    file: path,
    ...(offset === null ? { line: null, column: null } : position(source, offset)),
  });
  if (body.byteLength > CHECK_FILE_MAX_BYTES) {
    const mb = (CHECK_FILE_MAX_BYTES / 1024 / 1024).toFixed(0);
    return [at(`The script weighs more than ${mb} MB, the most the check reads`, null)];
  }
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    return [at("The script is not UTF-8 text", null)];
  }
  let imports: ReturnType<typeof parse>[0];
  try {
    [imports] = parse(source, path);
  } catch (error) {
    const offset = (error as { idx?: unknown }).idx;
    return [
      at(
        "The script is not a valid ES module",
        typeof offset === "number" && Number.isInteger(offset) ? offset : null,
      ),
    ];
  }
  const found: PackageCheckProblem[] = [];
  for (const entry of imports) {
    if (entry.t === IMPORT_META) continue;
    if (entry.n === undefined) {
      found.push(
        at(
          "import() of an expression cannot be checked: import a fixed path, a string literal",
          entry.ss,
        ),
      );
      continue;
    }
    const message = refusal(entry.n, path, rules);
    if (message !== null) found.push(at(message, entry.ss));
  }
  if (rules.fingerprints) {
    for (const { library, marks, external } of FINGERPRINTS) {
      const offsets = marks.map((mark) => source.indexOf(mark));
      if (offsets.every((offset) => offset >= 0)) {
        found.push(
          at(
            `The module bundles its own copy of ${library}: the admin shares one. Mark ${external} as external in your build, so the import map gives it`,
            Math.min(...offsets),
          ),
        );
      }
    }
  }
  return found;
}

/**
 * Checks the package in `dir`, a theme (`theme.json`) or a plugin
 * (`plugin.json`), as the site reads it (ADR 0026, ADR 0033), then reads the
 * imports of every script it lists. Nothing of the package is run.
 */
export interface PackageCheckOptions {
  /**
   * Check it as a package uploaded from the admin (ADR 0044): it has no
   * `node_modules`, so its server code imports by name only
   * `SERVER_SHARED_IMPORTS` and Node's built-in modules.
   */
  readonly upload?: boolean;
}

export async function checkPackage(
  dir: string,
  versions: PackageVersions,
  options: PackageCheckOptions = {},
): Promise<PackageCheck> {
  const none = (found: PackageCheckProblem): PackageCheck => ({
    kind: null,
    name: null,
    version: null,
    scripts: [],
    problems: [found],
    warnings: [],
  });
  let root: string;
  try {
    root = realpathSync(dir);
    if (!statSync(root).isDirectory()) throw new Error();
  } catch {
    return none(problem("folder", `${dir} is not a folder`));
  }
  const theme = existsSync(join(root, "theme.json"));
  const plugin = existsSync(join(root, "plugin.json"));
  if (theme && plugin) {
    return none(
      problem(
        "folder",
        "The folder has both theme.json and plugin.json: a package is a theme or a plugin",
      ),
    );
  }
  if (!theme && !plugin) {
    return none(problem("folder", "The folder has neither theme.json nor plugin.json"));
  }
  const kind = theme ? "theme" : "plugin";
  const manifestFile = `${kind}.json`;
  const found = theme ? discoverTheme(root, versions) : discoverPlugin(root, versions);
  const head = { kind, name: found.name, version: found.version } as const;
  if (found.problem !== null || found.manifest === null || found.root === null) {
    const { field, message } = found.problem ?? { field: manifestFile, message: "Unreadable" };
    return { ...head, scripts: [], problems: [problem(field, message)], warnings: [] };
  }
  const { manifest } = found;
  const paths = manifest.assets.map((asset) => asset.path);
  let files: ReturnType<typeof readPackageAssets>["files"];
  try {
    // The site's own reading: the same paths, limits and refusals.
    files = readPackageAssets({
      base: "",
      root: found.root,
      paths,
      file: manifestFile,
      owner: kind,
    }).files;
  } catch (error) {
    if (!(error instanceof ThemeAssetError)) throw error;
    return {
      ...head,
      scripts: [],
      problems: [problem(error.field, error.message)],
      warnings: [],
    };
  }
  const bodies = new Map([...files.values()].map((file) => [file.path, file]));
  const scripts = new Set(paths.filter((path) => bodies.get(path)?.kind === "script"));
  // A theme's islands are plain modules (ADR 0058): they import nothing but their own files.
  const isTheme = kind === "theme";
  const rules: ScriptRules = {
    allowed: new Set<string>(isTheme ? [] : ISLAND_IMPORTS),
    what: isTheme ? "a theme's island" : "an island",
    scripts,
    listed: new Set(paths),
    listName: `${manifestFile} assets`,
    fingerprints: false,
  };
  await init;
  const problems = paths.flatMap((path, index) => {
    const file = bodies.get(path);
    return file === undefined || file.kind !== "script"
      ? []
      : checkScript(path, `${manifestFile} assets.${index}`, file.body, rules);
  });
  const admin =
    kind === "plugin" && "admin" in manifest && manifest.admin !== undefined
      ? await checkAdminModules(found.root, manifest.admin)
      : { scripts: [], problems: [] };
  if (isTheme) {
    const liquid = checkLiquidTheme(found.root, manifest as ThemeManifest);
    return {
      ...head,
      scripts: [...scripts],
      problems: [...problems, ...serverCodeOf(found.root, new Set(paths)), ...liquid.problems],
      warnings: liquid.warnings,
    };
  }
  // Any package's names, on upload; not uploaded, its server code resolves from the site's node_modules.
  const entry = manifest.entry;
  const server =
    options.upload === true && entry !== undefined
      ? checkServerCode(found.root, entry, `${manifestFile} entry`)
      : { scripts: [], problems: [] };
  const icon = "icon" in manifest ? manifest.icon : undefined;
  const known: readonly string[] = PLUGIN_ICONS;
  return {
    ...head,
    scripts: [...scripts, ...admin.scripts, ...server.scripts],
    problems: [...problems, ...admin.problems, ...server.problems],
    warnings:
      icon === undefined || known.includes(icon)
        ? []
        : [
            problem(
              "plugin.json icon",
              `"${icon}" is not an icon of this CMS, so the admin shows "plug": the icons are ${PLUGIN_ICONS.join(", ")}`,
            ),
          ],
  };
}

/** What runs on a server, by its extension: a theme has none (ADR 0058). */
const CODE_FILE = /\.(?:[cm]?js|[cm]?ts|jsx|tsx)$/;

/**
 * A theme's files that would be code on the server: a script that is not
 * one of its assets (an island's), such as a module calling `defineTheme`.
 * A theme runs no code on the server, so each one refuses it. Only what the
 * package ships: with a `files` list in package.json, what it names, as npm
 * packs it; the theme's own tests stay out.
 */
function serverCodeOf(root: string, assets: ReadonlySet<string>): PackageCheckProblem[] {
  const found: PackageCheckProblem[] = [];
  const shipped = shippedFiles(root);
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = `${prefix}${entry.name}`;
      if (prefix === "" && shipped !== null && !shipped.has(entry.name)) continue;
      if (entry.isDirectory()) walk(join(dir, entry.name), `${path}/`);
      else if (entry.isFile() && CODE_FILE.test(entry.name) && !assets.has(`./${path}`)) {
        found.push(
          problem(
            `./${path}`,
            "A theme runs no code on the server: its templates are Liquid files, and a script is an island's asset listed in theme.json (ADR 0058)",
          ),
        );
      }
    }
  };
  walk(root, "");
  return found;
}

/** The top-level names a package.json `files` list ships; `null` without one. */
function shippedFiles(root: string): ReadonlySet<string> | null {
  let files: unknown;
  try {
    files = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { files?: unknown })
      .files;
  } catch {
    return null;
  }
  if (!Array.isArray(files)) return null;
  return new Set(
    files
      .filter((file): file is string => typeof file === "string")
      .map((file) => file.replace(/^\.\//, "").split("/")[0] ?? ""),
  );
}

/** A Liquid theme's files, as activation reads them (ADR 0058). */
function checkLiquidTheme(
  root: string,
  manifest: ThemeManifest,
): { problems: PackageCheckProblem[]; warnings: PackageCheckProblem[] } {
  const read = readLiquidThemeFiles(root);
  const compiled = compileLiquidTheme(read.files, manifest);
  const asProblem = (found: LiquidThemeProblem): PackageCheckProblem => ({
    field: found.file,
    message: found.message,
    file: found.line === null ? null : found.file,
    line: found.line,
    column: found.column,
  });
  return {
    problems: [...read.problems, ...compiled.problems].map(asProblem),
    warnings: compiled.warnings.map(asProblem),
  };
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Why a name the server code imports does not load in an uploaded package; null when it does. */
function serverRefusal(specifier: string): string | null {
  if ((SERVER_SHARED_IMPORTS as readonly string[]).includes(specifier)) return null;
  if (specifier.startsWith("node:") || isBuiltin(specifier)) return null;
  const names = SERVER_SHARED_IMPORTS.join(", ");
  if (specifier.startsWith("/") || SCHEME.test(specifier)) {
    return `"${specifier}" is not loaded: server code imports relative files of its package, Node's modules and ${names}`;
  }
  const name = specifier.startsWith("@")
    ? specifier.split("/").slice(0, 2).join("/")
    : (specifier.split("/")[0] ?? specifier);
  return `"${specifier}" is not shared by the server: bundle ${name} in your build. A package uploaded from the admin has no node_modules; its server code imports by name only ${names} and Node's modules`;
}

/**
 * Follows the server code of a package from its entry (ADR 0044): every file
 * it imports, relatively, must be in the package, and every name must be one
 * the server shares or a Node module. Nothing is run.
 */
function checkServerCode(
  root: string,
  entry: string,
  field: string,
): { scripts: string[]; problems: PackageCheckProblem[] } {
  const problems: PackageCheckProblem[] = [];
  const seen = new Set<string>();
  const queue = [posix.normalize(entry.replace(/^\.\//, ""))];
  while (queue.length > 0) {
    const path = queue.shift() ?? "";
    if (seen.has(path)) continue;
    seen.add(path);
    const shown = `./${path}`;
    if (seen.size > SERVER_FILES_MAX) {
      problems.push(problem(field, `The server code has more than ${SERVER_FILES_MAX} files`));
      break;
    }
    const at = (message: string, source: string, offset: number | null): PackageCheckProblem => ({
      field,
      message,
      file: shown,
      ...(offset === null ? { line: null, column: null } : position(source, offset)),
    });
    let body: Buffer;
    try {
      const full = join(root, path);
      if (!statSync(full).isFile()) throw new Error();
      body = readFileSync(full);
    } catch {
      problems.push(at("The file is not in the package", "", null));
      continue;
    }
    // JSON and other data files are read, not parsed as modules.
    if (!/\.m?js$/.test(path)) continue;
    if (body.byteLength > CHECK_FILE_MAX_BYTES) {
      const mb = (CHECK_FILE_MAX_BYTES / 1024 / 1024).toFixed(0);
      problems.push(at(`The script weighs more than ${mb} MB, the most the check reads`, "", null));
      continue;
    }
    let source: string;
    try {
      source = new TextDecoder("utf-8", { fatal: true }).decode(body);
    } catch {
      problems.push(at("The script is not UTF-8 text", "", null));
      continue;
    }
    let imports: ReturnType<typeof parse>[0];
    try {
      [imports] = parse(source, shown);
    } catch (error) {
      const offset = (error as { idx?: unknown }).idx;
      problems.push(
        at(
          "The script is not a valid ES module",
          source,
          typeof offset === "number" && Number.isInteger(offset) ? offset : null,
        ),
      );
      continue;
    }
    for (const item of imports) {
      if (item.t === IMPORT_META) continue;
      if (item.n === undefined) {
        problems.push(
          at(
            "import() of an expression cannot be checked: import a fixed path, a string literal",
            source,
            item.ss,
          ),
        );
        continue;
      }
      const specifier = item.n;
      if (specifier.startsWith("./") || specifier.startsWith("../")) {
        const resolved = posix.normalize(posix.join(posix.dirname(path), specifier));
        if (resolved === ".." || resolved.startsWith("../")) {
          problems.push(at(`"${specifier}" leads outside the package`, source, item.ss));
        } else if (!isFile(join(root, resolved))) {
          problems.push(
            at(
              `"${specifier}" is not a file of the package: name the file, with its extension`,
              source,
              item.ss,
            ),
          );
        } else {
          queue.push(resolved);
        }
        continue;
      }
      const message = serverRefusal(specifier);
      if (message !== null) problems.push(at(message, source, item.ss));
    }
  }
  return {
    scripts: [...seen].filter((path) => /\.m?js$/.test(path)).map((path) => `./${path}`),
    problems,
  };
}

/**
 * Checks a plugin's admin modules (ADR 0037): each imports only the admin's
 * shared names and the plugin's other admin modules, and bundles no copy of
 * React or ReactDOM. Run by `cms check` and at install.
 */
export async function checkAdminModules(
  root: string,
  admin: PluginAdmin,
): Promise<{ scripts: string[]; problems: PackageCheckProblem[] }> {
  const paths = adminModulePaths(admin);
  if (paths.length === 0) return { scripts: [], problems: [] };
  let files: ReturnType<typeof readPackageAssets>["files"];
  try {
    files = readPackageAssets({
      base: "",
      root,
      paths,
      file: "plugin.json",
      owner: "plugin",
    }).files;
  } catch (error) {
    if (!(error instanceof ThemeAssetError)) throw error;
    return {
      scripts: [],
      problems: [problem("plugin.json admin", error.message)],
    };
  }
  const listed = new Set(paths);
  await init;
  const rules: ScriptRules = {
    allowed: new Set<string>(ADMIN_SHARED_MODULES),
    what: "an admin module",
    scripts: listed,
    listed,
    listName: "plugin.json admin",
    fingerprints: true,
  };
  const problems = [...files.values()].flatMap((file) =>
    checkScript(file.path, "plugin.json admin", file.body, rules),
  );
  return { scripts: paths, problems };
}
