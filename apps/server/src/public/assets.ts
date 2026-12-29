// The public site's files (ADR 0029): the active theme's, from the map in
// memory built when it was activated, the tokens' stylesheet and the core's
// files for islands. A URL is only ever a key: never a path on disk. A page
// links the global styles always, and a block's or an island's files only
// when its body used them.
import { createHash } from "node:crypto";
import {
  type ActiveTheme,
  type BlockCspSource,
  PLUGIN_ASSETS_PREFIX,
  type RunningPluginAssets,
  resolveTokens,
  THEME_ASSETS_PREFIX,
} from "@coreleaf/core";
import { type DocumentScripts, type PageUse, tokensStylesheet } from "@coreleaf/render";
import {
  type CspDirective,
  cspSource,
  THEME_ASSET_TYPES,
  themeAssetExtension,
} from "@coreleaf/schema";
import {
  CORE_ASSETS_PREFIX,
  type CoreAssets,
  createCoreAssets,
  islandsImportMap,
} from "./core-assets.ts";
import type { PageCspSources } from "./csp.ts";

export const ASSETS_PREFIX = "/assets/";

/** Every file: cached for a year, its type never sniffed. */
export const ASSET_HEADERS = {
  "cache-control": "public, max-age=31536000, immutable",
  "x-content-type-options": "nosniff",
} as const;

/** An SVG opened on its own runs nothing and loads nothing. */
export const SVG_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

const TOKENS_URL = /^\/assets\/site\/tokens\.[0-9a-f]{16}\.css$/;
const CSS = "text/css; charset=utf-8";
/** Stylesheets kept after the tokens change, for pages still cached with the old URL. */
const KEPT_STYLESHEETS = 16;

export interface AssetFile {
  type: string;
  body: Uint8Array<ArrayBuffer>;
}

/** The files of one page, chosen from what its body used. */
export interface PageFiles {
  readonly stylesheets: readonly string[];
  /** `null` without islands: the page has no script. */
  readonly scripts: DocumentScripts | null;
  /** The import map's SHA-256 (base64), for the page's CSP; `null` without islands. */
  readonly importMapHash: string | null;
  /** The origins its plugin blocks need in the CSP (ADR 0049); `null` for none. */
  readonly cspSources: PageCspSources | null;
}

export interface SiteAssets {
  /** The page's stylesheets, in order: the tokens' file, then the theme's global styles. */
  stylesheets(): Promise<string[]>;
  /** Reads what a page needs before it renders; then chooses its files from what it used. */
  forPage(): Promise<(used: PageUse) => PageFiles>;
  /** The file at a URL path; `null` when there is none. */
  file(path: string): Promise<AssetFile | null>;
  /** The preview bar's stylesheet and script, under the core's files (ADR 0027). */
  readonly preview: { readonly stylesheet: string; readonly script: string };
  /** The script of the core's page for a refused form (ADR 0040). */
  readonly formBack: string;
}

export interface SiteAssetsOptions {
  theme: () => ActiveTheme | null;
  /** The stored overrides of a theme's tokens (`theme.tokens.<name>`). */
  overrides: (theme: string) => Promise<unknown>;
  /** The core's files for islands. Default: Preact's and the loader, read once. */
  core?: CoreAssets | undefined;
  /** The running plugins' files: block styles and island scripts (ADR 0036). */
  plugins?: (() => readonly RunningPluginAssets[]) | undefined;
  /** A plugin setting's value, for the origins its blocks take from it (ADR 0049). */
  setting?: ((key: string) => Promise<unknown>) | undefined;
  /** Told of a stored value no policy can take: it is left out. */
  warn?: ((message: string) => void) | undefined;
}

const isScript = (path: string) => {
  const extension = themeAssetExtension(path);
  return extension !== null && THEME_ASSET_TYPES[extension].kind === "script";
};
const isStyle = (path: string) => themeAssetExtension(path) === "css";

/** The origins of the blocks a page used, by directive and sorted; `null` for none. */
function pageCspSources(
  origins: readonly (BlockCspSource & { origin: string })[],
  blocks: ReadonlySet<string>,
): PageCspSources | null {
  const by: Partial<Record<CspDirective, Set<string>>> = {};
  for (const source of origins) {
    if (!blocks.has(source.block)) continue;
    const set = by[source.directive] ?? new Set<string>();
    set.add(source.origin);
    by[source.directive] = set;
  }
  const directives = Object.entries(by);
  if (directives.length === 0) return null;
  return Object.fromEntries(directives.map(([directive, set]) => [directive, [...set].sort()]));
}

