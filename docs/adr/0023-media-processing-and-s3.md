# 0023. Media processing and S3 storage

- Status: Accepted
- Date: 2026-12-05
- Amended: 2026-12-06 (phase 2 task 7: storage in `cms.config.ts` with a stable id, selective re-encoding, temporary files, origins)
- Amended: 2026-12-07 (phase 3: image variants of fixed widths)
- Amended: 2026-12-22 (variants in WebP, the original out of `srcset`, a recipe version)

## Context

Phase 1 left media with a local storage driver, no dimensions and no image processing (ADR 0015). The architecture lists S3-compatible storage and `sharp`. Constraints:

- `sharp` ships a native binary. `node:sqlite` was chosen so that a one-click install compiles nothing; `sharp` must not undo that.
- S3's `PutObject` needs the size up front, and an upload stream does not guarantee it.
- Sites use different S3-compatible services: AWS, Cloudflare R2, DigitalOcean Spaces, MinIO.
- There is no job system yet.

## Decision

### Processing with `sharp`

- `sharp` is in `optionalDependencies` of the package that processes media, and is loaded with a dynamic `import()` the first time it is needed.
- When it is available, new uploads are processed synchronously, before the row is written: `width` and `height` are filled, EXIF metadata (including GPS) is removed, and an image `sharp` cannot decode is refused as damaged.
- When it is not available on the platform, uploads still work without dimensions or EXIF removal. The server logs a warning at boot, and the config status reports that media processing is unavailable.
- `cms media process` processes existing media that were never processed (from phase 1, or uploaded without `sharp`). It can be run again; processed media are skipped.
- A test runs the media service without `sharp`.

### Upload path

- Uploads still go through the server: the signature, size limit and SHA-256 checks of ADR 0015 stay as they are.
- The upload is written to a temporary file while it is checked. Then it is processed and sent to storage with its known size. Files are at most 10 MB by default, so this costs one local write.
- Multipart uploads to S3 for large files come with video.

### S3 driver

- `createS3Storage` implements the `StorageDriver` interface of ADR 0015 and passes the same test suite as the local driver, against an S3-compatible server in CI (MinIO at first; RustFS since the amendment below).
- Requests are signed with `aws4fetch` (SigV4 over `fetch`); no AWS SDK.
- Configurable: endpoint, region, bucket, path-style addressing, and the public base URL files are served from.
- The access key and secret are secret settings with `{ "$env": NAME }` references (ADR 0010, ADR 0025).
- With a public base URL, media URLs point to the bucket or CDN; without one, files are still served through `/media/*`.

## Consequences

- A one-click install keeps working on platforms without a `sharp` binary, with less processing; installing `sharp` and running `cms media process` completes it.
- Files served from another origin can no longer run scripts on the site's origin, so `pdfDisposition: "inline"` becomes safe there (ADR 0017).
- Jobs are added when a second use needs them; until then, long work runs from the CLI.

## Amendment (2026-12-06, phase 2 task 7)

Planning task 7 settled what the decision above left open.

### Configuration and the storage of each file

- Storage is configured only in `cms.config.ts`, as `media.storage`, and read at boot. The access key and secret are `{ "$env": NAME }` references there, never values; the admin shows the storage read-only. Changing the driver from the admin while files exist would break every URL, and there is no tool to move files yet. This replaces "secret settings" above: the credentials are not entered in the admin.
- `media.storage` has a required, stable `id` (a slug chosen by whoever configures it, such as `main`). Each row of `cms_media` records the storage that holds its file in a new column `storage`: `"local"` or `"s3:<id>"`. Rows from before the column are `"local"`.
- The id, not the bucket or the host, identifies the storage: an endpoint, a domain or even the provider can change while the files stay the same (copied to another provider, the id is kept). A different storage gets a different id.
- Media whose `storage` is not the configured one are reported as an error in the config status, with their count, without stopping the boot, and answer 404 under `/media`. A command to move files between storages (`cms media migrate`) is future work; the column already holds what it needs.

### Storage driver interface

- `put(key, body, { size, sha256, contentType, contentDisposition? })`. S3 needs the size up front and signs the payload with the SHA-256 already computed (`x-amz-content-sha256`), without reading the file twice; the type and disposition are stored with the object, since the bucket serves it without the server. A body whose length differs from `size` fails and leaves nothing under the key. The local driver and the S3 driver pass one shared test suite.

### Temporary files

- Uploads are written to `<dataDir>/tmp` (folder `700`, files `600`), not to the system's temporary folder, which is often memory (tmpfs) where concurrent uploads of up to `CMS_MAX_UPLOAD_BYTES` would fill it. The file is always removed when the upload ends, succeeded or not.
- Each process names its temporary files with its own prefix (its pid and a random value). At boot, temporary files older than one hour are removed, so a process never removes an upload in progress of another one sharing the folder.

