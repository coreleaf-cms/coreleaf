import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  countMediaInOtherStorages,
  deleteMedia,
  deleteMediaOrphan,
  fillMediaSearchNames,
  getMedia,
  getMediaByIds,
  getMediaByVariantKey,
  insertMedia,
  insertMediaOrphan,
  listMedia,
  listMediaOrphans,
  listUnprocessedMedia,
  type MediaRecord,
  updateMediaAlt,
  updateMediaFile,
} from "./media.ts";
import { executorOf, sessionOf } from "./session.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "./testing.ts";
import { insertUser } from "./users.ts";
import { uuidv7 } from "./uuid.ts";

describe.each(testDialects())("media rows on %s", (dialect) => {
  let test: TestDatabase;
  const session = () => sessionOf(test.database);
  let author: string;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    author = uuidv7();
    await insertUser(session(), {
      id: author,
      name: "Ada",
      email: "ada@example.com",
      emailVerified: false,
      image: null,
      role: "author",
      mustChangePassword: false,
      createdAt: "2026-12-04T10:00:00.000Z",
      updatedAt: "2026-12-04T10:00:00.000Z",
    });
  });
  afterEach(async () => {
    await test.dispose();
  });

  let minute = 0;
  function media(overrides: Partial<MediaRecord> = {}): MediaRecord {
    const id = uuidv7();
    minute += 1;
    const at = `2026-12-04T10:${String(minute).padStart(2, "0")}:00.000Z`;
    return {
      id,
      storageKey: `2026/12/${id}-a.png`,
      filename: "a.png",
      mime: "image/png",
      size: 1234,
      width: null,
      height: null,
      alt: null,
      checksum: "ab".repeat(32),
      variants: null,
      variantsRecipe: null,
      storage: "local",
      createdBy: author,
      createdAt: at,
      updatedAt: at,
      ...overrides,
    };
  }

  it("reads several media items in one query, leaving out unknown and malformed ids", async () => {
    const one = media();
    const two = media();
    await insertMedia(session(), one);
    await insertMedia(session(), two);
    const found = await getMediaByIds(session(), [two.id, uuidv7(), one.id, "nope", two.id]);
    expect(found.map((m) => m.id).sort()).toEqual([one.id, two.id].sort());
    expect(found.find((m) => m.id === one.id)).toEqual(one);
    expect(await getMediaByIds(session(), [])).toEqual([]);
    expect(await getMediaByIds(session(), ["nope"])).toEqual([]);
  });

  it("inserts, reads, updates alt and deletes", async () => {
    const png = media();
    await insertMedia(session(), png);
    await expect(getMedia(session(), png.id)).resolves.toEqual(png);
    await expect(getMedia(session(), "nope")).resolves.toBeNull();
    expect(await updateMediaAlt(session(), png.id, "A cat", "2026-12-05T00:00:00.000Z")).toBe(true);
    expect(await getMedia(session(), png.id)).toMatchObject({
      alt: "A cat",
      updatedAt: "2026-12-05T00:00:00.000Z",
    });
    expect(await updateMediaAlt(session(), uuidv7(), "x", "2026-12-05T00:00:00.000Z")).toBe(false);
    expect(await deleteMedia(session(), png.id)).toBe("deleted");
    expect(await deleteMedia(session(), png.id)).toBe("missing");
    expect(await deleteMedia(session(), "nope")).toBe("missing");
  });

  it("lists newest first, filtered by type, family and creator", async () => {
    const png = media();
    const pdf = media({ mime: "application/pdf", filename: "a.pdf", createdBy: null });
    const webp = media({ mime: "image/webp" });
    for (const item of [png, pdf, webp]) await insertMedia(session(), item);
    const ids = (items: MediaRecord[]) => items.map((m) => m.id);
    const all = await listMedia(session());
    expect(all.total).toBe(3);
    expect(ids(all.items)).toEqual([webp.id, pdf.id, png.id]);
    expect(ids((await listMedia(session(), { mime: "image/" })).items)).toEqual([webp.id, png.id]);
    expect(ids((await listMedia(session(), { mime: "application/pdf" })).items)).toEqual([pdf.id]);
    const either = await listMedia(session(), { mime: "image/webp, application/pdf" });
    expect(ids(either.items)).toEqual([webp.id, pdf.id]);
    expect(either.total).toBe(2);
    expect((await listMedia(session(), { mime: "image_" })).total).toBe(0);
    expect((await listMedia(session(), { createdBy: author })).total).toBe(2);
    expect((await listMedia(session(), { createdBy: "nope" })).total).toBe(0);
    const page = await listMedia(session(), { limit: 1, offset: 1 });
    expect(page).toMatchObject({ total: 3 });
    expect(ids(page.items)).toEqual([pdf.id]);
  });

  it("finds media by part of the name, ignoring case and accents", async () => {
    const menu = media({ filename: "Menú de Otoño.PDF", mime: "application/pdf" });
    const logo = media({ filename: "logo_100%.png" });
    for (const item of [menu, logo]) await insertMedia(session(), item);
    const ids = async (search: string) =>
      (await listMedia(session(), { search })).items.map((m) => m.id);
    expect(await ids("MENU de otono")).toEqual([menu.id]);
    expect(await ids("100%")).toEqual([logo.id]);
    expect(await ids("_")).toEqual([logo.id]);
    expect(await ids("%")).toEqual([logo.id]);
    expect(await ids("  ")).toHaveLength(2);
  });

  it("fills the search names of older rows and counts media of other storages", async () => {
    const older = media({ filename: "Ñandú.png" });
    await insertMedia(session(), older);
    await insertMedia(session(), media({ storage: "s3:main" }));
    await insertMedia(session(), media({ storage: "s3:main" }));
    await insertMedia(session(), media({ storage: "s3:old" }));
    await executorOf(test.database).run("UPDATE cms_media SET filename_search = NULL", []);
    expect((await listMedia(session(), { search: "nandu" })).total).toBe(0);
    expect(await fillMediaSearchNames(session(), 2)).toBe(4);
    expect(await fillMediaSearchNames(session())).toBe(0);
    expect((await listMedia(session(), { search: "nandu" })).items.map((m) => m.id)).toEqual([
      older.id,
    ]);
    expect(await countMediaInOtherStorages(session(), "local")).toEqual([
      { storage: "s3:main", count: 2 },
      { storage: "s3:old", count: 1 },
    ]);
    expect(await countMediaInOtherStorages(session(), "s3:main")).toEqual([
      { storage: "local", count: 1 },
      { storage: "s3:old", count: 1 },
    ]);
  });

  it("lists unprocessed images of one storage and points rows to processed files", async () => {
    const jpeg = media({ mime: "image/jpeg" });
    const done = media({ width: 10, height: 10, variants: [], variantsRecipe: 2 });
    const withoutVariants = media({ mime: "image/jpeg", width: 2000, height: 1000 });
    const pdf = media({ mime: "application/pdf" });
    const remote = media({ storage: "s3:main" });
    for (const item of [jpeg, done, withoutVariants, pdf, remote]) {
      await insertMedia(session(), item);
    }
    const pending = (after?: string) =>
      listUnprocessedMedia(session(), {
        storage: "local",
        mimes: ["image/png", "image/jpeg"],
        recipe: 2,
        after: after ?? null,
      });
    // In id order; two ids of the same millisecond have no set order between them.
    const [first, second] = [jpeg.id, withoutVariants.id].sort();
    expect((await pending()).map((m) => m.id)).toEqual([first, second]);
    expect((await pending(first)).map((m) => m.id)).toEqual([second]);

    const update = {
      storageKey: `2026/12/${jpeg.id}-a-p.jpg`,
      size: 99,
      checksum: "cd".repeat(32),
      width: 4,
      height: 3,
      variants: [
        { width: 640, height: 480, key: `2026/12/${jpeg.id}-a-p-w640.jpg`, size: 900 },
        { width: 320, height: 240, key: `2026/12/${jpeg.id}-a-p-w320.jpg`, size: 300 },
      ],
      variantsRecipe: 2,
      updatedAt: "2026-12-06T00:00:00.000Z",
    };
    expect(await updateMediaFile(session(), jpeg.id, "other/key.jpg", update)).toBe(false);
    expect(await updateMediaFile(session(), jpeg.id, jpeg.storageKey, update)).toBe(true);
    // Read back narrowest first.
    expect(await getMedia(session(), jpeg.id)).toMatchObject({
      ...update,
      variants: [update.variants[1], update.variants[0]],
    });
    expect((await pending()).map((m) => m.id)).toEqual([withoutVariants.id]);
  });

  it("reads variants of the older shape with no recipe, and lists them for processing", async () => {
    const old = media({ width: 800, height: 600, mime: "image/jpeg" });
    const otherRecipe = media({ width: 800, height: 600, mime: "image/jpeg" });
    const current = media({ width: 800, height: 600, mime: "image/jpeg" });
    const variant = (item: MediaRecord) => ({
      width: 320,
      height: 240,
      key: `2026/12/${item.id}-a-w320.jpg`,
      size: 10,
    });
    await insertMedia(session(), { ...old, variants: [variant(old)], variantsRecipe: null });
    await insertMedia(session(), {
      ...otherRecipe,
      variants: [variant(otherRecipe)],
      variantsRecipe: 1,
    });
    await insertMedia(session(), { ...current, variants: [variant(current)], variantsRecipe: 2 });
    expect(await getMedia(session(), old.id)).toMatchObject({
      variants: [variant(old)],
      variantsRecipe: null,
    });
    expect((await getMedia(session(), otherRecipe.id))?.variantsRecipe).toBe(1);
    const pending = await listUnprocessedMedia(session(), {
      storage: "local",
      mimes: ["image/jpeg"],
      recipe: 2,
    });
    expect(pending.map((m) => m.id).sort()).toEqual([old.id, otherRecipe.id].sort());
  });

  it("finds a media item by a variant key its row records, whatever the extension", async () => {
    const photo = media({ storageKey: "2026/12/x_1-photo.jpg", mime: "image/jpeg" });
    const look = media({ storageKey: "2026/12/xa1-photo.jpg", mime: "image/jpeg" });
    await insertMedia(session(), {
      ...photo,
      width: 800,
      height: 600,
      variants: [{ width: 640, height: 480, key: "2026/12/x_1-photo-w640.webp", size: 5 }],
      variantsRecipe: 2,
    });
    // `_` in the key is no wildcard: this row must not match.
    await insertMedia(session(), {
      ...look,
      width: 800,
      height: 600,
      variants: [],
      variantsRecipe: 2,
    });
    expect((await getMediaByVariantKey(session(), "2026/12/x_1-photo-w640.webp"))?.id).toBe(
      photo.id,
    );
    expect(await getMediaByVariantKey(session(), "2026/12/x_1-photo-w320.webp")).toBeNull();
    expect(await getMediaByVariantKey(session(), "2026/12/xa1-photo-w640.webp")).toBeNull();
    expect(await getMediaByVariantKey(session(), "2026/12/x_1-photo.jpg")).toBeNull();
  });

  it("records files left in a storage until they are removed", async () => {
    const at = "2026-12-06T00:00:00.000Z";
    await insertMediaOrphan(session(), {
      storage: "local",
      storageKey: "2026/12/b.png",
      createdAt: at,
    });
    await insertMediaOrphan(session(), {
      storage: "local",
      storageKey: "2026/12/b.png",
      createdAt: at,
    });
    await insertMediaOrphan(session(), {
      storage: "s3:main",
      storageKey: "2026/12/c.png",
      createdAt: at,
    });
    expect(await listMediaOrphans(session(), "local")).toEqual(["2026/12/b.png"]);
    await deleteMediaOrphan(session(), "local", "2026/12/b.png");
    expect(await listMediaOrphans(session(), "local")).toEqual([]);
    expect(await listMediaOrphans(session(), "s3:main")).toEqual(["2026/12/c.png"]);
  });
});
