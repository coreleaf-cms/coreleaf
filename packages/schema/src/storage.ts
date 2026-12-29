import { z } from "zod";
import { SecretRefSchema } from "./config-files.ts";

/**
 * The stable id of a storage (ADR 0023), chosen by whoever configures it.
 * Media record `s3:<id>`: files copied to another provider keep the id; a
 * different storage gets a new one.
 */
export const StorageIdSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use a slug: lowercase letters, digits and dashes")
  .max(64);

const HttpUrlSchema = z
  .url({ protocol: /^https?$/, error: "Use an http:// or https:// URL" })
  // No query, fragment or credentials (`user@host`): only an origin and a path.
  .refine((url) => !/[?#]/.test(url) && !/^https?:\/\/[^/]*@/.test(url), {
    message: "Use a URL without query, fragment or credentials",
  })
  .transform((url) => url.replace(/\/+$/, ""));

/** S3 bucket names: 3–63 lowercase letters, digits, dots and dashes. */
const BucketSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, "Use a valid bucket name");

/** A folder inside the bucket: `/`-separated segments, without leading or trailing `/`. */
const PrefixSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/,
    "Use segments of letters, digits, _ and -, separated by /, without leading or trailing /",
  )
  .max(256);

/** Files in `CMS_UPLOADS_DIR` (ADR 0015). The default. */
export const LocalStorageConfigSchema = z.strictObject({ driver: z.literal("local") });

/**
 * Any S3-compatible service: AWS, Cloudflare R2, DigitalOcean Spaces, MinIO
 * (ADR 0023). The credentials are `{ "$env": NAME }` references, never values:
 * `cms.config.ts` goes to version control.
 */
export const S3StorageConfigSchema = z.strictObject({
  driver: z.literal("s3"),
  id: StorageIdSchema,
  /** `https://s3.eu-west-1.amazonaws.com`, `https://<account>.r2.cloudflarestorage.com`… */
  endpoint: HttpUrlSchema,
  /** `auto` for R2; the bucket's region elsewhere. */
  region: z.string().min(1).max(64),
  bucket: BucketSchema,
  /** `https://endpoint/bucket/key` instead of `https://bucket.endpoint/key`; MinIO needs it. */
  forcePathStyle: z.boolean().default(false),
  /** A folder inside the bucket for this site's files. */
  prefix: PrefixSchema.optional(),
  /**
   * Where files are served from: the bucket's public URL or a CDN in front of
   * it, on another origin than the site. Without it, files are served
   * through `/media/*`.
   */
  publicBaseUrl: HttpUrlSchema.optional(),
  accessKeyId: SecretRefSchema,
  secretAccessKey: SecretRefSchema,
});

/**
 * Where scheduled backups go (ADR 0060): an S3-compatible bucket of their
 * own, private, with credentials of their own. No public URL: a backup holds
 * users, password hashes and form submissions.
 */
export const BackupStorageConfigSchema = S3StorageConfigSchema.omit({ publicBaseUrl: true });
export type BackupStorageConfig = z.output<typeof BackupStorageConfigSchema>;

/** Most a single PUT takes on S3 and R2 (5 GiB, with a margin): a bigger backup is refused. */
export const BACKUP_UPLOAD_MAX_BYTES = 5_000_000_000;

export const StorageConfigSchema = z.discriminatedUnion("driver", [
  LocalStorageConfigSchema,
  S3StorageConfigSchema,
]);
export type StorageConfigInput = z.input<typeof StorageConfigSchema>;
export type StorageConfig = z.output<typeof StorageConfigSchema>;
export type S3StorageConfig = z.output<typeof S3StorageConfigSchema>;
