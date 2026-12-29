import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  countMediaInOtherStorages,
  type Database,
  deleteMedia,
  deleteMediaOrphan,
  findMediaReferences,
  getMedia,
  getMediaByStorageKey,
  getMediaByVariantKey,
  insertMedia,
  insertMediaOrphan,
  listMedia,
  listMediaOrphans,
  listUnprocessedMedia,
  type MediaRecord,
  type MediaReferences,
  sessionOf,
  transaction,
  updateMediaAlt,
  updateMediaFile,
  uuidv7,
} from "@coreleaf/db";
import {
  IMAGE_SRCSET_MAX_ORIGINAL_WIDTH,
  IMAGE_VARIANT_MAX_WIDTH,
  IMAGE_VARIANT_WIDTHS,
  type MediaMimeType,
  type MediaVariant,
  type PublicMedia,
} from "@coreleaf/schema";
import { z } from "zod";
import {
  type AccessOptions,
  type Actor,
  type CapabilityRegistry,
  createCapabilityRegistry,
  ForbiddenError,
  UnauthenticatedError,
} from "./access.ts";
import type { ChangeEvents } from "./changes.ts";
import { CmsError, ConflictError, NotFoundError, ValidationError } from "./errors.ts";
import {
  type ImageProcessor,
  isProcessable,
  loadImageProcessor,
  type ProcessableMimeType,
  type ProcessedImage,
  VARIANT_RECIPE,
} from "./images.ts";
import type { SchemaRegistry } from "./registry.ts";
import type { ByteSource, StorageDriver } from "./storage.ts";
import { createTempFolder } from "./temp-files.ts";
import { parse } from "./values.ts";

/** A media item: the row of `cms_media`; the file lives in the storage driver. */
export type Media = MediaRecord;

/**
 * Types the media service can check by their first bytes, with the extension
 * of their storage key: exactly `MEDIA_MIME_TYPES` of `@coreleaf/schema`.
 */
export const SUPPORTED_MIME_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "application/pdf": "pdf",
} as const satisfies Record<MediaMimeType, string>;

export type SupportedMimeType = keyof typeof SUPPORTED_MIME_TYPES;

export const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Where the core serves files: `/media/<storage key>` (a reserved prefix, ADR 0017). */
export const MEDIA_URL_PREFIX = "/media/";
export const MAX_FILENAME_LENGTH = 100;

export interface MediaLimits {
  /** Largest file accepted, in bytes. Default: 10 MB. */
  maxBytes?: number | undefined;
  /** Accepted types, a subset of `SUPPORTED_MIME_TYPES`. Default: all of them. */
  allowedMimeTypes?: readonly string[] | undefined;
  /**
   * How PDFs are served (ADR 0017). Default: `attachment`, downloaded. `inline`
   * shows them in the browser, on the site's own origin: a bug in the
   * browser's PDF viewer then runs with the site's origin. Safe once files are
   * served from another domain (phase 2).
   */
  pdfDisposition?: "attachment" | "inline" | undefined;
}

/** A file ready to be served to anyone who has its URL. */
export interface ServedMedia {
  media: Media;
  /** Bytes of the served file: the original's, or the variant's. */
  size: number;
  /** Type of the served file: a variant's may differ from the original's (WebP). */
  mime: string;
  /** The name to save it under: the media's, with a variant's own extension. */
  filename: string;
  body: ByteSource;
  /** Shown in the browser (`inline`) or downloaded (`attachment`). */
  disposition: "inline" | "attachment";
}

export interface MediaLogger {
  warn(message: string, details?: Record<string, unknown>): void;
}

export interface MediaServiceOptions {
  database: Database;
  storage: StorageDriver;
  /**
   * Folder of the temporary files of uploads (ADR 0023): `<dataDir>/tmp`,
   * never the system's temporary folder, which is often memory.
   */
  tempDir: string;
  /**
   * Processes images (ADR 0023). Default: `sharp` when it is installed,
   * loaded on first use; `null` stores images without processing.
   */
  images?: ImageProcessor | null | undefined;
  /** Where to look for references before deleting. */
  registry: SchemaRegistry;
  capabilities?: CapabilityRegistry | undefined;
  /**
   * Fixed limits, or a function read on each upload and served file: the
   * settings `media.*`, which the admin changes at run time (ADR 0025).
   */
  limits?: MediaLimits | (() => Promise<MediaLimits>) | undefined;
  logger?: MediaLogger | undefined;
  /**
   * The keys of the settings that hold a media item: the site's logo, a
   * theme's image settings (ADR 0058, amended). Their use refuses a deletion
   * as the content's does. Default: none.
   */
  settingReferences?: ((id: string) => Promise<string[]>) | undefined;
  /**
   * Told after a committed change the public site shows: alternative text,
   * reprocessed files, a deletion (ADR 0028). Default: none.
   */
  changes?: ChangeEvents | undefined;
  /** Clock, for tests. */
  now?: (() => Date) | undefined;
}

