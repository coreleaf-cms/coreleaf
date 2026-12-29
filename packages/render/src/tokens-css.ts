import {
  type ThemeFont,
  ThemeFontSchema,
  type ThemeTokensInput,
  ThemeTokensSchema,
  themeAssetExtension,
} from "@coreleaf/schema";

/** What becomes the tokens' stylesheet (ADR 0030). */
export interface TokensStylesheetInput {
  /** The effective tokens: the theme's defaults with the site's overrides laid over them. */
  tokens: ThemeTokensInput;
  /** The fonts the theme declares in `theme.json`. */
  fonts: Readonly<Record<string, ThemeFont>>;
  /** The URL of one of the theme's assets, built by the core (`/assets/theme/<name>/<hash>/…`). */
  assetUrl(path: string): string;
}

/** A URL the core built for an asset: a path of the site, nothing to escape. */
const ASSET_URL = /^\/assets\/[A-Za-z0-9_@-][A-Za-z0-9._@/-]*$/;

const sorted = <T>(record: Readonly<Record<string, T>>): [string, T][] =>
  Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** A system name as CSS: generic keywords bare, names with spaces quoted (all from the allowlist). */
const systemName = (name: string) => (name.includes(" ") ? `"${name}"` : name);

function stackOf(font: ThemeFont): string {
  return font.kind === "system"
    ? font.stack.map(systemName).join(",")
    : [`"${font.family}"`, ...font.fallback.map(systemName)].join(",");
}

/**
 * The tokens as CSS custom properties, `--color-<name>`, `--space-<name>`,
 * `--font-<name>` (and `--font-<name>-weight`), after one `@font-face` per
 * face of the self-hosted fonts, with `font-display: swap`.
 *
 * Every value is checked again against the grammar of `@coreleaf/schema`, and
 * every `url()` is one the core built: nothing a user wrote reaches the CSS
 * but values the grammar accepts. A value outside it throws.
 */
export function tokensStylesheet(input: TokensStylesheetInput): string {
  const tokens = ThemeTokensSchema.parse(input.tokens);
  const fonts = Object.fromEntries(
    sorted(input.fonts).map(([id, font]) => [id, ThemeFontSchema.parse(font)]),
  );
  const rules: string[] = [];
  for (const [, font] of sorted(fonts)) {
    if (font.kind !== "self-hosted") continue;
    for (const face of font.faces) {
      const extension = themeAssetExtension(face.path);
      if (extension !== "woff2" && extension !== "woff") {
        throw new Error(`Not a font file: ${face.path}`);
      }
      const url = input.assetUrl(face.path);
      if (!ASSET_URL.test(url)) throw new Error(`Not an asset URL of the site: ${url}`);
      rules.push(
        `@font-face{font-family:"${font.family}";src:url("${url}") format("${extension}");font-weight:${face.weight};font-style:${face.style};font-display:swap}`,
      );
    }
  }
  const properties: string[] = [];
  for (const [name, value] of sorted(tokens.colors)) properties.push(`--color-${name}:${value}`);
  for (const [name, value] of sorted(tokens.spacing)) properties.push(`--space-${name}:${value}`);
  for (const [name, token] of sorted(tokens.typography)) {
    const font = fonts[token.font];
    if (font === undefined) throw new Error(`Unknown font "${token.font}" in "${name}"`);
    properties.push(`--font-${name}:${stackOf(font)}`);
    if (token.weight !== undefined) properties.push(`--font-${name}-weight:${token.weight}`);
  }
  rules.push(`:root{${properties.join(";")}}`);
  rules.push(HONEYPOT_RULE);
  return `${rules.join("\n")}\n`;
}

/**
 * The class of a public form's honeypot field (ADR 0040), and its rule, in
 * every page's stylesheet: off screen and out of reach for people, without
 * an inline style, which the public CSP refuses.
 */
export const HONEYPOT_CLASS = "cms-honeypot";
const HONEYPOT_RULE = `.${HONEYPOT_CLASS}{position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden}`;
