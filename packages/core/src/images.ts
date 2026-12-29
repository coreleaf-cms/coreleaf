import { readFile, writeFile } from "node:fs/promises";
import { ValidationError } from "./errors.ts";

/** Largest image processed: 100 megapixels, all frames together (ADR 0023). */
export const MAX_IMAGE_PIXELS = 100_000_000;

/** Types `sharp` processes; PDFs are stored as they come. */
const IMAGE_FORMATS = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "heif",
} as const;

export type ProcessableMimeType = keyof typeof IMAGE_FORMATS;

export function isProcessable(mime: string): mime is ProcessableMimeType {
  return Object.hasOwn(IMAGE_FORMATS, mime);
}

/** What processing found, and whether it wrote a new file. */
export interface ProcessedImage {
  width: number;
  height: number;
  /**
   * `true` when the image had metadata or an orientation, and was written to
   * `output` without them; `false` when the input is to be stored unchanged.
   */
  rewritten: boolean;
}

/**
 * Processes uploaded images (ADR 0023): reads their dimensions, rejects
 * damaged ones and removes EXIF, XMP and IPTC metadata (GPS included).
 */
export interface ImageProcessor {
  /**
   * Reads the image at `input`. When it has metadata or an orientation, it is
   * re-encoded once to `output`, oriented, without metadata and keeping its
   * ICC profile. Refuses damaged images and images above the pixel limit with
   * a `ValidationError` on `body`.
   */
  process(input: string, mime: ProcessableMimeType, output: string): Promise<ProcessedImage>;
  /**
   * Writes the variants of the image at `input` (ADR 0023, amended): one per
   * width of `widths` narrower than the image as the browser shows it (its
   * EXIF orientation applied first), and one at min(that width, the widest of
   * `widths`), so every image has one at its own size. All are WebP
   * (`VARIANT_RECIPE`), keeping the aspect ratio and ICC profile, without
   * metadata. The file is read once and the variants are made one after
   * another, never in parallel, to bound memory. Animated images get none.
   * Returns what was written, narrowest first.
   */
  variants(
    input: string,
    mime: ProcessableMimeType,
    widths: readonly number[],
    output: (width: number) => string,
  ): Promise<WrittenVariant[]>;
  /**
   * The image at `input` as a square PNG of `size` pixels, cropped to its
   * centre: the site's icon (ADR 0027, amended). Its first frame only, its
   * orientation applied, without metadata. Refuses what `process` refuses.
   */
  icon(input: string, size: number): Promise<Uint8Array>;
}

/** A variant written by `ImageProcessor.variants`. */
export interface WrittenVariant {
  width: number;
  height: number;
  path: string;
  /** Always `image/webp` (ADR 0023, amended). */
  mime: "image/webp";
}

/**
 * The version of the variants' encoding, recorded with them: a change of the
 * recipe makes `cms media process` regenerate the older ones (ADR 0023,
 * amended). 1 was each image's own format; 2 is WebP.
 */
export const VARIANT_RECIPE = 2;

/** WebP quality of the variants: fixed, not a setting (ADR 0023, amended). */
const VARIANT_QUALITY = 80;

/** The parts of `sharp` this module uses, so the package stays optional. */
type Sharp = typeof import("sharp").default;

export interface SharpProcessorOptions {
  /** Default: `MAX_IMAGE_PIXELS`. */
  maxPixels?: number | undefined;
}

/**
 * Loads `sharp` with a dynamic `import()`. `null` when it is not installed or
 * has no binary for this platform: uploads then work without processing.
 */
export async function loadImageProcessor(
  options: SharpProcessorOptions = {},
): Promise<ImageProcessor | null> {
  let sharp: Sharp;
  try {
    sharp = (await import("sharp")).default;
  } catch {
    return null;
  }
  // libvips' operation cache keeps up to 50 MB of decoded images for operations
  // that are not repeated here: an upload is read and encoded once.
  sharp.cache(false);
  return oneAtATime(createSharpProcessor(sharp, options));
}

/**
 * The same processor, running one image at a time: uploads and variants
 * wait their turn, so the memory an image needs is not multiplied by the
 * uploads in flight on a small server. A failed image does not stop the
 * next one.
 */
export function oneAtATime(processor: ImageProcessor): ImageProcessor {
  let last: Promise<unknown> = Promise.resolve();
  const queued = <T>(run: () => Promise<T>): Promise<T> => {
    const next = last.then(run, run);
    last = next.catch(() => undefined);
    return next;
  };
  return {
    process: (input, mime, output) => queued(() => processor.process(input, mime, output)),
    variants: (input, mime, widths, output) =>
      queued(() => processor.variants(input, mime, widths, output)),
    icon: (input, size) => queued(() => processor.icon(input, size)),
  };
}

const damaged = () => ValidationError.at(["body"], "The image is damaged or cannot be read");

/**
 * Writes one variant as WebP (ADR 0023, amended). A photo (JPEG, AVIF, WebP)
 * is encoded with loss at a fixed quality. A PNG is often a logo, text or a
 * screenshot, which lossy WebP smears (its colour is always subsampled): it is
 * encoded both with loss and near-lossless, and the lighter is kept.
 */
