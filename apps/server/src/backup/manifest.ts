import { z } from "zod";

/**
 * What a backup holds (ADR 0060). `manifest.json` is the archive's first
 * entry, so a restore refuses an incompatible archive before reading the
 * rest; `checksums.json` is the last, so a truncated archive has none.
 */

export const BACKUP_FORMAT = "cms-backup";
export const BACKUP_FORMAT_VERSION = 1;

export const MANIFEST_PATH = "manifest.json";
export const CHECKSUMS_PATH = "checksums.json";
/** The SQLite database, copied with `VACUUM INTO`. */
export const DATABASE_PATH = "database/cms.db";
/** `cms.config.ts`, for reference: a restore writes it as `cms.config.restored.ts`. */
export const SITE_CONFIG_PATH = "site/cms.config.ts";
/** The exported config, for a person to read; a restore uses the database. */
export const CONFIG_EXPORT_FOLDER = "site/config-export";
/** `<CMS_DATA_DIR>/plugins` and `themes`: every uploaded version. */
export const PACKAGES_FOLDER = "packages";
/** The local storage's files, always. */
export const LOCAL_MEDIA_FOLDER = "media/local";
/** A bucket's files, with `--include-bucket-media`. */
export const BUCKET_MEDIA_FOLDER = "media/bucket";

export const BackupManifestSchema = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  formatVersion: z.int().positive(),
  createdAt: z.iso.datetime(),
  coreVersion: z.string().min(1),
  dialect: z.literal("sqlite"),
  /** Every plugin installed, with the version on disk. */
  plugins: z.array(
    z.strictObject({
      name: z.string(),
      version: z.string().nullable(),
      status: z.string(),
      uploaded: z.boolean(),
    }),
  ),
  theme: z.strictObject({ name: z.string(), version: z.string() }).nullable(),
  storage: z.strictObject({
    /** `local`, or `s3:<id>`: the value of `cms_media.storage`. */
    id: z.string(),
    /** Whether the bucket's files are in the archive. */
    includesBucketMedia: z.boolean(),
  }),
  /**
   * The id of the encryption key the secrets were written with: the same
   * `keyId` the encrypted values carry (the first bytes of the key's SHA-256),
   * never the key. `null` on a site without a key.
   */
  encryptionKeyId: z.string().nullable(),
  /** Whether `cms.config.ts` is in the archive. */
  siteConfig: z.boolean(),
  /** The environment variables `cms.config.ts` names: names, never values. */
  environment: z.array(z.string()),
});
export type BackupManifest = z.infer<typeof BackupManifestSchema>;

export const BackupChecksumsSchema = z.strictObject({
  /** The SHA-256 of every file in the archive but this one and the manifest. */
  files: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)),
  /** The manifest's SHA-256. */
  manifest: z.string().regex(/^[0-9a-f]{64}$/),
  /** Media files gone while the backup was made, by storage key. */
  missingMedia: z.array(z.string()),
});
export type BackupChecksums = z.infer<typeof BackupChecksumsSchema>;
