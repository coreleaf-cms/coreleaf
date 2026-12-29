// The site's folder holds its `.env` (ADR 0061): the server and the CLI read
// it themselves, so one variable, CMS_SITE_DIR, is all a process needs. What
// the environment already has wins, as with Node's `--env-file`.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";

/** The site's folder: CMS_SITE_DIR, or the current directory. */
export function siteDirOf(env: { readonly CMS_SITE_DIR?: string | undefined }): string {
  const value = env.CMS_SITE_DIR?.trim();
  return resolve(value === undefined || value === "" ? "." : value);
}

/**
 * Adds the variables of `<site>/.env` that `env` does not have, and returns
 * the file read, or null when there is none.
 */
export function loadSiteEnv(env: Record<string, string | undefined>): string | null {
  const file = join(siteDirOf(env), ".env");
  if (!existsSync(file)) return null;
  for (const [name, value] of Object.entries(parseEnv(readFileSync(file, "utf8")))) {
    if (env[name] === undefined) env[name] = value;
  }
  return file;
}
