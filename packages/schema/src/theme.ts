import { z } from "zod";
import { canonicalLocale } from "./entry.ts";

/**
 * The parts of a theme's contract that need no semver (ADR 0026, ADR 0030):
 * paths inside its package, the names it declares, and the grammar of its
 * tokens and fonts. The manifest that puts them together is in
 * `@coreleaf/schema/manifests`.
 */

/** npm-style package name, optionally scoped: `seo-tools` or `@acme/seo-tools`. */
export const PackageNameSchema = z
  .string()
  .max(214)
  .regex(
    /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/,
    "Invalid name: use a lowercase npm-style package name",
  );

/** The theme shipped with the core, and the one used when another cannot be (ADR 0026). */
export const BASE_THEME = "@coreleaf/theme-base";

// ---------------------------------------------------------------------------
// Paths inside the package
// ---------------------------------------------------------------------------

/**
 * A file of the package, relative to its root: `./` then segments of
 * letters, digits, `_`, `-`, `@` and `.`, none starting with `.`. So no `..`,
 * no hidden files, no absolute path, no backslash, no drive letter, no
 * percent-encoding. A symlink that leaves the package is refused when the
 * theme is discovered, by comparing real paths.
 */
export const PackagePathSchema = z
  .string()
  .max(256)
  .regex(
    /^\.\/[A-Za-z0-9_@-][A-Za-z0-9._@-]*(?:\/[A-Za-z0-9_@-][A-Za-z0-9._@-]*)*$/,
    "Use a relative path inside the package, starting with ./, without .. nor hidden segments",
  );

/** What the core serves of a theme, by extension (ADR 0029). Anything else is refused. */
export const THEME_ASSET_TYPES = {
  css: { kind: "style", mime: "text/css; charset=utf-8" },
  js: { kind: "script", mime: "text/javascript; charset=utf-8" },
  mjs: { kind: "script", mime: "text/javascript; charset=utf-8" },
  woff2: { kind: "font", mime: "font/woff2" },
  woff: { kind: "font", mime: "font/woff" },
  png: { kind: "image", mime: "image/png" },
  jpg: { kind: "image", mime: "image/jpeg" },
  webp: { kind: "image", mime: "image/webp" },
  avif: { kind: "image", mime: "image/avif" },
  svg: { kind: "image", mime: "image/svg+xml" },
} as const;

export type ThemeAssetExtension = keyof typeof THEME_ASSET_TYPES;
export type ThemeAssetKind = (typeof THEME_ASSET_TYPES)[ThemeAssetExtension]["kind"];

/** The extension of a path when the core serves it, lowercase; `null` otherwise. */
export function themeAssetExtension(path: string): ThemeAssetExtension | null {
  const extension = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase();
  return extension !== undefined && Object.hasOwn(THEME_ASSET_TYPES, extension)
    ? (extension as ThemeAssetExtension)
    : null;
}

// ---------------------------------------------------------------------------
// Names a theme declares
// ---------------------------------------------------------------------------

const KEBAB = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** A token, a font, a named template or a menu location: kebab-case, at most 64 characters. */
export const ThemeNameSchema = z.string().max(64).regex(KEBAB, "Use kebab-case");

export const TokenNameSchema = ThemeNameSchema;
export const FontIdSchema = ThemeNameSchema;
/** A named template, stored in an entry's `template` (ADR 0027). */
export const TemplateNameSchema = ThemeNameSchema;
/** A menu location, such as `header` (ADR 0031). */
export const MenuLocationNameSchema = ThemeNameSchema;

const LabelTextSchema = z.string().trim().min(1).max(80);

/**
 * A label's translations for the ADMIN, by locale (`es`, `es-MX`): not the
 * public site's text nor the theme's own strings (ADR 0026). Keys are BCP 47
 * tags, stored in their canonical form; one written twice is refused.
 */
export const ThemeLabelTranslationsSchema = translationsOf(LabelTextSchema);

/**
 * A description's translations for the admin, by locale, as a label's: a
 * plugin setting's help text (ADR 0039), up to 1000 characters.
 */
