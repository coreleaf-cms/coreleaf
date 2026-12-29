import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ValidationError } from "./errors.ts";
import {
  createSharpProcessor,
  type ImageProcessor,
  loadImageProcessor,
  oneAtATime,
  type ProcessableMimeType,
} from "./images.ts";

const RED = { r: 200, g: 30, b: 30 };
const image = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: RED } });

/** A photo as a phone takes it: GPS position, camera, P3 colour profile. */
const photo = () =>
  image(40, 20)
    .jpeg({ quality: 95 })
    .withExif({
      IFD0: { Make: "Phone", Model: "Camera" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "40/1 25/1 0/1" },
    })
    .withIccProfile("p3")
    .toBuffer();

/** An animation of distinct frames (identical ones would be merged). */
async function animation(frames: number, size = 10, format: "gif" | "webp" = "gif") {
  const colours = ["red", "green", "blue", "yellow", "white"].slice(0, frames);
  const parts = await Promise.all(
    colours.map((background) =>
      sharp({ create: { width: size, height: size, channels: 4, background } })
        .png()
        .toBuffer(),
    ),
  );
  const joined = sharp(parts, { join: { animated: true } });
  const delay = colours.map(() => 100);
  return format === "gif" ? joined.gif({ delay }).toBuffer() : joined.webp({ delay }).toBuffer();
}

