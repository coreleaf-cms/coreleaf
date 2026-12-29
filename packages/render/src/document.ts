import type { HeadElement } from "@coreleaf/schema";
import { type ComponentChild, Fragment, h } from "preact";
import { renderToString } from "preact-render-to-string";
import { type PageUse, recordPageUse } from "./islands.ts";
import { SafeHtml } from "./liquid/safe-html.ts";
import { type SeoHead, seoElements } from "./seo.ts";

/** The scripts of a page with islands (ADR 0029). */
export interface DocumentScripts {
  /** The import map's JSON, from `importMapText`: its SHA-256 is in the page's CSP. */
  readonly importMap: string;
  /** Modules fetched early, so they do not load one after another. */
  readonly modulePreloads: readonly string[];
  /** Module scripts: the core's islands loader. */
  readonly modules: readonly string[];
}

/** The files a page links, chosen from what its body used. */
export interface DocumentAssets {
  readonly stylesheets: readonly string[];
  /** `null` on a page without islands: it has no script at all. */
  readonly scripts: DocumentScripts | null;
}

/** What the core puts around a theme's body (ADR 0027). */
export interface DocumentParts {
  /** `<html lang>`: the site's locale. */
  lang: string;
  title: string;
  /** Stylesheet URLs, in order: the tokens' file, then the theme's. Ignored with `assets`. */
  stylesheets?: readonly string[] | undefined;
  /** The files to link, from what the body used; it renders before the head. */
  assets?: ((used: PageUse) => DocumentAssets) | undefined;
  /** `noindex` with `reading.discourageSearchEngines`. */
  noindex?: boolean | undefined;
  /** The description, canonical URL, Open Graph and feed link of a public page. */
  seo?: SeoHead | undefined;
  /**
   * `site.icon`'s media id: the icons' links, with it as their version so a
   * new icon is fetched again (ADR 0027, amended). None without an icon.
   */
  icon?: string | null | undefined;
  /**
   * What plugins add to the head (`render:head`, ADR 0038), already checked
   * against `HeadElementSchema`: after the core's own elements.
   */
  head?: readonly HeadElement[] | undefined;
  /**
   * A preview's bar (ADR 0027): the core's, first in `<body>`, with its own
   * stylesheet after the theme's and its module script. The theme does not
   * render it and cannot remove it.
   */
  preview?: { bar: ComponentChild; stylesheet: string; script: string } | undefined;
  /**
   * The page's body, or a function that builds it: templates and `richText`
   * run inside it, so what they use is recorded.
   */
  body: ComponentChild | SafeHtml | (() => ComponentChild | SafeHtml);
}

/**
 * An import map's text: JSON with `<`, `>` and `&` escaped, so it cannot
 * close its element. The page writes exactly this text, and the CSP hashes it.
 */
