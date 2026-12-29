import { realpathSync } from "node:fs";
import { isBuiltin, type ModuleHooks, registerHooks } from "node:module";
import { extname, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { SERVER_SHARED_IMPORTS, type ServerSharedImport } from "@coreleaf/core";

/**
 * The server's own copies of what an uploaded theme or plugin imports by
 * name (ADR 0044): the URLs the core loads, so both use one instance.
 * Resolved from here, with the server's conditions (`development` in dev).
 */
export function sharedImportUrls(): Record<ServerSharedImport, string> {
  return Object.fromEntries(
    SERVER_SHARED_IMPORTS.map((name) => [name, import.meta.resolve(name)]),
  ) as Record<ServerSharedImport, string>;
}

/** A name an uploaded package imports that the server does not share. */
export class UnsharedImportError extends Error {
  readonly code = "ERR_MODULE_NOT_FOUND";
}

function real(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
}

const isPath = (specifier: string) =>
  specifier.startsWith("./") ||
  specifier.startsWith("../") ||
  specifier.startsWith("/") ||
  specifier.startsWith("file:");

// Modules load from real paths: a folder behind a link is matched by both.
const prefixesOf = (folders: readonly string[]) =>
  [...new Set(folders.flatMap((folder) => [folder, real(folder)]))].map((folder) =>
    pathToFileURL(folder).href.replace(/\/?$/, "/"),
  );

/**
 * Resolves the imports of the files under `folders` (`<dataDir>/plugins`,
 * `<dataDir>/themes`): a shared name goes to the server's copy, wherever the
 * data directory is; Node's modules and the package's own files resolve as
 * usual; any other name is refused, so a `node_modules` above the data
 * directory is never used. Other modules are not touched.
 *
 * `site`, the site's folder (ADR 0061): `cms.config.ts` and the site's own
 * themes and plugins follow the same rules, so the site needs no
 * `node_modules` of its own. A package the site installed in a `node_modules`
 * of its folder (listed by name in `cms.config.ts`) still gets the server's
 * copy of a shared name, and resolves its other dependencies as Node does.
 */
export function registerSharedImports(
  folders: readonly string[],
  urls: Readonly<Record<string, string>> = sharedImportUrls(),
  site?: string,
): ModuleHooks {
  const prefixes = prefixesOf(folders);
  const sitePrefixes = site === undefined ? [] : prefixesOf([site]);
  return registerHooks({
    resolve(specifier, context, nextResolve) {
      const parent = context.parentURL;
      if (parent === undefined) return nextResolve(specifier, context);
      const uploaded = prefixes.some((prefix) => parent.startsWith(prefix));
      const own = sitePrefixes.find((prefix) => parent.startsWith(prefix));
      if (!uploaded && own === undefined) return nextResolve(specifier, context);
      const shared = Object.hasOwn(urls, specifier) ? urls[specifier] : undefined;
      if (shared !== undefined) return { url: shared, shortCircuit: true };
      // The site's own files import the CMS by its name (ADR 0062); an uploaded
      // package never does: the server is not one of its imports.
      if (!uploaded && specifier === "coreleaf") return { url: SERVER_INDEX, shortCircuit: true };
      if (isPath(specifier) || specifier.startsWith("node:") || isBuiltin(specifier)) {
        return nextResolve(specifier, context);
      }
      if (!uploaded && own !== undefined && parent.slice(own.length).includes("node_modules/")) {
        return nextResolve(specifier, context);
      }
      throw new UnsharedImportError(
        `"${specifier}" is not shared by the server: bundle it in the package's build (imported from ${parent})`,
      );
    },
  });
}

/** The server's own entry, `coreleaf`: from the sources in development, from `dist` built. */
const SERVER_INDEX = new URL(`./index${extname(import.meta.url)}`, import.meta.url).href;

/** The server's own package folder: what is inside it is the CMS, never the site. */
const SERVER_DIR = resolve(import.meta.dirname, "..");

const inside = (folder: string, parent: string) => {
  const path = relative(parent, folder);
  return path === "" || (!path.startsWith("..") && !path.startsWith("/"));
};

/**
 * The site's folder as `registerSharedImports` covers it, or undefined when
 * it holds the CMS's own code or sits inside it (a server run from its own
 * folder, as its tests are): the CMS's imports are never refused.
 */
export function siteImportsFolder(site: string): string | undefined {
  const server = real(SERVER_DIR);
  const folder = real(site);
  return inside(server, folder) || inside(folder, server) ? undefined : folder;
}

/** For a process that loads `cms.config.ts` without booting the server (the CLI). */
export function registerSiteImports(site: string): ModuleHooks | undefined {
  const folder = siteImportsFolder(site);
  return folder === undefined ? undefined : registerSharedImports([], sharedImportUrls(), folder);
}