const AltSchema = z
  .string()
  .trim()
  .max(1000)
  .transform((alt) => (alt === "" ? null : alt))
  .nullable();

export const UploadInputSchema = z.strictObject({
  /** The name the file had on the uploader's device. */
  filename: z.string().min(1).max(1024),
  mime: z.string().min(1),
  alt: AltSchema.optional(),
});
export type UploadInput = z.input<typeof UploadInputSchema> & { body: ByteSource | Uint8Array };

export const MediaListQuerySchema = z.strictObject({
  mime: z.string().min(1).optional(),
  createdBy: z.string().optional(),
  /** Part of the file name, ignoring case and accents. */
  search: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional(),
});
export type MediaListQuery = z.input<typeof MediaListQuerySchema>;

/** The file is larger than the configured maximum. */
export class PayloadTooLargeError extends CmsError {
  readonly maxBytes: number;

  constructor(maxBytes: number, what: "file" | "body" = "file") {
    super(
      "payload_too_large",
      `The ${what === "file" ? "file" : "request body"} is larger than the maximum of ${maxBytes} bytes`,
    );
    this.maxBytes = maxBytes;
  }
}

/** Where a media item is used: the content's references and the settings that hold it. */
export interface MediaUsage extends MediaReferences {
  /** The keys of the settings whose value is the item (ADR 0058, amended). */
  settings: string[];
}

/** The media item is referenced by entries, singletons or settings and cannot be deleted. */
export class MediaInUseError extends ConflictError {
  readonly references: MediaUsage;

  constructor(references: MediaUsage, message = describeUsage(references)) {
    super(message);
    this.references = references;
  }
}

function describeUsage({ entries, singletons, settings }: MediaUsage): string {
  const parts: string[] = [];
  if (entries.length > 0) {
    const trashed = entries.filter((entry) => entry.trashed).length;
    const noun = entries.length === 1 ? "entry" : "entries";
    parts.push(
      trashed > 0
        ? `${entries.length} ${noun}, ${trashed} in the trash`
        : `${entries.length} ${noun}`,
    );
  }
  if (singletons.length > 0) {
    parts.push(
      `${singletons.length === 1 ? "the singleton" : "the singletons"} ${singletons.join(", ")}`,
    );
  }
  if (settings.length > 0) {
    parts.push(`${settings.length === 1 ? "the setting" : "the settings"} ${settings.join(", ")}`);
  }
  const hint = entries.some((entry) => entry.trashed)
    ? " Emptying the trash removes the trashed references."
    : "";
  return `The media item is in use by ${parts.join(" and ")}.${hint}`;
}

/** The media part of the config status (ADR 0023). */
export interface MediaStatus {
  /** The configured storage: `local` or `s3:<id>`. */
  storage: string;
  /** `unavailable` without `sharp`: images are stored without processing. */
  processing: "available" | "unavailable";
  /** Media whose file is in another storage than the configured one: they answer 404. */
  otherStorages: { storage: string; count: number }[];
}

/** What `MediaService.process` did (ADR 0023). */
export interface MediaProcessReport {
  /** Images whose dimensions were filled, moved or not. */
  processed: number;
  /** Images re-encoded without metadata: their file, and so their URL, changed. */
  moved: { id: string; from: string; to: string }[];
  /** Variant files written (ADR 0023). */
  variants: number;
  /** Images that could not be processed; they stay as they were and are retried next time. */
  failed: { id: string; filename: string; reason: string }[];
  /** Files left in the storage by earlier deletes or moves. */
  orphans: { removed: number; left: string[] };
}

/**
 * Media files and their rows (ADR 0015). Reading and listing need
 * `content:edit` (to pick media for an entry) or `media:upload`; uploading needs
 * `media:upload`; changing or deleting media of others needs `media:edit_others`.
 */
/**
 * Options of `upload` for the core's own callers, never the public API: the
 * content pack's loader (ADR 0063) records each file's storage key before it
 * is written, so a load cut short can find and remove every file it wrote.
 */