export function createSiteAssets(options: SiteAssetsOptions): SiteAssets {
  const sheets = new Map<string, Uint8Array<ArrayBuffer>>();
  let last: { key: string; url: string } | null = null;
  const core = options.core ?? createCoreAssets();
  const runningPlugins = () => options.plugins?.() ?? [];
  // Per active theme and running plugins (their files' hashes): islands' scripts and the import map.
  let islandsOf: {
    hash: string;
    urls: Record<string, string>;
    map: ReturnType<typeof islandsImportMap>;
  } | null = null;

  function islands(theme: ActiveTheme, plugins: readonly RunningPluginAssets[]) {
    const hash = [theme.assets.hash, ...plugins.map((plugin) => plugin.assets.hash)].join(":");
    if (islandsOf?.hash === hash) return islandsOf;
    const urls: Record<string, string> = {};
    for (const asset of theme.manifest.assets) {
      if (!isScript(asset.path)) continue;
      for (const island of asset.uses?.islands ?? []) urls[island] = theme.assets.url(asset.path);
    }
    // A Liquid theme names each island's script in its declaration (ADR 0058).
    for (const [island, declared] of Object.entries(theme.manifest.islands)) {
      urls[island] = theme.assets.url(declared.script);
    }
    // A plugin's islands are named after its namespace: they cannot take a theme's.
    for (const plugin of plugins) {
      for (const asset of plugin.listed) {
        if (!isScript(asset.path)) continue;
        for (const island of asset.uses?.islands ?? []) {
          urls[island] = plugin.assets.url(asset.path);
        }
      }
    }
    islandsOf = { hash, urls, map: islandsImportMap(core, urls) };
    return islandsOf;
  }

  /**
   * The origins each running plugin's blocks need, read from their settings
   * once per page (ADR 0049). A stored value no policy can take (from before
   * the binding, or written around the admin) gives none, with a warning.
   */
  async function blockOrigins(
    plugins: readonly RunningPluginAssets[],
  ): Promise<readonly (BlockCspSource & { origin: string })[]> {
    const read = options.setting;
    if (read === undefined) return [];
    const sources = plugins.flatMap((plugin) => plugin.csp);
    const found = await Promise.all(
      sources.map(async (source) => {
        const result = cspSource(await read(source.setting));
        if (!result.ok) {
          options.warn?.(
            `The setting ${source.setting} is not an address the page's policy can take, so ${source.block} gets no ${source.directive}: ${result.message}`,
          );
          return [];
        }
        return result.origin === null ? [] : [{ ...source, origin: result.origin }];
      }),
    );
    return found.flat();
  }

  /** `/assets/site/tokens.<hash>.css`, from the active theme's tokens and fonts. */
  async function tokensUrl(theme: ActiveTheme): Promise<string> {
    const overrides = await options.overrides(theme.name);
    const key = JSON.stringify([theme.name, theme.assets.hash, overrides]);
    if (last?.key === key) return last.url;
    const css = tokensStylesheet({
      // One token at a time: an override the theme no longer accepts falls back to its default (ADR 0030).
      tokens: resolveTokens(theme.manifest, overrides).tokens,
      fonts: theme.manifest.fonts,
      assetUrl: (path) => theme.assets.url(path),
    });
    const url = `/assets/site/tokens.${createHash("sha256").update(css).digest("hex").slice(0, 16)}.css`;
    sheets.delete(url);
    sheets.set(url, new TextEncoder().encode(css));
    for (const old of sheets.keys()) {
      if (sheets.size <= KEPT_STYLESHEETS) break;
      sheets.delete(old);
    }
    last = { key, url };
    return url;
  }

  return {
    async stylesheets() {
      const theme = options.theme();
      if (theme === null) return [];
      const global = theme.manifest.assets
        .filter((asset) => asset.uses === undefined && themeAssetExtension(asset.path) === "css")
        .map((asset) => theme.assets.url(asset.path));
      return [await tokensUrl(theme), ...global];
    },

    async forPage() {
      const theme = options.theme();
      if (theme === null)
        return () => ({ stylesheets: [], scripts: null, importMapHash: null, cspSources: null });
      const tokens = await tokensUrl(theme);
      const plugins = runningPlugins();
      const origins = await blockOrigins(plugins);
      return (used) => {
        const cspSources = pageCspSources(origins, used.blocks);
        const stylesheets = [tokens];
        // A plugin's block styles, only on pages whose body used the block (ADR 0036).
        for (const plugin of plugins) {
          for (const asset of plugin.listed) {
            if (!isStyle(asset.path)) continue;
            const blocks = (asset.uses?.blocks ?? []).map(
              (block) => `${plugin.namespace}/${block}`,
            );
            if (
              blocks.some((block) => used.blocks.has(block)) ||
              (asset.uses?.islands ?? []).some((island) => used.islands.has(island))
            ) {
              stylesheets.push(plugin.assets.url(asset.path));
            }
          }
        }
        for (const asset of theme.manifest.assets) {
          if (themeAssetExtension(asset.path) !== "css") continue;
          const { uses } = asset;
          if (
            uses === undefined ||
            uses.blocks.some((block) => used.blocks.has(block)) ||
            uses.islands.some((island) => used.islands.has(island))
          ) {
            stylesheets.push(theme.assets.url(asset.path));
          }
        }
        if (used.islands.size === 0) {
          return { stylesheets, scripts: null, importMapHash: null, cspSources };
        }
        const { urls, map } = islands(theme, plugins);
        // An island that waits to be seen is not preloaded: the loader imports it then.
        const present = [...used.islands].flatMap((island) => {
          const url = urls[island];
          return url === undefined || used.deferred.has(island) ? [] : [url];
        });
        // Preact only for an island it hydrates: a Liquid theme's are mounted by their scripts.
        const hydrated = [...used.islands].some((island) => !used.mounted.has(island));
        return {
          stylesheets,
          scripts: {
            importMap: map.text,
            modulePreloads: [...(hydrated ? core.preloads : []), core.loader, ...present],
            modules: [core.loader],
          },
          importMapHash: map.hash,
          cspSources,
        };
      };
    },

    preview: core.preview,
    formBack: core.formBack,

    async file(path) {
      if (path.startsWith(CORE_ASSETS_PREFIX)) return core.file(path);
      const theme = options.theme();
      if (path.startsWith(PLUGIN_ASSETS_PREFIX)) {
        for (const plugin of runningPlugins()) {
          const file = plugin.assets.files.get(path);
          if (file !== undefined) return { type: file.type, body: file.body };
        }
        return null;
      }
      if (path.startsWith(THEME_ASSETS_PREFIX)) {
        const file = theme?.assets.files.get(path);
        return file === undefined ? null : { type: file.type, body: file.body };
      }
      if (!TOKENS_URL.test(path)) return null;
      if (!sheets.has(path) && theme !== null) await tokensUrl(theme);
      const body = sheets.get(path);
      return body === undefined ? null : { type: CSS, body };
    },
  };
}