export const DescriptionTranslationsSchema = translationsOf(z.string().trim().min(1).max(1000));

function translationsOf(text: z.ZodString) {
  return z
    .record(z.string(), text)
    .superRefine((translations, ctx) => {
      const seen = new Set<string>();
      for (const key of Object.keys(translations)) {
        const canonical = canonicalLocale(key);
        if (canonical === null) {
          ctx.addIssue({ code: "custom", path: [key], message: `Invalid locale: "${key}"` });
        } else if (seen.has(canonical)) {
          ctx.addIssue({ code: "custom", path: [key], message: `${canonical} is listed twice` });
        }
        if (canonical !== null) seen.add(canonical);
      }
    })
    .transform((translations) =>
      Object.fromEntries(
        Object.entries(translations).map(([key, text]) => [canonicalLocale(key) ?? key, text]),
      ),
    );
}

/**
 * What the admin shows for a named template, a menu location, a font or a
 * token: `label`, and optionally its translations, which the admin picks by
 * its own language (exact tag, then base language, then `label`).
 */
export const ThemeLabelSchema = z.strictObject({
  label: LabelTextSchema,
  translations: ThemeLabelTranslationsSchema.default({}),
});

export type ThemeLabelInput = z.input<typeof ThemeLabelSchema>;
export type ThemeLabel = z.output<typeof ThemeLabelSchema>;

// ---------------------------------------------------------------------------
// Token grammar (ADR 0030)
// ---------------------------------------------------------------------------

const NUMBER = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const OKLCH = new RegExp(
  String.raw`^oklch\((${NUMBER}%?) +(${NUMBER}) +(-?${NUMBER})(?:deg)?(?: *\/ *(${NUMBER}%?))?\)$`,
);

function oklchIsValid(value: string): boolean {
  const match = OKLCH.exec(value);
  if (match === null) return false;
  const [, lightness = "", , , alpha] = match;
  const inRange = (part: string) =>
    part.endsWith("%") ? Number(part.slice(0, -1)) <= 100 : Number(part) <= 1;
  return inRange(lightness) && (alpha === undefined || inRange(alpha));
}

/**
 * `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, or `oklch(L C H)` / `oklch(L C H / A)`
 * with numbers only. No names, `rgb()`, `hsl()`, `var()` nor `calc()`.
 */
export const ColorTokenSchema = z
  .string()
  .max(64)
  .refine(
    (value) =>
      /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value) || oklchIsValid(value),
    { message: "Invalid color: use hex (#rrggbb) or oklch(L C H)" },
  );

/** `0`, or a non-negative number with at most 4 decimals and `px`, `rem`, `em` or `%`. */
export const LengthTokenSchema = z
  .string()
  .max(32)
  .regex(
    /^(?:0|(?:\d+(?:\.\d{1,4})?|\.\d{1,4})(?:px|rem|em|%))$/,
    "Invalid length: use 0 or a number with px, rem, em or %",
  );

export const FontWeightSchema = z
  .int()
  .min(100)
  .max(900)
  .refine((weight) => weight % 100 === 0, { message: "Font weight must be a multiple of 100" });

/** A typography token: one of the fonts the theme declares, and a weight. */
export const TypographyTokenSchema = z.strictObject({
  font: FontIdSchema,
  weight: FontWeightSchema.optional(),
});

export const ThemeTokensSchema = z.strictObject({
  colors: z.record(TokenNameSchema, ColorTokenSchema).default({}),
  spacing: z.record(TokenNameSchema, LengthTokenSchema).default({}),
  typography: z.record(TokenNameSchema, TypographyTokenSchema).default({}),
});

/**
 * What a site changes of a theme's token defaults: any token of any group,
 * each checked by the grammar. The tokens and fonts a theme declares are
 * checked against its manifest by the core; this is what a config import
 * accepts for a theme the site does not have (ADR 0030).
 */
