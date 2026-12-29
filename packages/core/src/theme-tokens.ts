import {
  ColorTokenSchema,
  FontWeightSchema,
  LengthTokenSchema,
  ThemeTokenOverridesSchema,
  type ThemeTokens,
  themeTokensSettingKey,
} from "@coreleaf/schema";
import type { ThemeManifest } from "@coreleaf/schema/manifests";
import { z } from "zod";
import type { SettingDefinition } from "./settings.ts";
import type { DiscoveredTheme } from "./theme-discovery.ts";

const GROUPS = ["colors", "spacing", "typography"] as const;
type TokenGroup = (typeof GROUPS)[number];

/** A typography token of this theme: one of its fonts, with a weight one of its faces has. */
function typographySchema(manifest: ThemeManifest): z.ZodType {
  const fonts = Object.keys(manifest.fonts);
  return z
    .strictObject({
      font: fonts.length === 0 ? z.never() : z.enum(fonts as [string, ...string[]]),
      weight: FontWeightSchema.optional(),
    })
    .superRefine((token, ctx) => {
      const font = manifest.fonts[token.font];
      if (
        font?.kind === "self-hosted" &&
        token.weight !== undefined &&
        !font.faces.some((face) => face.weight === token.weight)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["weight"],
          message: `The font "${token.font}" has no face of weight ${token.weight}`,
        });
      }
    });
}

/** The schema of one token of each group, for this theme. */
function tokenSchemas(manifest: ThemeManifest): Record<TokenGroup, z.ZodType> {
  return {
    colors: ColorTokenSchema,
    spacing: LengthTokenSchema,
    typography: typographySchema(manifest),
  };
}

/**
 * The overrides a site may write for one theme (ADR 0030): only the tokens
 * its `theme.json` declares, each by the grammar, and only its own fonts,
 * with a weight one of their faces has.
 */
export function themeTokenOverridesSchema(manifest: ThemeManifest): z.ZodType {
  const schemas = tokenSchemas(manifest);
  const group = (name: TokenGroup) =>
    z
      .strictObject(
        Object.fromEntries(
          Object.keys(manifest.tokens[name]).map((token) => [token, schemas[name].optional()]),
        ),
      )
      .optional();
  return z.strictObject({
    colors: group("colors"),
    spacing: group("spacing"),
    typography: group("typography"),
  });
}

/**
 * One setting per theme the site can activate, `theme.tokens.<name>`, with
 * no override by default; so switching themes keeps each theme's values.
 * Written against the theme's tokens, read by the grammar alone: an override
 * the theme stops accepting stays stored (ADR 0030).
 */
export function themeTokensSettings(discovered: readonly DiscoveredTheme[]): SettingDefinition[] {
  return discovered.flatMap((theme) =>
    theme.problem === null && theme.name !== null && theme.manifest !== null
      ? [
          {
            key: themeTokensSettingKey(theme.name),
            schema: themeTokenOverridesSchema(theme.manifest),
            read: ThemeTokenOverridesSchema,
            default: {},
            capability: "theme:manage",
          },
        ]
      : [],
  );
}

export interface ResolvedTokens {
  /** The theme's defaults with every override it accepts on top. */
  tokens: ThemeTokens;
  /** The overrides it does not accept, as `group.token`: their default is used. */
  ignored: string[];
}

/**
 * Lays the stored overrides over the theme's defaults one token at a time:
 * an override of a token the theme no longer declares, or that no longer
 * validates (a font it dropped), is ignored and reported; the others apply.
 */
export function resolveTokens(manifest: ThemeManifest, stored: unknown): ResolvedTokens {
  const tokens: ThemeTokens = {
    colors: { ...manifest.tokens.colors },
    spacing: { ...manifest.tokens.spacing },
    typography: { ...manifest.tokens.typography },
  };
  const ignored: string[] = [];
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) {
    return { tokens, ignored };
  }
  const schemas = tokenSchemas(manifest);
  for (const [group, values] of Object.entries(stored)) {
    if (!(GROUPS as readonly string[]).includes(group)) {
      ignored.push(group);
      continue;
    }
    const name = group as TokenGroup;
    if (typeof values !== "object" || values === null || Array.isArray(values)) {
      ignored.push(group);
      continue;
    }
    for (const [token, value] of Object.entries(values)) {
      const parsed = schemas[name].safeParse(value);
      if (!Object.hasOwn(manifest.tokens[name], token) || !parsed.success) {
        ignored.push(`${group}.${token}`);
        continue;
      }
      (tokens[name] as Record<string, unknown>)[token] = parsed.data;
    }
  }
  return { tokens, ignored };
}
