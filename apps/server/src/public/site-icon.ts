// The site's icon (ADR 0027, amended): `site.icon` names a media item, and the
// core makes the favicon and the home-screen icons from it, square PNGs at the
// sizes of `SITE_ICON_PATHS`. Each is made the first time it is asked for and
// kept in memory, a few kilobytes, until the setting names another item.

import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  type ImageProcessor,
  isProcessable,
  type MediaService,
  NotFoundError,
  SYSTEM_ACTOR,
} from "@coreleaf/core";

/** What a request for an icon gets. */
export type SiteIconAnswer =
  | { readonly kind: "png"; readonly bytes: Uint8Array; readonly version: string }
  /** No processor, or an image it cannot resize (SVG): the image itself. */
  | { readonly kind: "redirect"; readonly location: string }
  | null;

export interface SiteIcons {
  /** The icon at `size`, `null` when the site has none or its item is gone. */
  answer(size: number): Promise<SiteIconAnswer>;
}

export function createSiteIcons(options: {
  readonly icon: () => Promise<unknown>;
  readonly media: MediaService;
  readonly images: ImageProcessor | null;
  readonly tempDir: string;
  readonly warn: (message: string) => void;
}): SiteIcons {
  // The icons of one media item by size; replaced when the setting changes.
  let made: { id: string; bySize: Map<number, Promise<Uint8Array | null>> } | null = null;

  async function make(id: string, size: number): Promise<Uint8Array | null> {
    const images = options.images;
    if (images === null) return null;
    const { body } = await options.media.read(id, { actor: SYSTEM_ACTOR });
    await mkdir(options.tempDir, { recursive: true });
    const file = join(options.tempDir, `icon-${randomUUID()}`);
    try {
      await pipeline(Readable.from(body), createWriteStream(file, { mode: 0o600 }));
      return await images.icon(file, size);
    } catch (error) {
      options.warn(
        `The site's icon could not be made at ${size} pixels: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    } finally {
      await rm(file, { force: true });
    }
  }

  return {
    async answer(size) {
      const id = await options.icon();
      if (typeof id !== "string") return null;
      let item: Awaited<ReturnType<MediaService["get"]>>;
      try {
        item = await options.media.get(id, { actor: SYSTEM_ACTOR });
      } catch (error) {
        if (error instanceof NotFoundError) return null;
        throw error;
      }
      if (!item.mime.startsWith("image/")) return null;
      if (options.images === null || !isProcessable(item.mime)) {
        return { kind: "redirect", location: options.media.urlOf(item) };
      }
      if (made?.id !== id) made = { id, bySize: new Map() };
      let bytes = made.bySize.get(size);
      if (bytes === undefined) {
        bytes = make(id, size);
        made.bySize.set(size, bytes);
      }
      const png = await bytes;
      if (png === null) {
        // Not kept: the next request tries again.
        made.bySize.delete(size);
        return { kind: "redirect", location: options.media.urlOf(item) };
      }
      return { kind: "png", bytes: png, version: id };
    },
  };
}