export const ThemeTokenOverridesSchema = z.strictObject({
  colors: z.record(TokenNameSchema, ColorTokenSchema).optional(),
  spacing: z.record(TokenNameSchema, LengthTokenSchema).optional(),
  typography: z.record(TokenNameSchema, TypographyTokenSchema).optional(),
});

export type ThemeTokenOverrides = z.output<typeof ThemeTokenOverridesSchema>;

/** The settings of the token overrides, one per theme: `theme.tokens.<package name>`. */
export const THEME_TOKENS_SETTING_PREFIX = "theme.tokens.";

export function themeTokensSettingKey(theme: string): string {
  return `${THEME_TOKENS_SETTING_PREFIX}${theme}`;
}

/** The theme of a `theme.tokens.<package name>` setting; `null` for any other key. */
export function themeOfTokensSettingKey(key: string): string | null {
  if (!key.startsWith(THEME_TOKENS_SETTING_PREFIX)) return null;
  const theme = key.slice(THEME_TOKENS_SETTING_PREFIX.length);
  return PackageNameSchema.safeParse(theme).success ? theme : null;
}

/** What the admin's Tokens form calls a token, per group; a token without one shows its name. */
export const ThemeTokenLabelsSchema = z.strictObject({
  colors: z.record(TokenNameSchema, ThemeLabelSchema).default({}),
  spacing: z.record(TokenNameSchema, ThemeLabelSchema).default({}),
  typography: z.record(TokenNameSchema, ThemeLabelSchema).default({}),
});

export type ThemeTokensInput = z.input<typeof ThemeTokensSchema>;
export type ThemeTokens = z.output<typeof ThemeTokensSchema>;
export type TypographyToken = z.output<typeof TypographyTokenSchema>;

// ---------------------------------------------------------------------------
// Fonts (ADR 0030)
// ---------------------------------------------------------------------------

/** Generic families and system fonts a stack may name; nothing else, no remote font. */
export const SYSTEM_FONTS = [
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "math",
  "emoji",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "-apple-system",
  "BlinkMacSystemFont",
  "Segoe UI",
  "Roboto",
  "Helvetica Neue",
  "Helvetica",
  "Arial",
  "Noto Sans",
  "Liberation Sans",
  "Ubuntu",
  "Cantarell",
  "Georgia",
  "Cambria",
  "Charter",
  "Iowan Old Style",
  "Palatino Linotype",
  "Palatino",
  "Times New Roman",
  "Times",
  "Menlo",
  "Monaco",
  "Consolas",
  "SF Mono",
  "Liberation Mono",
  "Courier New",
  "Courier",
  "Apple Color Emoji",
  "Segoe UI Emoji",
  "Noto Color Emoji",
] as const;

export const SystemFontSchema = z.enum(SYSTEM_FONTS);
export type SystemFont = z.infer<typeof SystemFontSchema>;

/** The `font-family` name of a self-hosted font: letters, digits, spaces and `-`. */
export const FontFamilyNameSchema = z
  .string()
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9 -]*[A-Za-z0-9]$/, "Use letters, digits, spaces and -");

export const FontFaceSchema = z.strictObject({
  /** A `woff2` or `woff` file among the theme's assets. */
  path: PackagePathSchema,
  weight: FontWeightSchema.default(400),
  style: z.enum(["normal", "italic"]).default("normal"),
});

/** A font the theme offers: a system stack, or a family whose files it ships. */
export const ThemeFontSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("system"),
    ...ThemeLabelSchema.shape,
    stack: z.array(SystemFontSchema).min(1).max(12),
  }),
  z.strictObject({
    kind: z.literal("self-hosted"),
    ...ThemeLabelSchema.shape,
    family: FontFamilyNameSchema,
    faces: z.array(FontFaceSchema).min(1).max(16),
    /** The system stack after the family, while it loads or when it fails. */
    fallback: z.array(SystemFontSchema).max(12).default([]),
  }),
]);

export type ThemeFontInput = z.input<typeof ThemeFontSchema>;
export type ThemeFont = z.output<typeof ThemeFontSchema>;
