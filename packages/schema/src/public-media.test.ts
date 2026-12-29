import { describe, expect, it } from "vitest";
import {
  IMAGE_VARIANT_WIDTHS,
  imageSources,
  type PublicMedia,
  PublicMediaSchema,
} from "./public-media.ts";

const image: PublicMedia = {
  id: "m1",
  url: "/media/2026/12/m1-photo.jpg",
  mime: "image/jpeg",
  width: 1200,
  height: 800,
  alt: "A photo",
  variants: [],
};

const variant = (width: number) => ({
  width,
  height: Math.round(width / 1.5),
  url: `/media/2026/12/m1-photo-w${width}.jpg`,
});

describe("PublicMediaSchema", () => {
  it("accepts an image and a file without dimensions", () => {
    expect(PublicMediaSchema.parse(image)).toEqual(image);
    const pdf = { ...image, mime: "application/pdf", width: null, height: null, alt: null };
    expect(PublicMediaSchema.parse(pdf)).toEqual(pdf);
  });

  it("refuses private fields and invalid dimensions", () => {
    expect(PublicMediaSchema.safeParse({ ...image, storageKey: "2026/12/x.jpg" }).success).toBe(
      false,
    );
    expect(PublicMediaSchema.safeParse({ ...image, width: 0 }).success).toBe(false);
    expect(PublicMediaSchema.safeParse({ ...image, height: 1.5 }).success).toBe(false);
    expect(
      PublicMediaSchema.safeParse({ ...image, variants: [{ width: 320, height: 200, key: "k" }] })
        .success,
    ).toBe(false);
  });
});

describe("imageSources", () => {
  it("is the original alone without variants", () => {
    expect(imageSources(image)).toEqual({ src: image.url });
    expect(imageSources({ ...image, width: null, height: null })).toEqual({ src: image.url });
  });

  it("points src at the largest variant up to 1,280 px and lists only the variants", () => {
    const media = { ...image, width: 2400, variants: IMAGE_VARIANT_WIDTHS.map(variant) };
    expect(imageSources(media)).toEqual({
      src: "/media/2026/12/m1-photo-w1280.jpg",
      srcset: IMAGE_VARIANT_WIDTHS.map((w) => `/media/2026/12/m1-photo-w${w}.jpg ${w}w`).join(", "),
    });
  });

  it("never adds the original by itself: the core lists it among the variants when it fits", () => {
    const media = { ...image, width: 2000, variants: [variant(320), variant(640)] };
    expect(imageSources(media).srcset).not.toContain(image.url);
  });

  it("sorts the candidates and points src at the widest one up to 1,280 px", () => {
    const media = { ...image, width: 800, variants: [variant(800), variant(640), variant(320)] };
    expect(imageSources(media)).toEqual({
      src: "/media/2026/12/m1-photo-w800.jpg",
      srcset:
        "/media/2026/12/m1-photo-w320.jpg 320w, /media/2026/12/m1-photo-w640.jpg 640w, /media/2026/12/m1-photo-w800.jpg 800w",
    });
  });
});
