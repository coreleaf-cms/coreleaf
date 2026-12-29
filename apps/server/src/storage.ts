import {
  createLocalStorage,
  createS3Storage,
  type StorageDriver,
  ValidationError,
} from "@coreleaf/core";
import type { BackupStorageConfig, SecretRef, StorageConfig } from "@coreleaf/schema";

export interface StorageContext {
  /** `CMS_UPLOADS_DIR`, for local files. */
  uploadsDir: string;
  /** Where `{ "$env" }` references are read. */
  env: Readonly<Record<string, string | undefined>>;
  /**
   * The server's own URL (`CMS_BASE_URL`): the site, the API and the admin.
   * Files from a bucket must be served from another origin (ADR 0023).
   */
  baseUrl: string;
}

const origin = (url: string) => new URL(url).origin;

/**
 * The storage `cms.config.ts` sets in `media.storage`, read at boot (ADR 0023).
 * A missing credential variable, or a public URL on the site's own origin,
 * stops the boot with the path of the problem.
 */
export function storageFromConfig(config: StorageConfig, context: StorageContext): StorageDriver {
  if (config.driver === "local") return createLocalStorage({ root: context.uploadsDir });
  const path = ["media", "storage"];
  const read = (key: "accessKeyId" | "secretAccessKey", ref: SecretRef): string => {
    const value = context.env[ref.$env];
    if (value === undefined || value === "") {
      throw ValidationError.at(
        [...path, key],
        `The media storage needs the environment variable ${ref.$env}, which is not set`,
      );
    }
    return value;
  };
  if (
    config.publicBaseUrl !== undefined &&
    origin(config.publicBaseUrl) === origin(context.baseUrl)
  ) {
    throw ValidationError.at(
      [...path, "publicBaseUrl"],
      `The public URL of media must be another origin than the site (${origin(context.baseUrl)}): files served from the bucket lack the protections of /media/, and on the site's origin a file could run scripts there. Use the bucket's own URL or a CDN domain.`,
    );
  }
  return createS3Storage({
    id: config.id,
    endpoint: config.endpoint,
    region: config.region,
    bucket: config.bucket,
    forcePathStyle: config.forcePathStyle,
    prefix: config.prefix,
    publicBaseUrl: config.publicBaseUrl,
    accessKeyId: read("accessKeyId", config.accessKeyId),
    secretAccessKey: read("secretAccessKey", config.secretAccessKey),
  });
}

/**
 * The bucket `cms.config.ts` sets in `backups.storage` (ADR 0060): private,
 * with credentials of its own. A missing variable stops the boot.
 */
export function backupStorageFromConfig(
  config: BackupStorageConfig,
  env: Readonly<Record<string, string | undefined>>,
): StorageDriver {
  const read = (key: "accessKeyId" | "secretAccessKey", ref: SecretRef): string => {
    const value = env[ref.$env];
    if (value === undefined || value === "") {
      throw ValidationError.at(
        ["backups", "storage", key],
        `The backups' bucket needs the environment variable ${ref.$env}, which is not set`,
      );
    }
    return value;
  };
  return createS3Storage({
    id: config.id,
    endpoint: config.endpoint,
    region: config.region,
    bucket: config.bucket,
    forcePathStyle: config.forcePathStyle,
    prefix: config.prefix,
    accessKeyId: read("accessKeyId", config.accessKeyId),
    secretAccessKey: read("secretAccessKey", config.secretAccessKey),
  });
}

/**
 * The origin media are served from when it is not the site's: a bucket's
 * public URL or a CDN (ADR 0023). `undefined` when they go through `/media/`.
 */
export function mediaOriginOf(config: StorageConfig): string | undefined {
  return config.driver === "s3" && config.publicBaseUrl !== undefined
    ? origin(config.publicBaseUrl)
    : undefined;
}