describe("image processing with sharp", () => {
  let dir: string;
  let processor: ImageProcessor;
  let count = 0;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "cms-images-"));
    processor = createSharpProcessor(sharp);
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function run(bytes: Uint8Array, mime: ProcessableMimeType, using = processor) {
    count += 1;
    const input = join(dir, `in-${count}`);
    const output = join(dir, `out-${count}`);
    writeFileSync(input, bytes);
    const result = await using.process(input, mime, output);
    return { result, output: () => readFileSync(output) };
  }

  it("is loaded on demand when sharp is installed", async () => {
    expect(await loadImageProcessor()).not.toBeNull();
  });

  it("removes GPS and the rest of EXIF from a photo, keeping its colour profile", async () => {
    const original = await photo();
    const before = await sharp(original).metadata();
    expect(before.exif).toBeDefined();
    expect(before.icc).toBeDefined();

    const { result, output } = await run(original, "image/jpeg");
    expect(result).toEqual({ width: 40, height: 20, rewritten: true });
    const after = await sharp(output()).metadata();
    expect(after.exif).toBeUndefined();
    expect(after.xmp).toBeUndefined();
    expect(after.iptc).toBeUndefined();
    expect(after.icc).toEqual(before.icc);
    expect(after.chromaSubsampling).toBe("4:4:4");
    expect(output().includes(Buffer.from("GPS"))).toBe(false);
    expect(output().includes(Buffer.from("Camera"))).toBe(false);
  });

  it("applies the orientation before removing it, swapping width and height", async () => {
    const rotated = await image(40, 20).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const { result, output } = await run(rotated, "image/jpeg");
    expect(result).toEqual({ width: 20, height: 40, rewritten: true });
    const after = await sharp(output()).metadata();
    expect(after.orientation).toBeUndefined();
    expect([after.width, after.height]).toEqual([20, 40]);
  });

  it("re-encodes PNG without loss when it carries XMP", async () => {
    const original = await image(8, 8)
      .png()
      .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF/></x:xmpmeta>')
      .toBuffer();
    const { result, output } = await run(original, "image/png");
    expect(result.rewritten).toBe(true);
    expect((await sharp(output()).metadata()).xmp).toBeUndefined();
    const pixels = async (bytes: Uint8Array) => sharp(bytes).raw().toBuffer();
    expect(Buffer.compare(await pixels(output()), await pixels(original))).toBe(0);
  });

  it("keeps a clean image as it is", async () => {
    for (const [mime, bytes] of [
      ["image/png", await image(5, 3).png().toBuffer()],
      ["image/jpeg", await image(5, 3).jpeg().toBuffer()],
      ["image/webp", await image(5, 3).webp().toBuffer()],
      ["image/gif", await image(5, 3).gif().toBuffer()],
    ] as const) {
      const { result } = await run(bytes, mime);
      expect(result, mime).toEqual({ width: 5, height: 3, rewritten: false });
    }
  });

  it("keeps every frame of an animated GIF", async () => {
    const gif = await animation(3);
    expect((await sharp(gif).metadata()).pages).toBe(3);
    const { result } = await run(gif, "image/gif");
    expect(result).toEqual({ width: 10, height: 10, rewritten: false });
  });

  it("removes the metadata of an animated image without losing frames", async () => {
    const webp = await sharp(await animation(3, 10, "webp"), { animated: true })
      .webp()
      .withExif({ IFD3: { GPSLatitudeRef: "N" } })
      .toBuffer();
    expect((await sharp(webp).metadata()).exif).toBeDefined();
    const { result, output } = await run(webp, "image/webp");
    expect(result).toEqual({ width: 10, height: 10, rewritten: true });
    const after = await sharp(output()).metadata();
    expect(after.exif).toBeUndefined();
    expect(after.pages).toBe(3);
  });

  it("counts every frame against the pixel limit", async () => {
    const limited = createSharpProcessor(sharp, { maxPixels: 250 });
    await expect(
      run(await image(15, 15).png().toBuffer(), "image/png", limited),
    ).resolves.toBeDefined();
    const gif = await animation(3);
    await expect(run(gif, "image/gif", limited)).rejects.toThrow(/larger than/);
    await expect(run(await image(20, 20).png().toBuffer(), "image/png", limited)).rejects.toThrow(
      /larger than/,
    );
  });

  it("refuses damaged images and images of another format", async () => {
    const jpeg = await image(64, 64).jpeg().toBuffer();
    const truncated = jpeg.subarray(0, Math.floor(jpeg.byteLength / 2));
    await expect(run(truncated, "image/jpeg")).rejects.toBeInstanceOf(ValidationError);
    await expect(run(truncated, "image/jpeg")).rejects.toThrow(/damaged/);
    const png = await image(4, 4).png().toBuffer();
    await expect(run(png, "image/jpeg")).rejects.toThrow(/damaged/);
    await expect(run(Buffer.from("not an image"), "image/png")).rejects.toThrow(/damaged/);
  });
  /** Variants of the image in `bytes`, written to files of `dir`. */
  async function variantsOf(bytes: Uint8Array, mime: ProcessableMimeType, widths: number[]) {
    const input = join(dir, `in-${count++}`);
    writeFileSync(input, bytes);
    return processor.variants(input, mime, widths, (width) => join(dir, `v-${count++}-${width}`));
  }

  /** Random pixels: a photo's worth of detail, which lossy coding handles best. */
  const noise = (width: number, height: number, channels: 3 | 4 = 3) =>
    sharp(
      Buffer.from(
        Array.from({ length: width * height * channels }, () => Math.floor(Math.random() * 256)),
      ),
      {
        raw: { width, height, channels },
      },
    );

  it("writes WebP variants, one per narrower width and one at the image's own width", async () => {
    const written = await variantsOf(
      await image(700, 350).jpeg().toBuffer(),
      "image/jpeg",
      [320, 640, 960],
    );
    expect(written.map((v) => [v.width, v.height, v.mime])).toEqual([
      [320, 160, "image/webp"],
      [640, 320, "image/webp"],
      [700, 350, "image/webp"],
    ]);
    for (const variant of written) {
      expect((await sharp(variant.path).metadata()).format).toBe("webp");
    }
    // Never wider than the widest of the widths.
    const wide = await variantsOf(
      await image(1200, 100).jpeg().toBuffer(),
      "image/jpeg",
      [320, 640],
    );
    expect(wide.map((v) => v.width)).toEqual([320, 640]);
  });

  it("keeps transparency, and of a PNG the lighter of lossy and near-lossless WebP", async () => {
    for (const source of [
      // A flat graphic, as a logo: near-lossless is lighter.
      sharp({
        create: {
          width: 300,
          height: 100,
          channels: 4,
          background: { r: 0, g: 100, b: 52, alpha: 0.5 },
        },
      }),
      // Photo-like detail: lossy is lighter.
      noise(300, 100, 4),
    ]) {
      const bytes = await source.png().toBuffer();
      const [variant] = await variantsOf(bytes, "image/png", [320]);
      const lossy = await sharp(bytes).webp({ quality: 80 }).toBuffer();
      const nearLossless = await sharp(bytes).webp({ quality: 80, nearLossless: true }).toBuffer();
      const written = readFileSync(variant?.path ?? "");
      expect(written.byteLength).toBe(Math.min(lossy.byteLength, nearLossless.byteLength));
      expect((await sharp(written).metadata()).hasAlpha).toBe(true);
    }
  });

  it("makes no variants of an animated image, a WebP one included", async () => {
    for (const format of ["gif", "webp"] as const) {
      const bytes = await animation(3, 400, format);
      expect(await variantsOf(bytes, `image/${format}`, [320])).toEqual([]);
    }
  });

  it("makes a square PNG icon of a size, cropped to the image's centre", async () => {
    const input = join(dir, "wide");
    writeFileSync(input, await image(60, 30).png().toBuffer());
    for (const size of [32, 180]) {
      const icon = await processor.icon(input, size);
      const metadata = await sharp(icon).metadata();
      expect([metadata.format, metadata.width, metadata.height]).toEqual(["png", size, size]);
    }
    writeFileSync(input, "not an image");
    await expect(processor.icon(input, 32)).rejects.toThrow("damaged");
  });
});

describe("oneAtATime", () => {
  it("runs one image at a time, in order, and a failed one does not stop the next", async () => {
    let running = 0;
    let most = 0;
    const order: string[] = [];
    const slow = async (name: string, fail = false) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push(name);
      running -= 1;
      if (fail) throw new Error(`${name} is damaged`);
    };
    const processor = oneAtATime({
      async process(input) {
        await slow(input, input === "b");
        return { width: 1, height: 1, rewritten: false };
      },
      async variants(input) {
        await slow(input);
        return [];
      },
      async icon(input) {
        await slow(input);
        return new Uint8Array();
      },
    });
    const results = await Promise.allSettled([
      processor.process("a", "image/png", "out"),
      processor.process("b", "image/png", "out"),
      processor.variants("c", "image/png", [100], () => "out"),
      processor.process("d", "image/png", "out"),
    ]);
    expect(most).toBe(1);
    expect(order).toEqual(["a", "b", "c", "d"]);
    expect(results.map((result) => result.status)).toEqual([
      "fulfilled",
      "rejected",
      "fulfilled",
      "fulfilled",
    ]);
  });
});
