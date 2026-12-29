// The core's files for islands (ADR 0029): Preact's ES modules as its
// distribution ships them (minified), and the islands loader. Served under
// `/assets/core/<hash>/`, the hash of their content, so a new Preact or a new
// loader is a new URL. `preact/compat` is not served: islands use Preact.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { IslandImport } from "@coreleaf/core";
import { importMapText } from "@coreleaf/render";

export const CORE_ASSETS_PREFIX = "/assets/core/";

const JS = "text/javascript; charset=utf-8";
const CSS = "text/css; charset=utf-8";

/** The modules an island may import, by specifier, and the file each is served as. */
const PREACT_MODULES = {
  preact: "preact.mjs",
  "preact/hooks": "hooks.mjs",
  "preact/jsx-runtime": "jsx-runtime.mjs",
} as const satisfies Record<IslandImport, string>;

const LOADER = "islands.js";
const PREVIEW_SCRIPT = "preview.js";
const PREVIEW_STYLES = "preview.css";
const FORM_BACK_SCRIPT = "form-back.js";

export interface CoreAssets {
  /** `/assets/core/<hash>/<file>`. */
  url(file: string): string;
  /** The specifiers of Preact's modules and their URLs, for the import map. */
  readonly imports: Readonly<Record<string, string>>;
  /** The loader's URL. */
  readonly loader: string;
  /**
   * Preact and its hooks: preloaded by a page with a plugin's island, which
   * the loader hydrates. A Liquid theme's islands need neither (ADR 0058).
   */
  readonly preloads: readonly string[];
  /** The preview bar's stylesheet and script (ADR 0027): on preview pages only. */
  readonly preview: { readonly stylesheet: string; readonly script: string };
  /** The script of the core's page for a refused form (ADR 0040): its link goes back. */
  readonly formBack: string;
  file(path: string): { type: string; body: Uint8Array<ArrayBuffer> } | null;
}

function read(url: string | URL): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(readFileSync(fileURLToPath(url)));
}

export function createCoreAssets(): CoreAssets {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const [specifier, file] of Object.entries(PREACT_MODULES)) {
    files.set(file, read(import.meta.resolve(specifier)));
  }
  // From `src/public` and from `dist/public` alike: the loader is not compiled.
  files.set(LOADER, read(new URL("../../client/islands.js", import.meta.url)));
  files.set(PREVIEW_SCRIPT, read(new URL("../../client/preview.js", import.meta.url)));
  files.set(PREVIEW_STYLES, read(new URL("../../client/preview.css", import.meta.url)));
  files.set(FORM_BACK_SCRIPT, read(new URL("../../client/form-back.js", import.meta.url)));
  const hash = createHash("sha256");
  for (const [name, body] of files) hash.update(name).update(body);
  const base = `${CORE_ASSETS_PREFIX}${hash.digest("hex").slice(0, 16)}/`;
  const url = (file: string) => `${base}${file}`;
  return {
    url,
    imports: Object.fromEntries(
      Object.entries(PREACT_MODULES).map(([specifier, file]) => [specifier, url(file)]),
    ),
    loader: url(LOADER),
    preloads: [url(PREACT_MODULES.preact), url(PREACT_MODULES["preact/hooks"])],
    preview: { stylesheet: url(PREVIEW_STYLES), script: url(PREVIEW_SCRIPT) },
    formBack: url(FORM_BACK_SCRIPT),
    file(path) {
      if (!path.startsWith(base)) return null;
      const name = path.slice(base.length);
      const body = files.get(name);
      return body === undefined ? null : { type: name.endsWith(".css") ? CSS : JS, body };
    },
  };
}

/** The import map of a page with islands: Preact's modules, and each island of the theme. */
export function islandsImportMap(
  core: CoreAssets,
  islands: Readonly<Record<string, string>>,
): { text: string; hash: string } {
  const text = importMapText({
    ...core.imports,
    ...Object.fromEntries(
      Object.entries(islands).map(([name, url]) => [`cms-island/${name}`, url]),
    ),
  });
  return { text, hash: createHash("sha256").update(text).digest("base64") };
}
