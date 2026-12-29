// Reading extension packages (themes, plugins) from disk without running them
// (ADR 0026, ADR 0033): where a package is, its JSON files, and paths kept
// inside it.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { PackageNameSchema } from "@coreleaf/schema";

/** A package that cannot be used: the field at fault, and a message for the site's owner. */
export class Refused extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

const isPath = (source: string) =>
  source.startsWith(".") || isAbsolute(source) || source.includes("\\");

/**
 * The folder of a package named in `cms.config.ts`: `node_modules/<name>`
 * in the site's folder or one of its parents, as Node resolves packages.
 * `node_modules` itself is never listed.
 */
export function packageFolder(source: string, siteDir: string, field: string): string {
  if (isPath(source)) return resolve(siteDir, source);
  if (!PackageNameSchema.safeParse(source).success) {
    throw new Refused(field, `"${source}" is neither a package name nor a path`);
  }
  for (let dir = resolve(siteDir); ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", ...source.split("/"));
    if (existsSync(join(candidate, "package.json"))) return candidate;
    if (dirname(dir) === dir) break;
  }
  throw new Refused(field, `The package "${source}" is not installed in the site's folder`);
}

export function readJson(file: string, field: string): unknown {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Refused(field, `${field} is missing`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Refused(field, `${field} is not valid JSON: ${(error as Error).message}`);
  }
}

export const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/**
 * The real path of a file the manifest names, after checking that it exists,
 * that its real path stays in the package (`root` is a real path: symlinks
 * that leave it are refused), and that it is a file. Throws with a message
 * for the site's owner.
 */
export function realFileInside(root: string, path: string): string {
  let real: string;
  try {
    real = realpathSync(join(root, path));
  } catch {
    throw new Error(`${path} does not exist`);
  }
  const inside = relative(root, real);
  if (inside === "" || inside.startsWith(`..${sep}`) || inside === ".." || isAbsolute(inside)) {
    throw new Error(`${path} leads outside the package`);
  }
  if (!statSync(real).isFile()) throw new Error(`${path} is not a file`);
  return real;
}

export function checkInside(root: string, path: string, field: string): void {
  try {
    realFileInside(root, path);
  } catch (error) {
    throw new Refused(field, (error as Error).message);
  }
}
