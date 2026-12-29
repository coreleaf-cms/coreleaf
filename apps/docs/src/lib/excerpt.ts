// What a guide shows of a file of the repository (ADR 0050): read when the
// docs are built, so a sample is always the code that is built and tested.
// A missing file, region or key fails the build instead of showing old code.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** The repository's root: the docs are built from `apps/docs`. */
export const ROOT = resolve(process.cwd(), "../..");

// `//` in TypeScript and JavaScript; `#` in shell scripts, YAML, Caddyfiles and
// env files; `/* … */` in CSS.
const MARK =
  /^\s*(?:\/\/ #(?:end)?region\b.*|# #(?:end)?region\b.*|\/\* #(?:end)?region\b.*\*\/\s*)$/;
const isMark = (line: string, kind: "region" | "endregion", name: string) =>
  line.trim() === `// #${kind} ${name}` ||
  line.trim() === `# #${kind} ${name}` ||
  line.trim() === `/* #${kind} ${name} */`;

/** The lines between `// #region <name>` and `// #endregion <name>` (or `# #region`, or CSS's comment form), without other markers, dedented. */
export function region(source: string, name: string): string {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => isMark(line, "region", name));
  const end = lines.findIndex((line, at) => at > start && isMark(line, "endregion", name));
  if (start === -1 || end === -1) throw new Error(`No region "${name}"`);
  const body = lines.slice(start + 1, end).filter((line) => !MARK.test(line));
  const indent = Math.min(
    ...body.filter((line) => line.trim() !== "").map((line) => /^ */.exec(line)?.[0].length ?? 0),
  );
  return body.map((line) => line.slice(indent)).join("\n");
}

/** Some top-level keys of a JSON file, in the file's order, as JSON. */
export function jsonKeys(source: string, keys: readonly string[]): string {
  const data = JSON.parse(source) as Record<string, unknown>;
  const missing = keys.filter((key) => !(key in data));
  if (missing.length > 0) throw new Error(`No key ${missing.join(", ")}`);
  const picked = Object.fromEntries(Object.entries(data).filter(([key]) => keys.includes(key)));
  return JSON.stringify(picked, null, 2);
}

/** A file of the repository, a region of it, or some of its keys. */
export function excerpt(
  file: string,
  options: { region?: string | undefined; keys?: readonly string[] | undefined } = {},
  root: string = ROOT,
): string {
  const source = readFileSync(join(root, file), "utf8");
  try {
    if (options.region !== undefined) return region(source, options.region);
    if (options.keys !== undefined) return jsonKeys(source, options.keys);
    return source
      .split("\n")
      .filter((line) => !MARK.test(line))
      .join("\n")
      .trimEnd();
  } catch (error) {
    throw new Error(`${file}: ${(error as Error).message}`);
  }
}