export interface UploadOptions extends AccessOptions {
  /** Called with each storage key, the original's first, before its file is written. */
  beforeWrite?: ((key: string) => Promise<void>) | undefined;
}

export interface MediaService {
  upload(input: UploadInput, options: UploadOptions): Promise<Media>;
  get(id: string, options: AccessOptions): Promise<Media>;
  list(query: MediaListQuery, options: AccessOptions): Promise<{ items: Media[]; total: number }>;
  /** The stored bytes of a media item, for serving it. */
  read(id: string, options: AccessOptions): Promise<{ media: Media; body: ByteSource }>;
  /**
   * The file under a public URL (`/media/<storageKey>`). Only keys of a media
   * row or of its recorded variants are looked up in the storage; any other
   * key, an invented variant key among them, is `NotFoundError`.
   */
  serve(storageKey: string): Promise<ServedMedia>;
  updateAlt(id: string, alt: string | null, options: AccessOptions): Promise<Media>;
  /** Refused with `MediaInUseError` while entries or singletons reference it. */
  delete(id: string, options: AccessOptions): Promise<void>;
  /** Storage and processing, for the config status. */
  status(): Promise<MediaStatus>;
  /**
   * The public URL of a media item: the storage's public URL when it has one
   * and holds the file, otherwise `/media/<storageKey>` (served by the core).
   */
  urlOf(media: Media): string;
  /** A media item as the public site receives it (ADR 0027), its variants' URLs included. */
  publicOf(media: Media): PublicMedia;
  /**
   * Processes the images of the configured storage that never were (uploaded
   * without `sharp`, or before it existed), generates the variants they lack
   * (ADR 0023), and retries removing the files left behind. Re-encoded images
   * get a new key, since files are served as immutable: the new file and its
   * variants are written, the row updated, then the old file and its old
   * variants removed (left as orphans when they cannot be). Needs
   * `media:edit_others`; `sharp` must be available.
   */
  process(options: AccessOptions): Promise<MediaProcessReport>;
}

interface CheckedLimits {
  maxBytes: number;
  pdfDisposition: "attachment" | "inline";
  allowed: ReadonlySet<string>;
}

/** The limits with their defaults; an invalid one is a bug of the caller. */
function checkLimits(limits: MediaLimits): CheckedLimits {
  const maxBytes = limits.maxBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    throw new Error(`limits.maxBytes must be a positive integer (got ${maxBytes})`);
  }
  const pdfDisposition = limits.pdfDisposition ?? "attachment";
  if (pdfDisposition !== "attachment" && pdfDisposition !== "inline") {
    throw new Error(
      `limits.pdfDisposition must be "attachment" or "inline" (got ${pdfDisposition})`,
    );
  }
  const allowed = new Set(limits.allowedMimeTypes ?? Object.keys(SUPPORTED_MIME_TYPES));
  for (const mime of allowed) {
    if (!isSupported(mime)) {
      throw new Error(
        `limits.allowedMimeTypes: "${mime}" is not supported; use ${Object.keys(SUPPORTED_MIME_TYPES).join(", ")}`,
      );
    }
  }
  return { maxBytes, pdfDisposition, allowed };
}

