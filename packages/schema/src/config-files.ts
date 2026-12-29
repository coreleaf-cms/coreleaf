import { z } from "zod";
import { CollectionSchema } from "./collection.ts";
import { SingletonSchema } from "./singleton.ts";
import { TaxonomySchema } from "./taxonomy.ts";

/**
 * Version of the files in `config/` (ADR 0010). A change that an older CMS
 * could misread bumps it; the CMS refuses versions it does not know.
 */
export const CONFIG_FORMAT_VERSION = 1;

/** Where each kind of item lives inside the config folder. */
export const CONFIG_FOLDERS = {
  collection: "collections",
  singleton: "singletons",
  taxonomy: "taxonomies",
} as const;
export const SETTINGS_FILE = "settings.json";

/** An environment variable name: `SMTP_PASSWORD`. */
export const EnvNameSchema = z
  .string()
  .regex(/^[A-Z_][A-Z0-9_]*$/, "Use an environment variable name: capitals, digits and _")
  .max(128);

/**
 * A secret is never written with its value (ADR 0010): the file and the
 * database hold the name of the environment variable that has it.
 */
export const SecretRefSchema = z.strictObject({ $env: EnvNameSchema });
export type SecretRef = z.infer<typeof SecretRefSchema>;

export function isSecretRef(value: unknown): value is SecretRef {
  return SecretRefSchema.safeParse(value).success;
}

const formatVersion = z.literal(CONFIG_FORMAT_VERSION, {
  error: `Unknown formatVersion; this CMS reads version ${CONFIG_FORMAT_VERSION}`,
});

export const CollectionFileSchema = z.strictObject({
  formatVersion,
  collection: CollectionSchema,
});
export const SingletonFileSchema = z.strictObject({
  formatVersion,
  singleton: SingletonSchema,
});
export const TaxonomyFileSchema = z.strictObject({
  formatVersion,
  taxonomy: TaxonomySchema,
});
/** The values of each setting are checked against the setting's own schema in `@coreleaf/core`. */
export const SettingsFileSchema = z.strictObject({
  formatVersion,
  settings: z.record(z.string().min(1), z.unknown()),
});

export type CollectionFile = z.output<typeof CollectionFileSchema>;
export type SingletonFile = z.output<typeof SingletonFileSchema>;
export type TaxonomyFile = z.output<typeof TaxonomyFileSchema>;
export type SettingsFile = z.output<typeof SettingsFileSchema>;

/**
 * Whether a parsed JSON value looks like a file written by the CMS: an
 * object with a known `formatVersion`. Export deletes only such files.
 */
export function isConfigFile(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as { formatVersion?: unknown }).formatVersion === CONFIG_FORMAT_VERSION
  );
}

/**
 * The bytes of a config file: two-space indentation, `\n` line endings and a
 * final newline (ADR 0010). Key order is the caller's: values parsed by a
 * contract come out in the order of its schema.
 */
export function formatConfigFile(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
