import { z } from "zod";

/**
 * The fixed widths of image variants (ADR 0023): generated on upload with
 * `sharp`, only those narrower than the original. A constant, not a setting;
 * never a size computed on request.
 */
export const IMAGE_VARIANT_WIDTHS = [320, 640, 960, 1280, 1920] as const;

/** The widest variant: every image gets one at min(its width, this), WebP (ADR 0023, amended). */
export const IMAGE_VARIANT_MAX_WIDTH = 1920;

/** The widest variant `src` may point to; wider files are only in `srcset`. */
export const IMAGE_SRC_MAX_WIDTH = 1280;

/**
 * The widest original the core lists among the public variants of an image
 * whose variants predate WebP (ADR 0023, amended); a larger one is never
 * offered to browsers.
 */
export const IMAGE_SRCSET_MAX_ORIGINAL_WIDTH = 2560;

/** A variant as stored with its media row: the storage key of its file. */
export const MediaVariantSchema = z.strictObject({
  width: z.int().positive(),
  height: z.int().positive(),
  key: z.string().min(1),
  /** Bytes of the file. */
  size: z.int().positive(),
  /** Its type, `image/webp` since ADR 0023's amendment; absent in older rows (the key's extension says). */
  mime: z.string().min(1).optional(),
});
export type MediaVariant = z.infer<typeof MediaVariantSchema>;

/** A variant as the public site receives it: its URL instead of its key. */
export const PublicMediaVariantSchema = z.strictObject({
  width: z.int().positive(),
  height: z.int().positive(),
  url: z.string().min(1),
});
export type PublicMediaVariant = z.infer<typeof PublicMediaVariantSchema>;

/**
 * A media item as the public site and templates receive it, resolved from a
 * reference (ADR 0027): what is needed to show it, never who uploaded it nor
 * where it is stored.
 */
export const PublicMediaSchema = z.strictObject({
  id: z.string().min(1),
  /** Public URL of the original file. */
  url: z.string().min(1),
  mime: z.string().min(1),
  width: z.int().positive().nullable(),
  height: z.int().positive().nullable(),
  /** The media library's alternative text; an image node's own `alt` wins over it. */
  alt: z.string().nullable(),
  /**
   * The candidates for `srcset`, narrowest first: WebP variants, and the
   * original when it is the right one. Empty without `sharp`, for files that
   * are not images, and for animated images.
   */
  variants: z.array(PublicMediaVariantSchema),
});

export type PublicMedia = z.infer<typeof PublicMediaSchema>;

/** The `src` and `srcset` of an image (ADR 0023, ADR 0027). */
export interface ImageSources {
  src: string;
  /** Absent without variants. */
  srcset?: string;
}

/**
 * `srcset` holds the public variants (the core adds the original among them
 * when it is the right candidate); `src` is the largest up to 1,280 px, or
 * the original without variants. Nobody downloads a 20 MB original through
 * `src`.
 */
export function imageSources(media: PublicMedia): ImageSources {
  const variants = [...media.variants].sort((a, b) => a.width - b.width);
  if (variants.length === 0) return { src: media.url };
  const fitting = variants.filter((variant) => variant.width <= IMAGE_SRC_MAX_WIDTH);
  const src = (fitting.at(-1) ?? variants[0])?.url ?? media.url;
  return { src, srcset: variants.map((variant) => `${variant.url} ${variant.width}w`).join(", ") };
}
