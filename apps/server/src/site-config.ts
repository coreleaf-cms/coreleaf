import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type ResolvedConfig, resolveConfig } from "@coreleaf/core";

export interface ConfigLogger {
  info(message: string): void;
  warn(message: string): void;
}

/**
 * Loads `cms.config.ts` (ADR 0010, ADR 0016). Node runs it with type
 * stripping: only erasable TypeScript, explicit `.ts` extensions in local
 * imports, and no `tsconfig` paths. Without the file, the site has only the
 * bundled plugins' content types. What it says the old way is logged as a warning.
 */
export async function loadSiteConfig(file: string, logger: ConfigLogger): Promise<ResolvedConfig> {
  const path = resolve(file);
  if (!existsSync(path)) {
    logger.info(`No ${file}: the site has the bundled plugins' content types only`);
    return resolveConfig(undefined);
  }
  let module: { default?: unknown };
  try {
    module = (await import(pathToFileURL(path).href)) as { default?: unknown };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not load ${path}: ${reason}\nNode runs it without a build step: use only erasable TypeScript (no enum, namespace or parameter properties), write local imports with their .ts extension, and do not rely on tsconfig paths.`,
      { cause: error },
    );
  }
  if (module.default === undefined) {
    throw new Error(`${path} has no default export; export default defineConfig({ … })`);
  }
  const resolved = resolveConfig(module.default);
  for (const warning of resolved.warnings) logger.warn(`${path}: ${warning}`);
  return resolved;
}
