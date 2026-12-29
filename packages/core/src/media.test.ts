import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { insertUser, sessionOf, updateMediaFile, uuidv7 } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import {
  type CollectionInput,
  imageSources,
  type Role,
  type SingletonInput,
} from "@coreleaf/schema";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Actor,
  ANONYMOUS_ACTOR,
  ForbiddenError,
  SYSTEM_ACTOR,
  UnauthenticatedError,
  userActor,
} from "./access.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { NotFoundError, ValidationError } from "./errors.ts";
import { type ImageProcessor, VARIANT_RECIPE } from "./images.ts";
import {
  contentDisposition,
  createMediaService,
  MediaInUseError,
  type MediaService,
  PayloadTooLargeError,
  processedKey,
  storageName,
  type UploadInput,
  variantKey,
} from "./media.ts";
import { mediaSettingEffect, mediaSettingReferences } from "./media-settings.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createSettingsRegistry, createSettingsService } from "./settings.ts";
import { createSingletonsService } from "./singletons.ts";
import { createLocalStorage, type StorageDriver } from "./storage.ts";

const posts: CollectionInput = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [
    { name: "title", label: "Title", type: "text" },
    { name: "cover", label: "Cover", type: "media" },
    { name: "gallery", label: "Gallery", type: "media", multiple: true },
    {
      name: "slides",
      label: "Slides",
      type: "group",
      multiple: true,
      fields: [{ name: "image", label: "Image", type: "media" }],
    },
  ],
};
const site: SingletonInput = {
  slug: "site",
  label: "Site",
  fields: [{ name: "logo", label: "Logo", type: "media" }],
};

/** A valid 1×1 PNG, without metadata. */
const PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const PDF = new TextEncoder().encode("%PDF-1.7\n...");
const NOW = new Date("2026-12-04T12:00:00.000Z");

async function* chunked(bytes: Uint8Array, size: number): AsyncGenerator<Uint8Array> {
  for (let i = 0; i < bytes.byteLength; i += size) yield bytes.subarray(i, i + size);
}

