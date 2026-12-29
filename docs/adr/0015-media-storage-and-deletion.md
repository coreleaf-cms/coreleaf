# 0015. Media storage and deletion

- Status: Accepted
- Date: 2026-12-05

## Context

Phase 1 needs minimal media: a `cms_media` table with real foreign keys from media fields, and a local storage driver, with S3 in phase 2. Three questions were open:

- What a media field does when its media item is deleted. The generated tables used `ON DELETE SET NULL` for single fields and `CASCADE` for join tables, the same as relations. With those rules, deleting an image silently emptied every entry that showed it.
- Which files are accepted, and how the server checks them without trusting the client.
- Where the bytes go, and how a failed upload or delete leaves storage and database consistent.

## Decision

### Deletion

- Media in use cannot be deleted. Two layers enforce it:
  1. The media service looks for references before deleting: in the main, join and child tables of every collection and singleton of the registry. The refusal is a `MediaInUseError` (code `conflict`) that lists the entries, says how many are in the trash ("in use by 2 entries, 1 in the trash"), and that emptying the trash resolves those.
  2. The foreign keys from media fields to `cms_media` are `ON DELETE RESTRICT`, for single fields and join tables. They catch what the registry does not see (tables of detached definitions, direct SQL).
- The change to the generated DDL has no migration: phase 1 is not released, and development databases are recreated.
- Revisions keep copies of field values and are not checked: restoring a revision whose media was deleted leaves that field empty.
- The row is deleted in a transaction, then the file. A file that cannot be removed is logged as a warning and stays as an orphan; the delete still succeeds.

### Upload

- Accepted types: JPEG, PNG, GIF, WebP, AVIF and PDF. `limits.allowedMimeTypes` narrows the list; types outside it are a configuration error, because the service only accepts types it can check. SVG is left out until it can be sanitized, since it can carry scripts.
- The first bytes of the file must match the declared type (a signature check, no new dependency).
- The size limit (10 MB by default, `limits.maxBytes`) is applied while the stream is read: the upload stops as soon as it passes the maximum (`PayloadTooLargeError`, code `payload_too_large`), whatever `Content-Length` said.
- **Hard limit (phase 2, task 6b):** `CMS_MAX_UPLOAD_BYTES` (64 MB by default) is the server's ceiling. The upload route has Hono's body limit with the same value, which answers `payload_too_large` from the `Content-Length` before reading, or as the body streams. The setting `media.maxBytes` can never be above it: an update is refused under its key, `cms.config.ts` fails at boot, and a value stored before the limit was lowered is capped. The settings response carries it (`limits.maxUploadBytes`), so the admin shows it as the ceiling. A proxy in front must allow the same size (nginx `client_max_body_size`). Image processing, when it comes (task 7 or later), must keep a pixel limit (sharp's `limitInputPixels`) against decompression bombs, even when the file fits.
- The SHA-256 of the file is computed during the same read and stored in `cms_media.checksum`, for integrity checks and finding duplicates.
- The storage key is `YYYY/MM/<id>-<name>.<ext>`. The name is NFC, lowercase, without control characters, limited to `a-z`, digits, `.`, `_` and `-`, and cut to 100 characters; the extension comes from the checked type. The original name, without control characters, is kept in `filename`.
- `created_by` is the actor's user. `width` and `height` stay `null` in phase 1 (R3).
- The file is written first, then the row; if the row fails, the file is removed.

### Storage driver

- `StorageDriver` in `@coreleaf/core`: `put(key, stream)`, `get(key)`, `delete(key)`, `exists(key)`. If the source fails during `put`, nothing is left under the key.
- `createLocalStorage({ root })` writes to a temporary file and renames it. Keys are relative, `/`-separated, without empty, `.` or `..` segments, and resolve inside `root`. The server uses `CMS_UPLOADS_DIR` (default `./data/uploads`).

### Access

- Uploading needs `media:upload` (author and above).
- Reading and listing need `content:edit` or `media:upload`, so a contributor can pick an existing image for a draft. Files will be public by URL, so restricting the list would protect nothing.
- Changing `alt` or deleting one's own media needs `media:upload`; media of others needs `media:edit_others` (editor and above).

## Consequences

- Deleting an image never breaks content silently. The common wish behind it, "change this image everywhere", needs a "replace the file, keep the id" operation (future work).
- The type check accepts any file whose first bytes match; it does not validate whole files. Processing with `sharp` in phase 2 will reject damaged images, and will strip EXIF metadata (including GPS).
- Serving files is the HTTP API's job (task 11): with `X-Content-Type-Options: nosniff`, and PDFs with a correct `Content-Disposition`.
- S3 (phase 2) implements the same interface. Video, audio and sanitized SVG need signatures and processing of their own.

## Amendment (2026-12-22, ADR 0058): settings that hold an image

A setting can hold a media item: the site's logo, a theme's image settings. Its use counts as a use of the file: the media service asks the settings for the keys that hold the item, and refuses the deletion as it does for content. The refusal lists them (`references.settings` in the conflict's details, `site.logo` or `theme.settings.<theme>.<name>`), and the admin links each to its screen. The settings are read before the deletion's transaction, which holds the database while it runs. No foreign key covers a setting, so a setting saved in that moment may name a file that is then deleted: the theme reads `nil` for it, as for a configuration imported from another site.