### Processing

- `sharp().metadata()` looks for EXIF, XMP, IPTC and the orientation. Without any of them, the original bytes are stored unchanged.
- Otherwise the image is re-encoded once: the orientation is applied, the metadata removed and the ICC profile kept (removing it changes the colours). JPEG at quality 90 with 4:4:4 chroma, PNG lossless, WebP and AVIF at an equivalent high quality. An animated GIF is re-encoded only when it has metadata; if `sharp` cannot rewrite it without losing frames, the upload is refused with a clear message rather than keeping the metadata.
- The original is never stored: GPS coordinates never reach the disk. `size` and `checksum` describe the stored file.
- A pixel limit of 100 megapixels (`limitInputPixels`) guards against decompression bombs; for animated images `pages × width × height` is checked against the same limit.
- `cms media process` writes the processed file under a new key (`…/<id>-<name>-p.<ext>`), since files are served as `immutable` and caches would keep the old bytes: the new file first, then the row in a transaction, then the old file is deleted. A delete that fails is logged, reported and retried on the next run. The command warns that the URLs of the processed media changed, so external links copied before stop working. Copies already in a CDN expire on their own.
- Files that cannot be removed, there or when media are deleted, are recorded in `cms_media_orphans` (storage and key); `cms media process` removes them on its next run.

### Serving from another origin

- The public base URL must be a different origin from the site and from the server that serves the admin. Files from the bucket lose the `nosniff` and sandbox CSP headers of `/media`, so serving them from the site's origin would let a file run scripts there. Today both are `CMS_BASE_URL` (there is no separate site URL setting), so the check is made at boot against it, with the error on `media.storage.publicBaseUrl`. When a site URL of its own appears (a headless install, later phases), saving it must be refused when it matches the public base URL, with the error on that field.
- `Content-Type` and `Content-Disposition` are fixed when the file is stored: changing `media.pdfDisposition` does not change PDFs already in S3; with local storage it does, because `/media` applies it when serving.
- The bucket must not allow listing (documented in the S3 README).

### Test server

- MinIO's images were withdrawn (Docker Hub removed them, quay.io refuses anonymous pulls) and its repository is archived; community forks of it are not used. The S3 suite runs in CI against RustFS, pinned by digest in `docker-compose.s3.yml` (also how it starts locally) and started in the Postgres job.
- An emulator that accepts what a real provider refuses hides exactly the bugs the suite is for, so the suite checks the server too: a request signed with a wrong secret is refused (403, and a refused read is an error, never a missing file); a body that does not match its signed SHA-256 is refused and leaves nothing; the type, disposition and cache headers given on put come back on get and head; missing keys read as absent; path-style and virtual-host addressing both work. Should RustFS fail them, Garage replaces it.
- An emulator does not prove a provider works. `pnpm test:s3-live` runs the same suite against a real bucket, by hand, with credentials in local variables that never enter the repository or CI. Before each release of `@coreleaf/core` that changes the driver it runs at least against Cloudflare R2, and the result is noted with the release.

## Amendment (2026-12-07, phase 3)

### Context

Phase 2 reads an image's dimensions, fixes its orientation and strips EXIF, but generates no size variants. Without variants, `srcset` has nothing to point to, and every visitor downloads the original.

### Decision

- On upload, with `sharp`, an image gets **variants of fixed, predefined widths**: 320, 640, 960, 1280 and 1920 pixels, only those narrower than the original, in the original's format, keeping the aspect ratio. The list is a constant of the core, not a setting. Animated images, SVG and PDF get none.
- The EXIF orientation is applied (`.rotate()`) before resizing, so a variant looks like the original as the browser shows it.
- The file is read into memory once, and the variants are generated one after another from that one input with `.clone()`, never in parallel, to bound memory with large images. Each variant decodes the shared input again, at a reduced scale when the format allows it (JPEG shrink-on-load); decoding the whole image once to raw pixels would hold about 96 MB for 24 MP and lose the ICC profile.
- Measured in task 1 (Apple M4, a 24 MP JPEG of 13 MB with noise, above the default upload limit of 10 MB): processing 360 ms and the five variants 580 ms, about 0.95 s in all; peak memory of the process 578 MB from 125 MB at rest, 267 MB for the variants alone.
- A variant is stored next to the original under `…/<id>-<name>-w<width>.<ext>`, with the same headers, and recorded with the media (`variants`: width, height, key, size; `null` while not generated, `[]` when there is none to make). `/media/` answers a variant with its own `Content-Length`. Deleting the media deletes its variants; a variant that cannot be removed goes to `cms_media_orphans`.
- `/media/` serves only keys that belong to a media row, its variants' keys included; any other key, an invented variant key among them, answers 404.
- `cms media process` generates the missing variants of existing media. When it re-encodes an original (a new key), it regenerates its variants, and the previous ones go to `cms_media_orphans`.
- **No resizing on demand:** no URL parameter (`?w=`) or route computes a size on request; free parameters would let anyone make the server encode images without limit.
- The render's `srcset` holds the variants, and the original only when it is at most 2,560 px wide; `src` is the largest variant at most 1,280 px wide, or the original when there are none (ADR 0027). Nobody downloads a 20 MB original through `src`.
- Without `sharp`, no variants: the render outputs a single valid `src` (ADR 0027).
- The public API and the template data return the variants with the media, so `srcset` is built from them.

