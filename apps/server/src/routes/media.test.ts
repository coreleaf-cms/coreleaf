import { contentDisposition } from "@coreleaf/core";
import { describe, expect, it } from "vitest";
import {
  anonymous,
  bootTestServer,
  type Client,
  errorOf,
  signInAdmin,
  signInAs,
  solidPng,
} from "../test-helpers.ts";

/** A valid 1×1 PNG, without metadata. */
const PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const PDF = new TextEncoder().encode("%PDF-1.7\n...");

type MediaItem = {
  id: string;
  url: string;
  filename: string;
  mime: string;
  size: number;
  alt: string | null;
  storage: string;
  variants: { width: number; height: number; url: string }[];
  createdBy: { id: string; name: string } | null;
};

const upload = (client: Client, bytes: Uint8Array, type: string, query: string) =>
  client.request<MediaItem>("POST", `/api/media?${query}`, bytes, { "content-type": type });

describe("media routes", () => {
  it("uploads the raw body and serves the file with its security headers", async () => {
    const server = await bootTestServer();
    const author = await signInAs(server, "author");
    const res = await upload(author, PNG, "image/png", "filename=Caf%C3%A9%20Logo.PNG&alt=Logo");
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      mime: "image/png",
      size: PNG.byteLength,
      alt: "Logo",
      createdBy: { id: author.userId },
    });
    expect(res.body.url).toMatch(/^\/media\/\d{4}\/\d{2}\/.+-cafe-logo\.png$/);

    const file = await server.app.request(res.body.url);
    expect(file.status).toBe(200);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(PNG);
    expect(Object.fromEntries(file.headers)).toMatchObject({
      "content-type": "image/png",
      "content-length": String(PNG.byteLength),
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "public, max-age=31536000, immutable",
      "content-disposition": contentDisposition("inline", res.body.filename),
    });
  });

  it("returns the variants of an image and serves only their recorded keys", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const res = await upload(admin, solidPng(700, 350), "image/png", "filename=wide.png");
    expect(res.status).toBe(201);
    const variants = res.body.variants;
    // Two narrower widths and the image's own, all WebP (ADR 0023, amended).
    expect(variants.map((v) => [v.width, v.height])).toEqual([
      [320, 160],
      [640, 320],
      [700, 350],
    ]);
    for (const variant of variants) {
      expect(variant.url).toBe(res.body.url.replace(/\.png$/, `-w${variant.width}.webp`));
      const file = await server.app.request(variant.url);
      expect(file.status).toBe(200);
      const bytes = new Uint8Array(await file.arrayBuffer());
      expect(file.headers.get("content-length")).toBe(String(bytes.byteLength));
      expect(file.headers.get("content-type")).toBe("image/webp");
      expect(file.headers.get("content-disposition")).toMatch(/^inline; filename="wide.webp"/);
    }
    expect(res.body).not.toHaveProperty("variantsRecipe");
    // A variant key the row does not record answers 404, as any other key.
    for (const invented of ["-w960.webp", "-w320.png"]) {
      const answer = await server.app.request(res.body.url.replace(/\.png$/, invented));
      expect(answer.status).toBe(404);
    }
  });

  it("serves PDFs as attachments and unknown keys as 404 without caching", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const pdf = await upload(admin, PDF, "application/pdf", "filename=Menú.pdf");
    const file = await server.app.request(pdf.body.url);
    expect(file.headers.get("content-disposition")).toBe(
      `attachment; filename="Menu.pdf"; filename*=UTF-8''Men%C3%BA.pdf`,
    );
    await file.arrayBuffer();
    // `..` segments are resolved by URL parsing; encoded slashes reach the lookup and miss.
    for (const path of [
      "/media/2026/12/nope.png",
      "/media/a%2F..%2F..%2Fpackage.json",
      "/media/",
    ]) {
      const missing = await server.app.request(path);
      expect(missing.status).toBe(404);
      expect(missing.headers.get("x-content-type-options")).toBe("nosniff");
      expect(missing.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
      expect(missing.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("refuses uploads without a type, with the wrong content, or from another origin", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const untyped = await admin.request("POST", "/api/media?filename=a.png", PNG, {
      "content-type": "",
    });
    expect(untyped.status).toBe(400);
    const lying = await upload(admin, PDF, "image/png", "filename=a.png");
    expect(lying.status).toBe(400);
    expect(errorOf(lying).code).toBe("validation");
    expect((await upload(admin, PNG, "image/png", "alt=x")).status).toBe(400);
    const foreign = await admin.request("POST", "/api/media?filename=a.png", PNG, {
      "content-type": "image/png",
      origin: "https://evil.example",
    });
    expect(foreign.status).toBe(403);
    expect((await upload(anonymous(server), PNG, "image/png", "filename=a.png")).status).toBe(401);
  });

  it("refuses a body above the hard limit, and shows the limit with the settings", async () => {
    const server = await bootTestServer({ CMS_MAX_UPLOAD_BYTES: "100" });
    const admin = await signInAdmin(server);
    // The declared length is enough: the body limit answers before reading it.
    const declared = await admin.request("POST", "/api/media?filename=a.png", PNG, {
      "content-type": "image/png",
      "content-length": "101",
    });
    expect(declared.status).toBe(413);
    expect(errorOf(declared)).toMatchObject({
      code: "payload_too_large",
      details: { maxBytes: 100 },
    });
    expect((await upload(admin, PNG, "image/png", "filename=a.png")).status).toBe(201);
    const settings = await admin.get<{ limits: { maxUploadBytes: number } }>("/api/settings");
    expect(settings.body.limits).toEqual({ maxUploadBytes: 100 });
  });

  it("lists, changes and deletes media, refusing media in use", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const { body: image } = await upload(admin, PNG, "image/png", "filename=a.png");
    const { body: spare } = await upload(admin, PNG, "image/png", "filename=b.png");

    const page = await admin.get<{ items: MediaItem[]; total: number }>("/api/media?mime=image/");
    expect(page.body.total).toBe(2);
    expect(page.body.items[0]?.storage).toBe("local");
    const named = await admin.get<{ items: MediaItem[] }>("/api/media?q=B.PNG");
    expect(named.body.items.map((item) => item.id)).toEqual([spare.id]);
    const contributor = await signInAs(server, "contributor");
    expect((await contributor.get("/api/media")).status).toBe(200);
    expect((await anonymous(server).get("/api/media")).status).toBe(401);

    const alt = await admin.patch<MediaItem>(`/api/media/${image.id}`, { alt: "A cat" });
    expect(alt.body.alt).toBe("A cat");

    await admin.post("/api/collections/posts/entries", {
      values: { title: "Cats", featuredImage: image.id },
    });
    const refused = await admin.delete(`/api/media/${image.id}`);
    expect(refused.status).toBe(409);
    expect(errorOf(refused).details).toMatchObject({
      references: {
        entries: [{ collection: "posts", title: "Cats", status: "draft", trashed: false }],
        singletons: [],
      },
    });

    expect((await admin.delete(`/api/media/${spare.id}`)).status).toBe(204);
    expect((await admin.get(`/api/media/${spare.id}`)).status).toBe(404);
    expect((await server.app.request(spare.url)).status).toBe(404);
  });
});

describe("contentDisposition", () => {
  it("gives an ASCII fallback and the UTF-8 name", () => {
    expect(contentDisposition("attachment", 'Menú "2026".pdf')).toBe(
      `attachment; filename="Menu _2026_.pdf"; filename*=UTF-8''Men%C3%BA%20%222026%22.pdf`,
    );
  });

  it("names only the references the user can see", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const author = await signInAs(server, "author");
    const { body: image } = await upload(author, PNG, "image/png", "filename=mine.png");
    await admin.post("/api/collections/posts/entries", {
      values: { title: "Private draft", featuredImage: image.id },
    });
    const refused = await author.delete(`/api/media/${image.id}`);
    expect(refused.status).toBe(409);
    expect(errorOf(refused).details).toMatchObject({
      references: { entries: [{ collection: "posts", title: null, status: null }] },
    });
  });
});