describe.each(testDialects())("media on %s", (dialect) => {
  let test: TestDatabase;
  let root: string;
  let tempDir: string;
  let storage: StorageDriver;
  let media: MediaService;
  let entries: EntriesService;
  const logger = { warn: vi.fn() };
  const actors = {} as Record<Role, Actor>;
  const system = { actor: SYSTEM_ACTOR };

  async function boot(
    limits?: Parameters<typeof createMediaService>[0]["limits"],
    images?: ImageProcessor | null,
  ) {
    const registry = await createSchemaRegistry({
      database: test.database,
      collections: [posts],
      singletons: [site],
    });
    entries = createEntriesService({ database: test.database, registry });
    return {
      registry,
      media: createMediaService({
        database: test.database,
        tempDir,
        storage,
        registry,
        limits,
        images,
        logger,
        now: () => NOW,
      }),
    };
  }

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    root = mkdtempSync(join(tmpdir(), "cms-media-"));
    tempDir = join(mkdtempSync(join(tmpdir(), "cms-media-tmp-")), "tmp");
    storage = createLocalStorage({ root });
    logger.warn.mockClear();
    for (const role of ["admin", "editor", "author", "contributor"] as const) {
      const id = uuidv7();
      await insertUser(sessionOf(test.database), {
        id,
        name: role,
        email: `${role}@example.com`,
        emailVerified: false,
        image: null,
        mustChangePassword: false,
        role,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      });
      actors[role] = userActor(id, role);
    }
    ({ media } = await boot());
  });
  afterEach(async () => {
    await test.dispose();
    rmSync(root, { recursive: true, force: true });
    rmSync(dirname(tempDir), { recursive: true, force: true });
  });

  const png = (overrides: Partial<UploadInput> = {}): UploadInput => ({
    filename: "Café Logo.PNG",
    mime: "image/png",
    body: PNG,
    ...overrides,
  });
  const filesIn = () =>
    readdirSync(root, { recursive: true })
      .map(String)
      .filter((f) => f.includes("."));
  const tempFiles = () => (existsSync(tempDir) ? readdirSync(tempDir) : []);
  /**
   * What `serve` answered, its body read to the end: a file stream opens after
   * the call, so one left unread can fail once `afterEach` removed the folder.
   */
  const drained = async <T extends { body: AsyncIterable<Uint8Array> }>(served: Promise<T>) => {
    const result = await served;
    for await (const _ of result.body);
    return result;
  };

  it("uploads a file: key, checksum, size, creator and dimensions", async () => {
    const item = await media.upload(png({ alt: "  The logo " }), { actor: actors.author });
    expect(item).toMatchObject({
      filename: "Café Logo.PNG",
      mime: "image/png",
      size: PNG.byteLength,
      width: 1,
      height: 1,
      alt: "The logo",
      checksum: createHash("sha256").update(PNG).digest("hex"),
      createdBy: actors.author.type === "user" ? actors.author.id : null,
      createdAt: NOW.toISOString(),
    });
    expect(item.storageKey).toBe(`2026/12/${item.id}-cafe-logo.png`);
    await expect(media.get(item.id, { actor: actors.author })).resolves.toEqual(item);
    const { body } = await media.read(item.id, { actor: actors.author });
    const chunks: Uint8Array[] = [];
    for await (const chunk of body) chunks.push(chunk);
    expect(Buffer.concat(chunks)).toEqual(Buffer.from(PNG));
  });

  it("writes uploads through a private temporary folder and stores them with what it checked", async () => {
    const puts: Parameters<StorageDriver["put"]>[2][] = [];
    const recording: StorageDriver = {
      ...storage,
      put: (key, body, options) => {
        puts.push(options);
        return storage.put(key, body, options);
      },
    };
    const service = createMediaService({
      database: test.database,
      tempDir,
      storage: recording,
      registry: (await boot()).registry,
      now: () => NOW,
    });
    const pdf = await service.upload(
      { filename: "Menú.pdf", mime: "application/pdf", body: chunked(PDF, 3) },
      system,
    );
    expect(puts).toEqual([
      {
        size: PDF.byteLength,
        sha256: pdf.checksum,
        contentType: "application/pdf",
        contentDisposition: contentDisposition("attachment", "Menú.pdf"),
      },
    ]);
    expect(statSync(tempDir).mode & 0o777).toBe(0o700);
    expect(tempFiles()).toEqual([]);

    const failing: StorageDriver = { ...storage, put: async () => Promise.reject(new Error("s3")) };
    const broken = createMediaService({
      database: test.database,
      tempDir,
      storage: failing,
      registry: (await boot()).registry,
    });
    await expect(broken.upload(png(), system)).rejects.toThrow("s3");
    expect(tempFiles()).toEqual([]);
    expect((await media.list({}, system)).total).toBe(1);
  });

  it("checks the size while reading, whatever the client declared", async () => {
    ({ media } = await boot({ maxBytes: 10 }));
    await expect(
      media.upload(png({ body: chunked(PNG, 3) }), { actor: actors.author }),
    ).rejects.toBeInstanceOf(PayloadTooLargeError);
    let read = 0;
    async function* endless(): AsyncGenerator<Uint8Array> {
      yield PNG.subarray(0, 8);
      for (;;) {
        read += 1;
        yield new Uint8Array(4);
      }
    }
    await expect(media.upload(png({ body: endless() }), { actor: actors.author })).rejects.toThrow(
      /maximum of 10 bytes/,
    );
    expect(read).toBeLessThan(3);
    expect(filesIn()).toEqual([]);
    expect(tempFiles()).toEqual([]);
    expect((await media.list({}, system)).total).toBe(0);
  });

  it("refuses types outside the list and content that does not match the type", async () => {
    const author = { actor: actors.author };
    await expect(
      media.upload(png({ mime: "image/svg+xml", filename: "a.svg" }), author),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(media.upload(png({ mime: "image/jpeg" }), author)).rejects.toThrow(
      /not of type "image\/jpeg"/,
    );
    await expect(media.upload(png({ body: new Uint8Array(0) }), author)).rejects.toThrow(/empty/);
    await expect(media.upload(png({ body: PNG.subarray(0, 4) }), author)).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      media.upload({ filename: "a.pdf", mime: "Application/PDF", body: chunked(PDF, 2) }, author),
    ).resolves.toMatchObject({ mime: "application/pdf" });
    expect(filesIn()).toHaveLength(1);
    expect(tempFiles()).toEqual([]);

    ({ media } = await boot({ allowedMimeTypes: ["image/png"] }));
    await expect(
      media.upload({ filename: "a.pdf", mime: "application/pdf", body: PDF }, author),
    ).rejects.toThrow(/not accepted/);
    await expect(boot({ allowedMimeTypes: ["image/svg+xml"] })).rejects.toThrow(/not supported/);
  });

  it("recognizes every supported type by its first bytes", async () => {
    // Only the signature check: these samples are not decodable images.
    ({ media } = await boot(undefined, null));
    const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));
    const samples: [string, number[]][] = [
      ["image/jpeg", [0xff, 0xd8, 0xff, 0xe0, 0, 0]],
      ["image/gif", ascii("GIF89a....")],
      ["image/webp", [...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBPVP8 ")]],
      ["image/avif", [0, 0, 0, 0x1c, ...ascii("ftypmif1"), 0, 0, 0, 0, ...ascii("mif1avifmiaf")]],
    ];
    for (const [mime, sample] of samples) {
      await expect(
        media.upload(
          { filename: "x", mime, body: Uint8Array.from(sample) },
          { actor: actors.author },
        ),
      ).resolves.toMatchObject({ mime });
    }
    await expect(
      media.upload(
        {
          filename: "x",
          mime: "image/avif",
          body: Uint8Array.from([
            0,
            0,
            0,
            0x14,
            ...ascii("ftypheic"),
            0,
            0,
            0,
            0,
            ...ascii("mif1"),
          ]),
        },
        { actor: actors.author },
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("serves files by storage key: only keys of a media row, PDFs as attachments", async () => {
    const image = await media.upload(png(), { actor: actors.author });
    const served = await media.serve(image.storageKey);
    expect(served).toMatchObject({ media: { id: image.id }, disposition: "inline" });
    const chunks: Uint8Array[] = [];
    for await (const chunk of served.body) chunks.push(chunk);
    expect(Buffer.concat(chunks)).toEqual(Buffer.from(PNG));

    const pdf = await media.upload(
      png({ filename: "menu.pdf", mime: "application/pdf", body: PDF }),
      {
        actor: actors.author,
      },
    );
    expect((await drained(media.serve(pdf.storageKey))).disposition).toBe("attachment");
    const inline = (await boot({ pdfDisposition: "inline" })).media;
    expect((await drained(inline.serve(pdf.storageKey))).disposition).toBe("inline");

    // A file on disk without a row is never served.
    await storage.put("2026/12/stray.png", chunked(PNG, 4), {
      size: PNG.byteLength,
      sha256: createHash("sha256").update(PNG).digest("hex"),
      contentType: "image/png",
    });
    await expect(media.serve("2026/12/stray.png")).rejects.toBeInstanceOf(NotFoundError);
    await expect(media.serve("../etc/passwd")).rejects.toBeInstanceOf(NotFoundError);
    await storage.delete(image.storageKey);
    await expect(media.serve(image.storageKey)).rejects.toBeInstanceOf(NotFoundError);
    expect(() =>
      createMediaService({
        database: test.database,
        tempDir,
        storage,
        registry: undefined as never,
        limits: { pdfDisposition: "open" as never },
      }),
    ).toThrow(/pdfDisposition/);
  });

  it("names variants next to their original, with their own extension", () => {
    expect(variantKey("2026/12/a-photo.jpg", 640)).toBe("2026/12/a-photo-w640.jpg");
    expect(variantKey("2026/12/a-photo-p.jpg", 320, ".webp")).toBe("2026/12/a-photo-p-w320.webp");
  });

  it("sanitizes the name in the storage key", () => {
    expect(storageName("Ñandú\u0007 Über  Photo!!.JPEG", "jpg")).toBe("nandu-uber-photo.jpg");
    expect(storageName("../../etc/passwd", "png")).toBe("passwd.png");
    expect(storageName("....", "png")).toBe("file.png");
    expect(storageName("Résumé.pdf".normalize("NFD"), "pdf")).toBe("resume.pdf");
    const long = storageName(`${"a".repeat(300)}.png`, "png");
    expect(long).toHaveLength(100);
    expect(long.endsWith(".png")).toBe(true);
  });

  it("checks capabilities for every operation", async () => {
    const own = await media.upload(png(), { actor: actors.author });
    const others = await media.upload(png(), { actor: actors.editor });
    await expect(media.upload(png(), { actor: actors.contributor })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(media.upload(png(), { actor: ANONYMOUS_ACTOR })).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );
    // Contributors pick existing media for their drafts.
    expect((await media.list({}, { actor: actors.contributor })).total).toBe(2);
    await expect(media.get(own.id, { actor: actors.contributor })).resolves.toMatchObject({
      id: own.id,
    });
    await expect(media.list({}, { actor: ANONYMOUS_ACTOR })).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );
    await expect(media.get(own.id, { actor: ANONYMOUS_ACTOR })).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );

    await expect(media.updateAlt(own.id, "Mine", { actor: actors.author })).resolves.toMatchObject({
      alt: "Mine",
    });
    await expect(media.updateAlt(others.id, "x", { actor: actors.author })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      media.updateAlt(own.id, "x", { actor: actors.contributor }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(media.updateAlt(own.id, "", { actor: actors.editor })).resolves.toMatchObject({
      alt: null,
    });
    await expect(media.delete(others.id, { actor: actors.author })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await media.delete(own.id, { actor: actors.author });
    await media.delete(others.id, { actor: actors.admin });
    await expect(media.get(own.id, system)).rejects.toBeInstanceOf(NotFoundError);
    expect(filesIn()).toEqual([]);
  });

  it("filters the list by type and creator", async () => {
    await media.upload(png(), { actor: actors.author });
    await media.upload(
      { filename: "a.pdf", mime: "application/pdf", body: PDF },
      { actor: actors.editor },
    );
    expect((await media.list({ mime: "image/" }, system)).total).toBe(1);
    expect((await media.list({ mime: "application/pdf" }, system)).total).toBe(1);
    const author = actors.author.type === "user" ? actors.author.id : "";
    expect((await media.list({ createdBy: author }, system)).total).toBe(1);
    await expect(media.list({ limit: 0 }, system)).rejects.toBeInstanceOf(ValidationError);
  });

  it("refuses to delete the site's logo, an image only, and notes an id the library lacks", async () => {
    const registry = createSettingsRegistry();
    const settings = createSettingsService({
      database: test.database,
      settings: registry,
      env: {},
      effectOf: (key) => mediaSettingEffect(test.database, registry, key),
    });
    const guarded = createMediaService({
      database: test.database,
      tempDir,
      storage,
      registry: (await boot()).registry,
      now: () => NOW,
      settingReferences: (id) => mediaSettingReferences(registry, settings.value, id),
    });
    const logo = await guarded.upload(png(), system);
    const result = await settings.update({ "site.logo": logo.id }, system);
    expect(result.notices).toEqual([]);

    const error = await guarded.delete(logo.id, system).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MediaInUseError);
    expect((error as MediaInUseError).message).toBe(
      "The media item is in use by the setting site.logo.",
    );
    expect((error as MediaInUseError).references.settings).toEqual(["site.logo"]);

    const document = await guarded.upload(
      { filename: "menu.pdf", mime: "application/pdf", body: chunked(PDF, 3) },
      system,
    );
    await expect(settings.update({ "site.logo": document.id }, system)).rejects.toThrow(
      "Choose an image",
    );

    // A configuration imported from another site may name a file this one lacks.
    const missing = uuidv7();
    const imported = await settings.update({ "site.logo": missing }, system);
    expect(imported.notices).toEqual([
      `site.logo: the media item ${missing} is not in this site's library; the theme shows nothing for it until another is chosen`,
    ]);
    expect(await settings.value("site.logo")).toBe(missing);
    await guarded.delete(logo.id, system);
  });

  it("refuses to delete media in use, telling trashed entries apart", async () => {
    const cover = await media.upload(png(), system);
    const shared = await media.upload(png(), system);
    const slide = await media.upload(png(), system);
    const logo = await media.upload(png(), system);
    const a = await entries.create(
      "posts",
      { values: { title: "A", cover: cover.id, gallery: [shared.id] } },
      system,
    );
    const b = await entries.create(
      "posts",
      { values: { title: "B", gallery: [shared.id] } },
      system,
    );
    await entries.create(
      "posts",
      { values: { title: "C", slides: [{ image: slide.id }] } },
      system,
    );
    const singletons = createSingletonsService({
      database: test.database,
      registry: (await boot()).registry,
    });
    await singletons.update("site", { values: { logo: logo.id } }, system);

    await expect(media.delete(cover.id, system)).rejects.toThrow(
      "The media item is in use by 1 entry.",
    );
    await entries.trash("posts", b.id, system);
    const error = await media.delete(shared.id, system).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MediaInUseError);
    expect((error as MediaInUseError).code).toBe("conflict");
    expect((error as MediaInUseError).message).toBe(
      "The media item is in use by 2 entries, 1 in the trash. Emptying the trash removes the trashed references.",
    );
    expect((error as MediaInUseError).references.entries).toEqual(
      expect.arrayContaining([
        { id: a.id, collection: "posts", trashed: false },
        { id: b.id, collection: "posts", trashed: true },
      ]),
    );
    await expect(media.delete(slide.id, system)).rejects.toThrow(/in use by 1 entry/);
    await expect(media.delete(logo.id, system)).rejects.toThrow(
      "The media item is in use by the singleton site.",
    );

    await entries.update("posts", a.id, { values: { cover: null } }, system);
    await media.delete(cover.id, system);
    await expect(media.get(cover.id, system)).rejects.toBeInstanceOf(NotFoundError);
    expect(await storage.exists(cover.storageKey)).toBe(false);
    expect(await storage.exists(shared.storageKey)).toBe(true);
  });

  it("is refused by the database for references the registry no longer serves", async () => {
    const cover = await media.upload(png(), system);
    await entries.create("posts", { values: { title: "A", cover: cover.id } }, system);
    const blind = createMediaService({
      database: test.database,
      tempDir,
      storage,
      registry: await createSchemaRegistry({ database: test.database, singletons: [site] }),
      logger,
    });
    await expect(blind.delete(cover.id, system)).rejects.toThrow(/no longer defined/);
    await expect(media.get(cover.id, system)).resolves.toMatchObject({ id: cover.id });
    expect(await storage.exists(cover.storageKey)).toBe(true);
  });

  it("keeps the row deleted when the file cannot be removed", async () => {
    const item = await media.upload(png(), system);
    const failing: StorageDriver = {
      ...storage,
      delete: async () => Promise.reject(new Error("disk")),
    };
    const service = createMediaService({
      database: test.database,
      tempDir,
      storage: failing,
      registry: (await boot()).registry,
      logger,
    });
    await service.delete(item.id, system);
    await expect(media.get(item.id, system)).rejects.toBeInstanceOf(NotFoundError);
    expect(logger.warn).toHaveBeenCalledWith(
      "Could not remove the file of deleted media",
      expect.objectContaining({ key: item.storageKey }),
    );
  });

  it("records the storage of each file and serves only those of the configured one", async () => {
    const local = await media.upload(png(), system);
    expect(local.storage).toBe("local");
    const elsewhere: StorageDriver = { ...storage, id: "s3:main" };
    const moved = createMediaService({
      database: test.database,
      tempDir,
      storage: elsewhere,
      registry: (await boot()).registry,
      logger,
    });
    const remote = await moved.upload(png({ filename: "remote.png" }), system);
    expect(remote.storage).toBe("s3:main");

    await expect(media.serve(remote.storageKey)).rejects.toBeInstanceOf(NotFoundError);
    await expect(media.read(remote.id, system)).rejects.toBeInstanceOf(NotFoundError);
    await expect(moved.serve(local.storageKey)).rejects.toBeInstanceOf(NotFoundError);
    await expect(drained(media.serve(local.storageKey))).resolves.toMatchObject({
      media: { id: local.id },
    });

    await media.delete(remote.id, system);
    expect(await storage.exists(remote.storageKey)).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      "The file of deleted media stays in a storage that is not configured",
      expect.objectContaining({ storage: "s3:main" }),
    );
  });

  it("gives the storage's public URL for its files, /media/ otherwise", async () => {
    const item = await media.upload(png(), system);
    expect(media.urlOf(item)).toBe(`/media/${item.storageKey}`);
    const cdn: StorageDriver = {
      ...storage,
      publicUrl: (key) => `https://cdn.example.org/${key}`,
    };
    const served = createMediaService({
      database: test.database,
      tempDir,
      storage: cdn,
      registry: (await boot()).registry,
    });
    expect(served.urlOf(item)).toBe(`https://cdn.example.org/${item.storageKey}`);
    expect(served.urlOf({ ...item, storage: "s3:old" })).toBe(`/media/${item.storageKey}`);
  });

  it("finds media by part of the name", async () => {
    await media.upload(png({ filename: "Logotipo Año Nuevo.png" }), system);
    await media.upload(png({ filename: "other.png" }), system);
    const found = await media.list({ search: "ano NUEVO" }, system);
    expect(found.items.map((item) => item.filename)).toEqual(["Logotipo Año Nuevo.png"]);
  });

  describe("image processing", () => {
    const photo = () =>
      sharp({ create: { width: 30, height: 20, channels: 3, background: "teal" } })
        .jpeg()
        .withExif({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "40/1 25/1 0/1" } })
        .withIccProfile("p3")
        .toBuffer();
    async function stored(item: { id: string }) {
      const { body } = await media.read(item.id, system);
      const parts: Uint8Array[] = [];
      for await (const chunk of body) parts.push(chunk);
      return Buffer.concat(parts);
    }
    const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

    it("stores photos without GPS, with the size and checksum of the stored file", async () => {
      const original = await photo();
      const item = await media.upload(
        { filename: "photo.jpg", mime: "image/jpeg", body: chunked(original, 100) },
        system,
      );
      const bytes = await stored(item);
      expect((await sharp(bytes).metadata()).exif).toBeUndefined();
      expect((await sharp(bytes).metadata()).icc).toBeDefined();
      expect(item).toMatchObject({ width: 30, height: 20, size: bytes.byteLength });
      expect(item.checksum).toBe(sha(bytes));
      expect(item.checksum).not.toBe(sha(original));
      expect(tempFiles()).toEqual([]);
      expect(await media.status()).toMatchObject({ storage: "local", processing: "available" });
    });

    it("stores a clean image byte for byte", async () => {
      const item = await media.upload(png(), system);
      expect(Buffer.compare(await stored(item), Buffer.from(PNG))).toBe(0);
      expect(item.checksum).toBe(sha(PNG));
    });

    it("refuses damaged images and leaves nothing behind", async () => {
      const jpeg = await sharp({
        create: { width: 64, height: 64, channels: 3, background: "teal" },
      })
        .jpeg()
        .toBuffer();
      await expect(
        media.upload(
          {
            filename: "broken.jpg",
            mime: "image/jpeg",
            body: jpeg.subarray(0, jpeg.byteLength / 2),
          },
          system,
        ),
      ).rejects.toThrow(/damaged/);
      expect(filesIn()).toEqual([]);
      expect(tempFiles()).toEqual([]);
      expect((await media.list({}, system)).total).toBe(0);
    });

    it("works without sharp: no dimensions, the file as uploaded", async () => {
      ({ media } = await boot(undefined, null));
      const original = await photo();
      const item = await media.upload(
        { filename: "photo.jpg", mime: "image/jpeg", body: original },
        system,
      );
      expect(item).toMatchObject({ width: null, height: null, checksum: sha(original) });
      expect(Buffer.compare(await stored(item), original)).toBe(0);
      expect(await media.status()).toEqual({
        storage: "local",
        processing: "unavailable",
        otherStorages: [],
      });
    });

    it("processes media uploaded without sharp, moving those it re-encodes", async () => {
      const unprocessed = (await boot(undefined, null)).media;
      const photoItem = await unprocessed.upload(
        { filename: "photo.jpg", mime: "image/jpeg", body: await photo() },
        system,
      );
      const clean = await unprocessed.upload(png(), system);
      const pdf = await unprocessed.upload(
        { filename: "a.pdf", mime: "application/pdf", body: PDF },
        system,
      );
      const broken = await unprocessed.upload(
        {
          filename: "broken.jpg",
          mime: "image/jpeg",
          body: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1]),
        },
        system,
      );

      await expect(unprocessed.process(system)).rejects.toThrow(/unavailable/);
      await expect(media.process({ actor: actors.author })).rejects.toBeInstanceOf(ForbiddenError);

      const report = await media.process(system);
      expect(report.processed).toBe(2);
      expect(report.failed).toEqual([
        { id: broken.id, filename: "broken.jpg", reason: expect.stringMatching(/damaged/) },
      ]);
      expect(report.moved).toEqual([
        { id: photoItem.id, from: photoItem.storageKey, to: processedKey(photoItem.storageKey) },
      ]);
      expect(report.orphans).toEqual({ removed: 0, left: [] });

      const moved = await media.get(photoItem.id, system);
      expect(moved).toMatchObject({ width: 30, height: 20 });
      expect(moved.storageKey).toBe(photoItem.storageKey.replace(/\.jpg$/, "-p.jpg"));
      expect(await storage.exists(photoItem.storageKey)).toBe(false);
      const bytes = await stored(moved);
      expect((await sharp(bytes).metadata()).exif).toBeUndefined();
      expect(moved.checksum).toBe(sha(bytes));
      expect(await media.get(clean.id, system)).toMatchObject({
        storageKey: clean.storageKey,
        width: 1,
        height: 1,
      });
      expect(await media.get(pdf.id, system)).toMatchObject({ width: null });
      expect(tempFiles()).toEqual([]);

      const again = await media.process(system);
      expect(again).toMatchObject({ processed: 0, moved: [] });
      expect(again.failed.map((item) => item.id)).toEqual([broken.id]);
    });

    /** A JPEG of `width`×`height`: red on the left half, blue on the right. */
    const halves = (width: number, height: number, orientation?: number) => {
      const half = Math.floor(width / 2);
      const image = sharp({
        create: { width, height, channels: 3, background: { r: 0, g: 0, b: 255 } },
      }).composite([
        {
          input: {
            create: { width: half, height, channels: 3, background: { r: 255, g: 0, b: 0 } },
          },
          left: 0,
          top: 0,
        },
      ]);
      const jpeg = image.jpeg({ quality: 95 });
      return (orientation === undefined ? jpeg : jpeg.withMetadata({ orientation })).toBuffer();
    };
    const pixel = async (bytes: Uint8Array, left: number, top: number) => {
      const { data } = await sharp(bytes)
        .extract({ left, top, width: 1, height: 1 })
        .raw()
        .toBuffer({ resolveWithObject: true });
      return { r: data[0] ?? 0, g: data[1] ?? 0, b: data[2] ?? 0 };
    };
    async function file(key: string) {
      const { body } = await media.serve(key);
      const parts: Uint8Array[] = [];
      for await (const chunk of body) parts.push(chunk);
      return Buffer.concat(parts);
    }

    it("makes WebP variants of the fixed widths narrower than the image, serves and deletes them", async () => {
      const item = await media.upload(
        { filename: "wide.jpg", mime: "image/jpeg", body: await halves(2000, 1000) },
        system,
      );
      // 1,920 px is also min(2,000, 1,920): the variant at the image's own width.
      expect(item.variants).toEqual(
        [320, 640, 960, 1280, 1920].map((width) => ({
          width,
          height: width / 2,
          key: variantKey(item.storageKey, width, ".webp"),
          size: expect.any(Number),
          mime: "image/webp",
        })),
      );
      expect(item.variantsRecipe).toBe(VARIANT_RECIPE);
      for (const variant of item.variants ?? []) {
        const bytes = await file(variant.key);
        expect(bytes.byteLength).toBe(variant.size);
        const served = await drained(media.serve(variant.key));
        expect(served).toMatchObject({ size: variant.size, mime: "image/webp" });
        expect(await sharp(bytes).metadata()).toMatchObject({
          width: variant.width,
          height: variant.height,
          format: "webp",
        });
      }
      expect((await drained(media.serve(item.storageKey))).mime).toBe("image/jpeg");
      // The 2,000 px original is wider than the widest variant: never a candidate.
      expect(media.publicOf(item).variants.map((v) => v.url)).toEqual(
        [320, 640, 960, 1280, 1920].map((w) => `/media/${variantKey(item.storageKey, w, ".webp")}`),
      );
      expect(tempFiles()).toEqual([]);

      // Only recorded variant keys are served: an invented one is nobody's.
      await expect(media.serve(variantKey(item.storageKey, 800, ".webp"))).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(media.serve(variantKey(item.storageKey, 320))).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(media.serve(variantKey(item.storageKey, 99999, ".webp"))).rejects.toBeInstanceOf(
        NotFoundError,
      );

      await media.delete(item.id, system);
      expect(filesIn()).toEqual([]);
    });

    it("applies the EXIF orientation before resizing", async () => {
      // Stored 2000×1000 with orientation 6: the browser shows it 1000×2000,
      // the left (red) half on top.
      const item = await media.upload(
        { filename: "phone.jpg", mime: "image/jpeg", body: await halves(2000, 1000, 6) },
        system,
      );
      expect(item).toMatchObject({ width: 1000, height: 2000 });
      expect(item.variants?.map((v) => [v.width, v.height])).toEqual([
        [320, 640],
        [640, 1280],
        [960, 1920],
        [1000, 2000],
      ]);
      const small = await file(variantKey(item.storageKey, 320, ".webp"));
      expect((await sharp(small).metadata()).orientation ?? 1).toBe(1);
      const top = await pixel(small, 160, 20);
      const bottom = await pixel(small, 160, 620);
      expect(top.r).toBeGreaterThan(200);
      expect(top.b).toBeLessThan(60);
      expect(bottom.b).toBeGreaterThan(200);
      expect(bottom.r).toBeLessThan(60);
    });

    it("reports each file's key before writing it, the original first, for the content pack's loader", async () => {
      const keys: { key: string; existed: boolean }[] = [];
      const item = await media.upload(
        { filename: "wide.jpg", mime: "image/jpeg", body: await halves(1000, 500) },
        {
          ...system,
          beforeWrite: async (key) => {
            keys.push({ key, existed: await storage.exists(key) });
          },
        },
      );
      expect(keys).toEqual([
        { key: item.storageKey, existed: false },
        ...(item.variants ?? []).map((variant) => ({ key: variant.key, existed: false })),
      ]);
      expect(item.variants?.length).toBeGreaterThan(1);
    });

    it("writes nothing when reporting a key fails", async () => {
      await expect(
        media.upload(
          { filename: "wide.jpg", mime: "image/jpeg", body: await halves(1000, 500) },
          {
            ...system,
            beforeWrite: async () => {
              throw new Error("the log is gone");
            },
          },
        ),
      ).rejects.toThrow("the log is gone");
      expect((await media.list({}, system)).total).toBe(0);
      expect(
        readdirSync(root, { recursive: true }).filter((name) => String(name).includes("wide")),
      ).toEqual([]);
    });

    it("makes one variant at a small image's own width, none of animated images nor of PDFs", async () => {
      const small = await media.upload(
        { filename: "small.jpg", mime: "image/jpeg", body: await halves(200, 100) },
        system,
      );
      expect(small.variants?.map((v) => [v.width, v.mime])).toEqual([[200, "image/webp"]]);
      expect(imageSources(media.publicOf(small))).toEqual({
        src: `/media/${variantKey(small.storageKey, 200, ".webp")}`,
        srcset: `/media/${variantKey(small.storageKey, 200, ".webp")} 200w`,
      });
      const frames = await Promise.all(
        ["red", "blue"].map((background) =>
          sharp({ create: { width: 800, height: 400, channels: 4, background } })
            .png()
            .toBuffer(),
        ),
      );
      const gif = await sharp(frames, { join: { animated: true } })
        .gif({ delay: [100, 100] })
        .toBuffer();
      const animated = await media.upload(
        { filename: "anim.gif", mime: "image/gif", body: gif },
        system,
      );
      expect(animated.variants).toEqual([]);
      expect(media.publicOf(animated).variants).toEqual([]);
      const pdf = await media.upload(
        { filename: "a.pdf", mime: "application/pdf", body: PDF },
        system,
      );
      expect(pdf.variants).toEqual([]);
    });

    it("lists the original in the variant's place when it is lighter than its own-width variant", async () => {
      // Coarse JPEG of noisy pixels: its WebP at the same width is heavier.
      const pixels = Buffer.from(
        Array.from({ length: 1000 * 500 * 3 }, () => Math.floor(Math.random() * 256)),
      );
      const body = await sharp(pixels, { raw: { width: 1000, height: 500, channels: 3 } })
        .jpeg({ quality: 1 })
        .toBuffer();
      const item = await media.upload({ filename: "noise.jpg", mime: "image/jpeg", body }, system);
      expect(item.variants?.map((v) => v.width)).toEqual([320, 640, 960]);
      const candidates = media.publicOf(item).variants;
      expect(candidates.at(-1)).toEqual({
        width: 1000,
        height: 500,
        url: `/media/${item.storageKey}`,
      });
    });

    it("regenerates variants of the older recipe once, and reads them until then", async () => {
      const item = await media.upload(
        { filename: "wide.jpg", mime: "image/jpeg", body: await halves(1000, 500) },
        system,
      );
      // As an older release left it: one JPEG variant, no recipe.
      const oldKey = variantKey(item.storageKey, 320);
      const oldBytes = await sharp(await halves(1000, 500))
        .resize({ width: 320 })
        .jpeg()
        .toBuffer();
      await storage.put(oldKey, chunked(oldBytes, 1000), {
        size: oldBytes.byteLength,
        sha256: createHash("sha256").update(oldBytes).digest("hex"),
        contentType: "image/jpeg",
      });
      for (const variant of item.variants ?? []) await storage.delete(variant.key);
      await updateMediaFile(sessionOf(test.database), item.id, item.storageKey, {
        storageKey: item.storageKey,
        size: item.size,
        checksum: item.checksum ?? "",
        width: item.width,
        height: item.height,
        variants: [{ width: 320, height: 160, key: oldKey, size: oldBytes.byteLength }],
        variantsRecipe: null,
        updatedAt: NOW.toISOString(),
      });
      const old = await media.get(item.id, system);
      expect(old.variantsRecipe).toBeNull();
      // Its rule until regenerated: the original after the variants, up to 2,560 px.
      expect(media.publicOf(old).variants.map((v) => v.url)).toEqual([
        `/media/${oldKey}`,
        `/media/${item.storageKey}`,
      ]);
      expect((await drained(media.serve(oldKey))).mime).toBe("image/jpeg");

      expect(await media.process(system)).toMatchObject({ processed: 1, variants: 4, failed: [] });
      const regenerated = await media.get(item.id, system);
      expect(regenerated.variantsRecipe).toBe(VARIANT_RECIPE);
      expect(regenerated.variants?.every((v) => v.mime === "image/webp")).toBe(true);
      expect(await storage.exists(oldKey)).toBe(false);
      // Running it again does nothing more.
      expect(await media.process(system)).toMatchObject({ processed: 0, variants: 0 });
    });

    it("without sharp, records no variants yet; process makes them", async () => {
      const unprocessed = (await boot(undefined, null)).media;
      const item = await unprocessed.upload(
        { filename: "wide.jpg", mime: "image/jpeg", body: await halves(1000, 500) },
        system,
      );
      expect(item.variants).toBeNull();
      expect(unprocessed.publicOf(item).variants).toEqual([]);
      const report = await media.process(system);
      expect(report).toMatchObject({ processed: 1, moved: [], variants: 4, failed: [] });
      const done = await media.get(item.id, system);
      expect(done.variants?.map((v) => v.width)).toEqual([320, 640, 960, 1000]);
      expect(await media.process(system)).toMatchObject({ processed: 0, variants: 0 });
    });

    it("regenerates the variants of an original it re-encodes, and orphans the old ones", async () => {
      const item = await media.upload(
        { filename: "wide.jpg", mime: "image/jpeg", body: await halves(1000, 500) },
        system,
      );
      const old = (item.variants ?? []).map((v) => v.key);
      expect(old).toHaveLength(4);
      // The stored file gets metadata back and the row forgets its dimensions,
      // as if it had never been processed: process re-encodes it to a new key.
      const withExif = await sharp(await halves(1000, 500))
        .jpeg()
        .withExif({ IFD0: { Make: "Phone" } })
        .toBuffer();
      await storage.put(item.storageKey, chunked(withExif, 1000), {
        size: withExif.byteLength,
        sha256: createHash("sha256").update(withExif).digest("hex"),
        contentType: "image/jpeg",
      });
      await updateMediaFile(sessionOf(test.database), item.id, item.storageKey, {
        storageKey: item.storageKey,
        size: withExif.byteLength,
        checksum: createHash("sha256").update(withExif).digest("hex"),
        width: null,
        height: null,
        variants: item.variants,
        variantsRecipe: item.variantsRecipe,
        updatedAt: NOW.toISOString(),
      });
      const stuck = createMediaService({
        database: test.database,
        tempDir,
        storage: { ...storage, delete: async () => Promise.reject(new Error("disk")) },
        registry: (await boot()).registry,
        logger,
      });
      const report = await stuck.process(system);
      const moved = await media.get(item.id, system);
      expect(report.moved).toEqual([
        { id: item.id, from: item.storageKey, to: processedKey(item.storageKey) },
      ]);
      expect(moved.variants?.map((v) => v.key)).toEqual(
        [320, 640, 960, 1000].map((w) => variantKey(processedKey(item.storageKey), w, ".webp")),
      );
      // The old original and its old variants could not be removed: orphans.
      const second = await media.process(system);
      expect(second.orphans.removed).toBe(5);
      for (const key of [item.storageKey, ...old]) expect(await storage.exists(key)).toBe(false);
      await expect(media.serve(old[0] ?? "")).rejects.toBeInstanceOf(NotFoundError);
    });

    it("records old files it cannot remove and removes them on the next run", async () => {
      const unprocessed = (await boot(undefined, null)).media;
      const item = await unprocessed.upload(
        { filename: "photo.jpg", mime: "image/jpeg", body: await photo() },
        system,
      );
      const stuck = createMediaService({
        database: test.database,
        tempDir,
        storage: { ...storage, delete: async () => Promise.reject(new Error("disk")) },
        registry: (await boot()).registry,
        logger,
      });
      const first = await stuck.process(system);
      expect(first.moved).toHaveLength(1);
      expect(first.orphans).toEqual({ removed: 0, left: [item.storageKey] });
      expect(await storage.exists(item.storageKey)).toBe(true);

      const second = await media.process(system);
      expect(second.orphans).toEqual({ removed: 1, left: [] });
      expect(await storage.exists(item.storageKey)).toBe(false);
      expect((await media.process(system)).orphans).toEqual({ removed: 0, left: [] });
    });
  });
});