### Consequences

- Up to five extra writes per uploaded image, on the local disk or S3.
- Changing the widths later means running `cms media process` again for the new ones; old variants stay valid.

## Amendment (2026-12-21): one image at a time, without libvips' cache

A small server (1 GB of RAM) runs out of memory when several large photos are processed together: each decoded 4000×3000 image takes about 36 MB, libvips' operation cache keeps up to 50 MB more, and the memory a glibc process takes is seldom given back.

- **The processor runs one image at a time.** `loadImageProcessor` wraps it in `oneAtATime`: uploads and variants wait their turn in one queue for the whole server, in order; a failed image does not stop the next one. The variants of one image were already made one after another.
- **libvips' operation cache is off** (`sharp.cache(false)`): an upload is read and encoded once, so the cache held memory without saving work.
- **Measured** (`scripts/measure-memory.ts`, the built server, twelve 4000×3000 JPEG uploads four at a time): the peak resident memory went from 883 MiB to 472 MiB, with 237 MiB at rest and 280 MiB serving pages. The JavaScript heap limit barely changes these numbers: the memory is libvips'.
- **The cost:** uploads that arrive together are processed in sequence, so the last one answers later.

## Amendment (2026-12-22): variants in WebP

### Context

Variants were encoded in the original's format at JPEG quality 90 with 4:4:4 chroma, and `srcset` listed the original when it was at most 2,560 px wide. Measured on a small informational site, most of the first load was images: a 960 px photo weighed 180 KB as such a JPEG and 87 KB as WebP at quality 80; a 260 px PNG cutout with transparency, 90 KB as PNG and 9 KB as WebP. With the original in `srcset`, a wide or dense screen still downloaded the heavy original.

### Decision

- **Every variant is WebP.** Lossy sources (JPEG, AVIF, WebP) are encoded at quality 80, sharp's default effort, with their ICC profile kept. A PNG is encoded twice, lossy at quality 80 and near-lossless, and the lighter one is kept: lossy WebP always reduces colour to 4:2:0, which smudges logos, text and screenshots, and near-lossless is lighter for them (a logo: 34.3 KB lossy, 24.2 KB near-lossless), while lossy is far lighter for photo cutouts (5–38 KB against 25–290 KB). Transparency is kept.
- **`smartSubsample` stays off:** over 21 real photos it added 3.2 % to the weight with no visible difference at a 3× crop.
- **Animated images keep no variants**, a WebP animation as much as a GIF.
- **The quality is fixed in the core**, with no setting.
- **Widths:** the fixed widths narrower than the image, and one at min(its width, 1,920 px), so an image narrower than 320 px also has one. When that last variant weighs as much as the original or more, and the original is at most 1,920 px wide, it is not stored and the original stands in its place.
- **`src` and `srcset` use variants only.** The original is for downloads, link previews and as the fallback when there are no variants (no `sharp`, animated images). Rows of the older recipe keep their rule until regenerated: the original after the variants, up to 2,560 px.
- **Link previews are never WebP:** some previews and mail clients do not show it. The seo plugin picks the variant nearest 1,200 px that is not WebP, and else the original. The feed carries no images.
- **The record, not the extension.** `cms_media.variants` holds `{ "recipe": 2, "items": [...] }`, each item with its key, width, height, size and type. The server serves a variant with its own type and a `.webp` file name, and finds the media of a key through its row, never by deducing the original from the extension. A bare array is the older recipe (none, read as such): the site keeps working before anything is regenerated.
- **`cms media process` regenerates** the variants whose recipe is missing or older, image by image: it writes the new ones, updates the row, then deletes the old ones. A failed image does not stop the rest; it is listed at the end and the command exits with 1, and running it again continues with what is left. It ends by reminding to restart the server, because the page cache in memory still links the old files. There is no background regeneration, lease or wait before deleting.
- **The API does not return the recipe:** it is the core's bookkeeping.

### Consequences

- Pages weigh less on every site, and a dense screen no longer downloads the original.
- A future change of recipe means bumping its number and running `cms media process`. On sites in production that needs a background regeneration that waits before deleting old variants, which does not exist yet.
- Variants are WebP whatever the original: a client that cannot show WebP uses `src`, which is WebP too. All browsers in use show it.