export function createMediaService(options: MediaServiceOptions): MediaService {
  const { database, storage, registry } = options;
  const temporary = createTempFolder(options.tempDir);
  let images: Promise<ImageProcessor | null> | null =
    options.images === undefined ? null : Promise.resolve(options.images);
  const processor = () => {
    images ??= loadImageProcessor();
    return images;
  };
  const capabilities = options.capabilities ?? createCapabilityRegistry();
  const now = options.now ?? (() => new Date());
  const logger: MediaLogger = options.logger ?? {
    warn: (message, details) => console.warn(message, details ?? ""),
  };
  const fixed = typeof options.limits === "function" ? null : checkLimits(options.limits ?? {});
  const source = options.limits;
  const limitsNow = async (): Promise<CheckedLimits> =>
    fixed ?? checkLimits(typeof source === "function" ? await source() : {});

  function requireReader(actor: Actor): void {
    if (capabilities.can(actor, "content:edit") || capabilities.can(actor, "media:upload")) return;
    if (actor.type === "anonymous") throw new UnauthenticatedError();
    throw new ForbiddenError("You cannot see media", "content:edit");
  }

  /** Changing or deleting: own media with `media:upload`, others' with `media:edit_others`. */
  function requireEditor(actor: Actor, media: Media, action: string): void {
    const own = actor.type === "user" && media.createdBy === actor.id;
    capabilities.require(actor, own ? "media:upload" : "media:edit_others", action);
  }

  /**
   * The media item a served key belongs to: its own file, or a variant its
   * row records. A key shaped like a variant that the row does not record is
   * nobody's.
   */
  async function mediaOfKey(key: string): Promise<Media | null> {
    const own = await getMediaByStorageKey(sessionOf(database), key);
    if (own !== null) return own;
    // From the record to the file: a variant need not share the original's extension.
    return getMediaByVariantKey(sessionOf(database), key);
  }

  async function load(id: string): Promise<Media> {
    const media = await getMedia(sessionOf(database), id);
    if (media === null) throw new NotFoundError(`Media not found: "${id}"`);
    return media;
  }

  function tableSets() {
    return [
      ...registry.collections.list().map((registered) => registered.tables),
      ...registry.singletons.list().map((registered) => registered.tables),
    ];
  }

  /** Removes a file; one that cannot be removed is recorded, for `process` to retry. */
  async function removeFile(key: string, warning: string): Promise<boolean> {
    try {
      await storage.delete(key);
      return true;
    } catch (error) {
      logger.warn(warning, { key, error });
      await insertMediaOrphan(sessionOf(database), {
        storage: storage.id,
        storageKey: key,
        createdAt: now().toISOString(),
      }).catch((record: unknown) => {
        logger.warn("Could not record a file left in the storage", { key, error: record });
      });
      return false;
    }
  }

  /** The URL of a stored key of the configured storage, or under `/media/`. */
  function keyUrl(media: Media, key: string): string {
    return media.storage === storage.id && storage.publicUrl !== undefined
      ? storage.publicUrl(key)
      : `${MEDIA_URL_PREFIX}${key}`;
  }

  /**
   * The candidates for `srcset` (ADR 0023, amended): the stored variants, and
   * the original where it is the right one. Variants of the current recipe
   * have one at the image's own width (up to 1,920 px); when it is missing,
   * the original was lighter and takes its place. Variants of the older
   * recipe keep their rule: the original when wider than them, up to 2,560 px.
   */
  function publicVariants(media: Media): PublicMedia["variants"] {
    const variants = (media.variants ?? []).map((variant) => ({
      width: variant.width,
      height: variant.height,
      url: keyUrl(media, variant.key),
    }));
    if (variants.length === 0 || media.width === null || media.height === null) return variants;
    const original = {
      width: media.width,
      height: media.height,
      url: keyUrl(media, media.storageKey),
    };
    const widest = Math.max(...variants.map((variant) => variant.width));
    const listed =
      media.variantsRecipe === null
        ? media.width > widest && media.width <= IMAGE_SRCSET_MAX_ORIGINAL_WIDTH
        : media.width <= IMAGE_VARIANT_MAX_WIDTH &&
          !variants.some((variant) => variant.width === media.width);
    return listed ? [...variants, original] : variants;
  }

  /**
   * Writes the variants of `file` to the storage, next to `key`. On failure,
   * the variants already stored are removed and the error is thrown. The one
   * at the original's own width is left out when it is not lighter than the
   * original and the original is no wider than the widest variant: the
   * original takes its place in `srcset` (ADR 0023, amended).
   */
  async function storeVariants(
    images: ImageProcessor,
    file: string,
    mime: ProcessableMimeType,
    key: string,
    filename: string,
    original: { size: number; width: number | null },
    beforeWrite?: UploadOptions["beforeWrite"],
  ): Promise<MediaVariant[]> {
    // One file per fixed width, and one for the image's own width.
    const paths: string[] = [];
    for (let i = 0; i <= IMAGE_VARIANT_WIDTHS.length; i++) paths.push(await temporary.next());
    const free = [...paths];
    const stored: MediaVariant[] = [];
    try {
      const written = await images.variants(file, mime, IMAGE_VARIANT_WIDTHS, (width) => {
        const path = free.shift();
        if (path === undefined) throw new Error(`No temporary file for width ${width}`);
        return path;
      });
      for (const variant of written) {
        const variantKeyOf = variantKey(key, variant.width, ".webp");
        const { size, checksum } = await describeFile(variant.path);
        const ownWidth = original.width !== null && variant.width === original.width;
        if (ownWidth && original.width !== null && original.width <= IMAGE_VARIANT_MAX_WIDTH) {
          if (size >= original.size) continue;
        }
        await beforeWrite?.(variantKeyOf);
        await storage.put(variantKeyOf, createReadStream(variant.path), {
          size,
          sha256: checksum,
          contentType: variant.mime,
          contentDisposition: contentDisposition("inline", webpName(filename)),
        });
        stored.push({
          width: variant.width,
          height: variant.height,
          key: variantKeyOf,
          size,
          mime: variant.mime,
        });
      }
      return stored;
    } catch (error) {
      for (const variant of stored) {
        await removeFile(variant.key, "Could not remove a variant of a failed upload");
      }
      throw error;
    } finally {
      for (const path of paths) await rm(path, { force: true });
    }
  }

  /**
   * Processes one stored image (dimensions, metadata) when it never was, and
   * generates its variants; the reason it failed, or `null`.
   */
  async function processOne(
    images: ImageProcessor,
    item: Media,
    report: MediaProcessReport,
  ): Promise<string | null> {
    if (!isProcessable(item.mime)) return null;
    const input = await temporary.next();
    const output = await temporary.next();
    /** Files written by this run, removed again if the row cannot be updated. */
    const written: string[] = [];
    const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
    try {
      const body = await storage.get(item.storageKey);
      if (body === null) return "The file is missing from the storage";
      await pipeline(Readable.from(body), createWriteStream(input, { flags: "wx", mode: 0o600 }));
      let file = input;
      let update = {
        storageKey: item.storageKey,
        size: item.size,
        checksum: item.checksum ?? (await describeFile(input)).checksum,
        width: item.width,
        height: item.height,
      };
      if (item.width === null) {
        let result: ProcessedImage;
        try {
          result = await images.process(input, item.mime, output);
        } catch (error) {
          return message(error);
        }
        if (result.rewritten) file = output;
        const { size, checksum } = await describeFile(file);
        update = {
          storageKey: result.rewritten ? processedKey(item.storageKey) : item.storageKey,
          size,
          checksum,
          width: result.width,
          height: result.height,
        };
        if (result.rewritten) {
          await storage.put(update.storageKey, createReadStream(file), {
            size,
            sha256: checksum,
            contentType: item.mime,
            contentDisposition: contentDisposition("inline", item.filename),
          });
          written.push(update.storageKey);
        }
      }
      let variants: MediaVariant[];
      try {
        variants = await storeVariants(images, file, item.mime, update.storageKey, item.filename, {
          size: update.size,
          width: update.width,
        });
      } catch (error) {
        for (const key of written)
          await removeFile(key, "Could not remove an unused processed file");
        return message(error);
      }
      written.push(...variants.map((variant) => variant.key));
      const updated = await transaction(database, (session) =>
        updateMediaFile(session, item.id, item.storageKey, {
          ...update,
          variants,
          variantsRecipe: VARIANT_RECIPE,
          updatedAt: now().toISOString(),
        }),
      );
      if (!updated) {
        for (const key of written)
          await removeFile(key, "Could not remove an unused processed file");
        return "The media item changed or was deleted while it was processed";
      }
      report.processed += 1;
      options.changes?.emit("media:changed", { id: item.id });
      report.variants += variants.length;
      const kept = new Set([update.storageKey, ...variants.map((variant) => variant.key)]);
      if (update.storageKey !== item.storageKey) {
        report.moved.push({ id: item.id, from: item.storageKey, to: update.storageKey });
        await removeFile(item.storageKey, "Could not remove the file of processed media");
      }
      // Variants of the previous file: a re-encoded original makes new ones.
      for (const variant of item.variants ?? []) {
        if (!kept.has(variant.key)) {
          await removeFile(variant.key, "Could not remove an old variant of processed media");
        }
      }
      return null;
    } finally {
      await rm(input, { force: true });
      await rm(output, { force: true });
    }
  }

  return {
    async upload(rawInput, { actor, beforeWrite }) {
      capabilities.require(actor, "media:upload", "upload media");
      const { body, ...fields } = rawInput;
      const input = parse(UploadInputSchema, fields);
      const mime = input.mime.toLowerCase();
      const { allowed, maxBytes, pdfDisposition } = await limitsNow();
      if (!allowed.has(mime) || !isSupported(mime)) {
        throw ValidationError.at(["mime"], `Files of type "${input.mime}" are not accepted`);
      }
      const id = uuidv7();
      const time = now();
      const name = storageName(input.filename, SUPPORTED_MIME_TYPES[mime]);
      const month = String(time.getUTCMonth() + 1).padStart(2, "0");
      const key = `${time.getUTCFullYear()}/${month}/${id}-${name}`;

      const filename = displayName(input.filename);
      // The upload is checked while it is written to a temporary file, then
      // stored with its known size and SHA-256 (ADR 0023).
      const temp = await temporary.next();
      let processed: string | null = null;
      let size: number;
      let checksum: string;
      let width: number | null = null;
      let height: number | null = null;
      // `null` while not generated (an image without `sharp`); `[]` for other files.
      let variants: MediaVariant[] | null = isProcessable(mime) ? null : [];
      try {
        const inspection = inspect(body instanceof Uint8Array ? [body] : body, mime, maxBytes);
        await pipeline(
          Readable.from(inspection.stream),
          createWriteStream(temp, { flags: "wx", mode: 0o600 }),
        );
        size = inspection.size();
        checksum = inspection.checksum();
        let stored = temp;
        const images = isProcessable(mime) ? await processor() : null;
        if (isProcessable(mime) && images !== null) {
          processed = await temporary.next();
          const result = await images.process(temp, mime, processed);
          ({ width, height } = result);
          if (result.rewritten) {
            // The original, with its metadata, is never stored (ADR 0023).
            stored = processed;
            ({ size, checksum } = await describeFile(stored));
          }
        }
        await beforeWrite?.(key);
        await storage.put(key, createReadStream(stored), {
          size,
          sha256: checksum,
          contentType: mime,
          contentDisposition: contentDisposition(
            mime === "application/pdf" ? pdfDisposition : "inline",
            filename,
          ),
        });
        if (isProcessable(mime) && images !== null) {
          try {
            variants = await storeVariants(
              images,
              stored,
              mime,
              key,
              filename,
              { size, width },
              beforeWrite,
            );
          } catch (error) {
            await removeFile(key, "Could not remove the file of a failed upload");
            throw error;
          }
        }
      } finally {
        await rm(temp, { force: true });
        if (processed !== null) await rm(processed, { force: true });
      }
      const media: Media = {
        id,
        storageKey: key,
        filename,
        mime,
        size,
        width,
        height,
        alt: input.alt ?? null,
        checksum,
        storage: storage.id,
        variants,
        // A file that is not an image has no variants to regenerate: no recipe.
        variantsRecipe: variants !== null && isProcessable(mime) ? VARIANT_RECIPE : null,
        createdBy: actor.type === "user" ? actor.id : null,
        createdAt: time.toISOString(),
        updatedAt: time.toISOString(),
      };
      try {
        await insertMedia(sessionOf(database), media);
      } catch (error) {
        for (const file of [key, ...(variants ?? []).map((variant) => variant.key)]) {
          await storage.delete(file).catch((cleanup: unknown) => {
            logger.warn("Could not remove the file of a failed upload", {
              key: file,
              error: cleanup,
            });
          });
        }
        throw error;
      }
      return media;
    },

    async get(id, { actor }) {
      requireReader(actor);
      return load(id);
    },

    async list(rawQuery, { actor }) {
      requireReader(actor);
      return listMedia(sessionOf(database), parse(MediaListQuerySchema, rawQuery));
    },

    async read(id, { actor }) {
      requireReader(actor);
      const media = await load(id);
      const body = media.storage === storage.id ? await storage.get(media.storageKey) : null;
      if (body === null) throw new NotFoundError(`The file of media "${id}" is missing`);
      return { media, body };
    },

    async serve(storageKey) {
      const media = await mediaOfKey(storageKey);
      // Media of another storage (ADR 0023) are reported by the config status.
      if (media === null || media.storage !== storage.id) throw new NotFoundError("File not found");
      const body = await storage.get(storageKey);
      const size =
        storageKey === media.storageKey
          ? media.size
          : (media.variants?.find((variant) => variant.key === storageKey)?.size ?? media.size);
      if (body === null) {
        logger.warn("The file of a media item is missing from the storage", { id: media.id });
        throw new NotFoundError("File not found");
      }
      const disposition =
        media.mime === "application/pdf" ? (await limitsNow()).pdfDisposition : "inline";
      const variant = media.variants?.find((found) => found.key === storageKey);
      // Variants of the older recipe have no type of their own: the original's.
      const mime = variant === undefined ? media.mime : (variant.mime ?? media.mime);
      const filename = variant?.mime === "image/webp" ? webpName(media.filename) : media.filename;
      return { media, body, size, mime, filename, disposition };
    },

    async updateAlt(id, rawAlt, { actor }) {
      const media = await load(id);
      requireEditor(actor, media, "change media");
      const alt = parse(AltSchema, rawAlt);
      const updatedAt = now().toISOString();
      await updateMediaAlt(sessionOf(database), id, alt, updatedAt);
      options.changes?.emit("media:changed", { id });
      return { ...media, alt, updatedAt };
    },

    async process({ actor }) {
      capabilities.require(actor, "media:edit_others", "process media");
      const images = await processor();
      if (images === null) {
        throw new ConflictError(
          "Media processing is unavailable: sharp is not installed for this platform",
        );
      }
      const report: MediaProcessReport = {
        processed: 0,
        moved: [],
        variants: 0,
        failed: [],
        orphans: { removed: 0, left: [] },
      };
      const mimes = Object.keys(SUPPORTED_MIME_TYPES).filter(isProcessable);
      let after: string | null = null;
      for (;;) {
        const batch = await listUnprocessedMedia(sessionOf(database), {
          storage: storage.id,
          mimes,
          recipe: VARIANT_RECIPE,
          after,
          limit: 100,
        });
        for (const item of batch) {
          const failure = await processOne(images, item, report);
          if (failure !== null) {
            report.failed.push({ id: item.id, filename: item.filename, reason: failure });
          }
        }
        const last = batch.at(-1);
        if (last === undefined) break;
        after = last.id;
      }
      for (const key of await listMediaOrphans(sessionOf(database), storage.id)) {
        try {
          await storage.delete(key);
          await deleteMediaOrphan(sessionOf(database), storage.id, key);
          report.orphans.removed += 1;
        } catch (error) {
          logger.warn("Could not remove a file left in the storage", { key, error });
          report.orphans.left.push(key);
        }
      }
      return report;
    },

    urlOf(media) {
      return keyUrl(media, media.storageKey);
    },

    publicOf(media) {
      return {
        id: media.id,
        url: keyUrl(media, media.storageKey),
        mime: media.mime,
        width: media.width,
        height: media.height,
        alt: media.alt,
        variants: publicVariants(media),
      };
    },

    async status() {
      return {
        storage: storage.id,
        processing: (await processor()) === null ? "unavailable" : "available",
        otherStorages: await countMediaInOtherStorages(sessionOf(database), storage.id),
      };
    },

    async delete(id, { actor }) {
      const media = await load(id);
      requireEditor(actor, media, "delete media");
      // Read before the transaction, which holds the database: settings are
      // read through their own service, outside it.
      const settingsUsing = (await options.settingReferences?.(id)) ?? [];
      await transaction(database, async (session) => {
        const references: MediaUsage = {
          ...(await findMediaReferences(session, id, tableSets())),
          settings: settingsUsing,
        };
        if (
          references.entries.length > 0 ||
          references.singletons.length > 0 ||
          references.settings.length > 0
        ) {
          throw new MediaInUseError(references);
        }
        const result = await deleteMedia(session, id);
        if (result === "referenced") {
          // Tables the registry no longer serves (detached definitions) still
          // hold references; the foreign keys refuse the delete.
          throw new MediaInUseError(
            references,
            "The media item is in use by content of a collection or singleton that is no longer defined",
          );
        }
        if (result === "missing") throw new NotFoundError(`Media not found: "${id}"`);
      });
      options.changes?.emit("media:changed", { id });
      // The row is gone; a file that cannot be removed is only an orphan.
      if (media.storage !== storage.id) {
        logger.warn("The file of deleted media stays in a storage that is not configured", {
          key: media.storageKey,
          storage: media.storage,
        });
        return;
      }
      await removeFile(media.storageKey, "Could not remove the file of deleted media");
      for (const variant of media.variants ?? []) {
        await removeFile(variant.key, "Could not remove a variant of deleted media");
      }
    },
  };
}