export function importMapText(imports: Readonly<Record<string, string>>): string {
  return JSON.stringify({ imports }).replace(
    /[<>&]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/**
 * JSON-LD's text (ADR 0038): `JSON.stringify`, then `<`, `>` and `&` written
 * as `\u003c`, `\u003e` and `\u0026`, and U+2028 and U+2029 escaped, so it
 * cannot close its element nor break a script that reads it. The one place
 * the core writes the text of a `<script type="application/ld+json">`:
 * Preact would escape its quotes and break it.
 */
export function jsonLdText(data: unknown): string {
  const text = JSON.stringify(data);
  if (text === undefined) throw new Error("JSON-LD must be a JSON value");
  return text.replace(
    /[<>&\u2028\u2029]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** Plugins' meta and link elements, and their JSON-LD blocks as data, never run. */
function headOf(elements: readonly HeadElement[]): string {
  const tags = renderToString(
    h(
      Fragment,
      null,
      ...elements.map((element) => {
        if (element.kind === "meta") {
          return h("meta", {
            ...(element.name !== undefined && { name: element.name }),
            ...(element.property !== undefined && { property: element.property }),
            content: element.content,
          });
        }
        if (element.kind === "link") {
          const { kind: _, ...attributes } = element;
          return h("link", attributes);
        }
        return null;
      }),
    ),
  );
  const blocks = elements
    .filter((element) => element.kind === "jsonLd")
    .map((element) => `<script type="application/ld+json">${jsonLdText(element.data)}</script>`)
    .join("");
  return tags + blocks;
}

/**
 * A whole page, and what its body used: doctype, `<html lang>`, the charset
 * first in `<head>`, a viewport, the title and the stylesheets; on a page
 * with islands, the import map, the preloads and the loader. The body renders
 * first, so the head links only what it used. The import map is the only
 * inline script, written as text (Preact would escape its quotes); nothing
 * else is inline: the public CSP refuses it (ADR 0029).
 */
export function renderPage(parts: DocumentParts): { html: string; used: PageUse } {
  const { value: body, used } = recordPageUse(() => {
    const built = typeof parts.body === "function" ? parts.body() : parts.body;
    // A Liquid theme's page: HTML its engine wrote, every value escaped (ADR 0058).
    return built instanceof SafeHtml ? built.html : renderToString(h(Fragment, null, built));
  });
  const assets = parts.assets?.(used) ?? {
    stylesheets: parts.stylesheets ?? [],
    scripts: null,
  };
  const before = renderToString(
    h(
      Fragment,
      null,
      h("meta", { charset: "utf-8" }),
      h("meta", { name: "viewport", content: "width=device-width, initial-scale=1" }),
      h("title", null, parts.title),
      parts.noindex === true ? h("meta", { name: "robots", content: "noindex" }) : null,
      parts.seo === undefined ? null : seoElements(parts.seo),
      parts.icon === undefined || parts.icon === null ? null : iconElements(parts.icon),
      ...assets.stylesheets.map((href) => h("link", { rel: "stylesheet", href })),
      parts.preview === undefined
        ? null
        : h("link", { rel: "stylesheet", href: parts.preview.stylesheet }),
    ),
  );
  const plugins = parts.head === undefined ? "" : headOf(parts.head);
  const { scripts } = assets;
  let tail = plugins;
  if (scripts !== null) {
    if (/[<>&]/.test(scripts.importMap)) {
      throw new Error("An import map's text must come from importMapText");
    }
    tail += `<script type="importmap">${scripts.importMap}</script>${renderToString(
      h(
        Fragment,
        null,
        ...scripts.modulePreloads.map((href) => h("link", { rel: "modulepreload", href })),
        ...scripts.modules.map((src) => h("script", { type: "module", src })),
      ),
    )}`;
  }
  if (parts.preview !== undefined) {
    tail += renderToString(h("script", { type: "module", src: parts.preview.script }));
  }
  const bar =
    parts.preview === undefined ? "" : renderToString(h(Fragment, null, parts.preview.bar));
  const html = renderToString(h("html", { lang: parts.lang }));
  const open = html.slice(0, html.length - "</html>".length);
  return {
    html: `<!DOCTYPE html>${open}<head>${before}${tail}</head><body>${bar}${body}</body></html>`,
    used,
  };
}

/** A whole page's HTML (`renderPage` without what it used). */
/**
 * The paths the core serves the site's icon at, by size (ADR 0027, amended):
 * the favicon, the home-screen icon Apple's browsers look for, and a large one.
 * `/favicon.ico` is the favicon too, for browsers that ask for it unprompted.
 */
export const SITE_ICON_PATHS = {
  "/favicon.ico": 32,
  "/icon-32.png": 32,
  "/apple-touch-icon.png": 180,
  "/icon-512.png": 512,
} as const satisfies Readonly<Record<string, number>>;

function iconElements(version: string): ComponentChild {
  const at = (path: string) => `${path}?v=${encodeURIComponent(version)}`;
  return h(
    Fragment,
    null,
    h("link", { rel: "icon", type: "image/png", sizes: "32x32", href: at("/icon-32.png") }),
    h("link", { rel: "icon", type: "image/png", sizes: "512x512", href: at("/icon-512.png") }),
    h("link", { rel: "apple-touch-icon", sizes: "180x180", href: at("/apple-touch-icon.png") }),
  );
}

export function renderDocument(parts: DocumentParts): string {
  return renderPage(parts).html;
}

/**
 * The core's own pages, outside the theme's control: the 500 when a template
 * throws, and the pages of a site without a theme. Plain text, never the
 * error: its details go to the server log.
 */
export function renderCorePage(page: { lang: string; title: string; message: string }): string {
  return renderDocument({
    lang: page.lang,
    title: page.title,
    body: h("main", null, h("h1", null, page.title), h("p", null, page.message)),
  });
}