async function encodeVariant<T extends ReturnType<Sharp>>(
  image: T,
  mime: ProcessableMimeType,
  path: string,
): Promise<{ width: number; height: number }> {
  if (mime !== "image/png") {
    return await image.webp({ quality: VARIANT_QUALITY }).toFile(path);
  }
  const lossy = await image.clone().webp({ quality: VARIANT_QUALITY }).toBuffer({
    resolveWithObject: true,
  });
  const nearLossless = await image
    .clone()
    .webp({ quality: VARIANT_QUALITY, nearLossless: true })
    .toBuffer({ resolveWithObject: true });
  const lighter = nearLossless.data.length < lossy.data.length ? nearLossless : lossy;
  await writeFile(path, lighter.data, { flag: "wx", mode: 0o600 });
  return { width: lighter.info.width, height: lighter.info.height };
}

/** The encoder of each format, for originals that are re-encoded. */
function encode<T extends ReturnType<Sharp>>(image: T, mime: ProcessableMimeType): T {
  switch (mime) {
    case "image/jpeg":
      image.jpeg({ quality: 90, chromaSubsampling: "4:4:4" });
      break;
    case "image/png":
      image.png({ compressionLevel: 9 });
      break;
    case "image/webp":
      image.webp({ quality: 90, alphaQuality: 100 });
      break;
    case "image/avif":
      image.avif({ quality: 80, chromaSubsampling: "4:4:4" });
      break;
    case "image/gif":
      image.gif();
      break;
  }
  return image;
}

export function createSharpProcessor(
  sharp: Sharp,
  options: SharpProcessorOptions = {},
): ImageProcessor {
  const maxPixels = options.maxPixels ?? MAX_IMAGE_PIXELS;
  return {
    async process(input, mime, output) {
      const open = (animated: boolean) =>
        sharp(input, {
          // Also checked below for every frame together, with a clear message.
          limitInputPixels: maxPixels,
          failOn: "warning",
          animated,
        });

      let metadata: Awaited<ReturnType<ReturnType<Sharp>["metadata"]>>;
      try {
        // Only the header is read: the pixel limit is checked right after.
        metadata = await sharp(input, { limitInputPixels: false }).metadata();
      } catch {
        throw damaged();
      }
      const expected = IMAGE_FORMATS[mime];
      const { width, height } = metadata;
      if (metadata.format !== expected || width === undefined || height === undefined) {
        throw damaged();
      }
      const pages = Math.max(1, metadata.pages ?? 1);
      // `height` is one frame's; every frame is decoded.
      if (width * height * pages > maxPixels) {
        throw ValidationError.at(
          ["body"],
          `The image is larger than ${maxPixels / 1_000_000} megapixels`,
        );
      }
      const animated = pages > 1;
      const orientation = metadata.orientation ?? 1;
      const hasMetadata =
        metadata.exif !== undefined ||
        metadata.xmp !== undefined ||
        metadata.iptc !== undefined ||
        orientation !== 1;

      if (!hasMetadata) {
        // Decoding every pixel finds damage the header does not show.
        try {
          await open(animated).stats();
        } catch {
          throw damaged();
        }
        return { width, height, rewritten: false };
      }

      // Rotated a quarter turn (orientations 5–8), width and height swap.
      const swap = orientation >= 5 && orientation <= 8;
      try {
        await encode(open(animated).autoOrient().keepIccProfile(), mime).toFile(output);
      } catch {
        throw damaged();
      }
      if (animated) {
        const written = await sharp(output).metadata();
        if ((written.pages ?? 1) !== pages) {
          throw ValidationError.at(
            ["body"],
            "The animated image has metadata that cannot be removed without losing frames; remove it before uploading",
          );
        }
      }
      return swap
        ? { width: height, height: width, rewritten: true }
        : { width, height, rewritten: true };
    },

    async variants(input, mime, widths, output) {
      // Read once: every variant is cut from this one buffer.
      const bytes = await readFile(input);
      let metadata: Awaited<ReturnType<ReturnType<Sharp>["metadata"]>>;
      try {
        metadata = await sharp(bytes, { limitInputPixels: false }).metadata();
      } catch {
        throw damaged();
      }
      if ((metadata.pages ?? 1) > 1 || metadata.width === undefined) return [];
      if (metadata.width * (metadata.height ?? 0) > maxPixels) return [];
      const orientation = metadata.orientation ?? 1;
      // Rotated a quarter turn (orientations 5–8): the browser shows height as width.
      const shown = orientation >= 5 && orientation <= 8 ? (metadata.height ?? 0) : metadata.width;
      const base = sharp(bytes, { limitInputPixels: maxPixels, failOn: "warning" })
        .autoOrient()
        .keepIccProfile();
      const widest = Math.max(...widths);
      const targets = new Set(widths.filter((width) => width < shown));
      // Every image, small ones too, gets one at its own width (up to the widest).
      targets.add(Math.min(shown, widest));
      const written: WrittenVariant[] = [];
      for (const width of [...targets].sort((a, b) => a - b)) {
        const path = output(width);
        let info: { width: number; height: number };
        try {
          // One after another: never two decodes of a large image at once.
          const resized = width < shown ? base.clone().resize({ width }) : base.clone();
          info = await encodeVariant(resized, mime, path);
        } catch {
          throw damaged();
        }
        written.push({ width: info.width, height: info.height, path, mime: "image/webp" });
      }
      return written;
    },

    async icon(input, size) {
      const bytes = await readFile(input);
      try {
        const metadata = await sharp(bytes, { limitInputPixels: false }).metadata();
        if ((metadata.width ?? 0) * (metadata.height ?? 0) > maxPixels) throw damaged();
        return await sharp(bytes, { limitInputPixels: maxPixels, failOn: "warning" })
          .autoOrient()
          .resize({ width: size, height: size, fit: "cover", position: "centre" })
          .png({ compressionLevel: 9 })
          .toBuffer();
      } catch {
        throw damaged();
      }
    },
  };
}