/**
 * The key of a processed file: `-p` before the extension
 * (`2026/12/<id>-photo.jpg` → `2026/12/<id>-photo-p.jpg`), a new URL.
 */
export function processedKey(key: string): string {
  const dot = key.lastIndexOf(".");
  const slash = key.lastIndexOf("/");
  return dot > slash ? `${key.slice(0, dot)}-p${key.slice(dot)}` : `${key}-p`;
}

/**
 * The key of a variant: `-w<width>` before the extension, which is the
 * variant's own (`2026/12/<id>-photo.jpg` → `2026/12/<id>-photo-w640.webp`,
 * ADR 0023, amended). Never turned back into the original's key: the row
 * records its variants' keys.
 */
export function variantKey(key: string, width: number, extension?: string): string {
  const dot = key.lastIndexOf(".");
  const slash = key.lastIndexOf("/");
  const base = dot > slash ? key.slice(0, dot) : key;
  const own = dot > slash ? key.slice(dot) : "";
  return `${base}-w${width}${extension ?? own}`;
}

/** `photo.jpg` → `photo.webp`: the name a WebP variant is saved under. */
function webpName(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return `${dot > 0 ? filename.slice(0, dot) : filename}.webp`;
}

/** Size and SHA-256 of a file. */
async function describeFile(path: string): Promise<{ size: number; checksum: string }> {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    size += chunk.byteLength;
    hash.update(chunk);
  }
  return { size, checksum: hash.digest("hex") };
}

/** `Content-Disposition` with an ASCII fallback and the UTF-8 name (RFC 6266). */
export function contentDisposition(type: "inline" | "attachment", filename: string): string {
  const ascii = filename
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]|["\\%]/g, "_");
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

function isSupported(mime: string): mime is SupportedMimeType {
  return Object.hasOwn(SUPPORTED_MIME_TYPES, mime);
}

/** Without control characters, NFC, for the `filename` column. */
function displayName(filename: string): string {
  const clean = filename
    .normalize("NFC")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .split(/[/\\]/)
    .pop()
    ?.trim();
  return clean === undefined || clean === "" ? "file" : clean.slice(0, 255);
}

/**
 * The name part of a storage key: NFC, lowercase, no control characters, only
 * `a-z`, digits, `.`, `_` and `-`, at most 100 characters, with the extension
 * of the checked type.
 */
export function storageName(filename: string, extension: string): string {
  const base = displayName(filename)
    .toLowerCase()
    .replace(/\.[^.]*$/, "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .replace(/-{2,}/g, "-");
  const room = MAX_FILENAME_LENGTH - extension.length - 1;
  const trimmed = base.slice(0, room).replace(/[-.]+$/, "");
  return `${trimmed === "" ? "file" : trimmed}.${extension}`;
}

/**
 * Passes the bytes through while counting them, hashing them and checking
 * that the first bytes match the declared type. It fails as soon as the size
 * passes the maximum, whatever the client declared.
 */
function inspect(
  source: ByteSource | Iterable<Uint8Array>,
  mime: SupportedMimeType,
  maxBytes: number,
) {
  const hash = createHash("sha256");
  let size = 0;
  let head = new Uint8Array(0);
  let checked = false;
  let done = false;

  const check = () => {
    checked = true;
    if (!matchesSignature(head, mime)) {
      throw ValidationError.at(["body"], `The file content is not of type "${mime}"`);
    }
  };

  async function* stream(): AsyncGenerator<Uint8Array> {
    for await (const chunk of source) {
      size += chunk.byteLength;
      if (size > maxBytes) throw new PayloadTooLargeError(maxBytes);
      hash.update(chunk);
      if (!checked) {
        const next = new Uint8Array(head.byteLength + chunk.byteLength);
        next.set(head);
        next.set(chunk, head.byteLength);
        head = next.subarray(0, SIGNATURE_BYTES);
        if (head.byteLength >= SIGNATURE_BYTES) check();
      }
      yield chunk;
    }
    if (size === 0) throw ValidationError.at(["body"], "The file is empty");
    if (!checked) check();
    done = true;
  }

  return {
    stream: stream(),
    size: () => size,
    checksum: () => {
      if (!done) throw new Error("The upload was not read to the end");
      return hash.digest("hex");
    },
  };
}

/** Enough bytes for every signature, including the ISO-BMFF brands of AVIF. */
const SIGNATURE_BYTES = 64;

const ascii = (bytes: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...bytes.subarray(start, end));
const startsWith = (bytes: Uint8Array, prefix: readonly number[]) =>
  prefix.every((byte, index) => bytes[index] === byte);

function matchesSignature(bytes: Uint8Array, mime: SupportedMimeType): boolean {
  switch (mime) {
    case "image/jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "image/png":
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/gif":
      return ["GIF87a", "GIF89a"].includes(ascii(bytes, 0, 6));
    case "image/webp":
      return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP";
    case "image/avif":
      return isAvif(bytes);
    case "application/pdf":
      return ascii(bytes, 0, 5) === "%PDF-";
  }
}

/** An ISO-BMFF `ftyp` box whose major or compatible brands include `avif` or `avis`. */
function isAvif(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 16 || ascii(bytes, 4, 8) !== "ftyp") return false;
  const boxSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  const end = Math.min(boxSize, bytes.byteLength);
  const brands = [ascii(bytes, 8, 12)];
  for (let offset = 16; offset + 4 <= end; offset += 4)
    brands.push(ascii(bytes, offset, offset + 4));
  return brands.some((brand) => brand === "avif" || brand === "avis");
}
