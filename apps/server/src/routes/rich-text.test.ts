import { executeTestStatement } from "@coreleaf/db/testing";
import type { EntryResponse } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import {
  bootTestServer,
  type Client,
  changeDefinition,
  errorOf,
  signInAdmin,
} from "../test-helpers.ts";

/** Rich text over the API: the base registry and the media it uses (ADR 0022). */

const POSTS = "/api/collections/posts/entries";
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

const doc = (...content: unknown[]) => ({ type: "doc", version: 1, content });
const image = (media: string, alt: string | null) => ({ type: "image", attrs: { media, alt } });

async function setup() {
  const server = await bootTestServer();
  const admin = await signInAdmin(server);
  return { server, admin };
}

const upload = async (client: Client) =>
  (
    await client.request<{ id: string }>("POST", "/api/media?filename=a.png", PNG, {
      "content-type": "image/png",
    })
  ).body.id;

const create = (client: Client, values: Record<string, unknown>, status?: string) =>
  client.post<EntryResponse>(POSTS, { values, ...(status !== undefined && { status }) });

describe("rich text", () => {
  it("refuses unknown nodes and unsafe links, and stores embeds normalized", async () => {
    const { admin } = await setup();
    const unknown = await create(admin, { title: "A", body: doc({ type: "table" }) });
    expect(unknown.status).toBe(400);
    const link = await create(admin, {
      title: "B",
      body: doc({
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "x",
            marks: [{ type: "link", attrs: { href: " JaVaScRiPt:alert(1)" } }],
          },
        ],
      }),
    });
    expect(link.status).toBe(400);
    expect(errorOf(link).issues?.[0]).toMatchObject({ code: "invalid_link" });
    const embed = await create(admin, {
      title: "C",
      body: doc({ type: "embed", attrs: { url: "https://youtu.be/aqz-KE-bpKQ?si=track" } }),
    });
    expect(embed.status).toBe(201);
    expect(embed.body.values["body"]).toEqual(
      doc({ type: "embed", attrs: { url: "https://www.youtube.com/watch?v=aqz-KE-bpKQ" } }),
    );
  });

  it("needs the alternative text of images to publish, not to save a draft", async () => {
    const { admin } = await setup();
    const media = await upload(admin);
    const values = { title: "Alt", body: doc(image(media, null)) };
    expect((await create(admin, values)).status).toBe(201);
    const published = await create(admin, values, "published");
    expect(published.status).toBe(400);
    expect(errorOf(published).issues?.[0]).toMatchObject({
      code: "alt_required",
      path: ["body", "values", "body", "content", 0, "attrs", "alt"],
    });
    expect(
      (await create(admin, { ...values, body: doc(image(media, "")) }, "published")).status,
    ).toBe(201);
  });

  it("refuses to delete a media item used inside rich text, until it is not", async () => {
    const { admin } = await setup();
    const media = await upload(admin);
    const missing = await create(admin, {
      title: "Missing",
      body: doc(image("00000000-0000-4000-8000-000000000000", "")),
    });
    expect(errorOf(missing).issues?.[0]).toMatchObject({ code: "not_found" });

    const post = (
      await create(admin, {
        title: "Uses it",
        body: doc({ type: "blockquote", content: [image(media, "A dot")] }),
      })
    ).body;
    const refused = await admin.delete(`/api/media/${media}`);
    expect(refused.status).toBe(409);
    expect(errorOf(refused).details).toMatchObject({
      references: { entries: [{ id: post.id, collection: "posts", trashed: false }] },
    });

    // A save without the field keeps the reference; removing the image frees it.
    await admin.patch(`${POSTS}/${post.id}`, { values: { excerpt: "x" } });
    expect((await admin.delete(`/api/media/${media}`)).status).toBe(409);
    await admin.patch(`${POSTS}/${post.id}`, { values: { body: doc() } });
    expect((await admin.delete(`/api/media/${media}`)).status).toBe(204);
  });

  /** An entry with a stored document the registry does not know. */
  async function foreignEntry(document: unknown) {
    const { server, admin } = await setup();
    const post = (await create(admin, { title: "Imported" })).body;
    // As an import or a disabled plugin leaves it: written past the service.
    await executeTestStatement(
      server.database,
      `UPDATE cms_c_posts SET body = '${JSON.stringify(document)}' WHERE entry_id = '${post.id}'`,
    );
    return { admin, path: `${POSTS}/${post.id}` };
  }
  const product = doc({ type: "shop/product", attrs: { sku: "1" } });

  it("keeps an unknown document while it does not change, sent or not", async () => {
    const { admin, path } = await foreignEntry(product);
    for (const values of [{ title: "Renamed" }, { title: "Again", body: product }]) {
      const changed = await admin.patch<EntryResponse>(path, { values });
      expect(changed.status).toBe(200);
      expect(changed.body.values["body"]).toEqual(product);
    }
  });

  it("validates an unknown document in full when it changes", async () => {
    const { admin, path } = await foreignEntry(product);
    const changed = await admin.patch(path, {
      values: { body: doc({ type: "shop/product", attrs: { sku: "2" } }) },
    });
    expect(changed.status).toBe(400);
    expect(errorOf(changed).issues?.[0]).toMatchObject({
      code: "unknown_node",
      params: { name: "shop/product" },
    });
  });

  it("refuses to publish an unknown document, naming what it does not know", async () => {
    const { admin, path } = await foreignEntry(product);
    for (const refused of [
      await admin.post(`${path}/status`, { status: "published" }),
      await admin.patch(path, { values: { body: product }, status: "published" }),
    ]) {
      expect(refused.status).toBe(400);
      expect(errorOf(refused).issues?.[0]).toMatchObject({
        code: "unknown_node",
        params: { name: "shop/product" },
        path: expect.arrayContaining(["values", "body", "content", 0, "type"]),
      });
    }
    const attribute = await foreignEntry(
      doc({ type: "heading", attrs: { level: 2, id: "anchor" } }),
    );
    const refused = await attribute.admin.post(`${attribute.path}/status`, { status: "published" });
    expect(errorOf(refused).issues?.[0]).toMatchObject({
      code: "unknown_attribute",
      params: { name: "id" },
    });
  });

  it("tracks the media of singletons, and forgets it when the field is deleted", async () => {
    const { admin } = await setup();
    const media = await upload(admin);
    const definition = {
      slug: "about",
      label: "About",
      fields: [
        { name: "intro", label: "Intro", type: "text" },
        { name: "story", label: "Story", type: "richText" },
      ],
    };
    expect(
      (await changeDefinition(admin, "POST", "/api/schema/singletons", definition)).status,
    ).toBe(201);
    const saved = await admin.put("/api/singletons/about", {
      values: { story: doc(image(media, "A dot")) },
    });
    expect(saved.status).toBe(200);
    const refused = await admin.delete(`/api/media/${media}`);
    expect(refused.status).toBe(409);
    expect(errorOf(refused).details).toMatchObject({ references: { singletons: ["about"] } });

    const dropped = await changeDefinition(admin, "PUT", "/api/schema/singletons/about", {
      definition: { ...definition, fields: definition.fields.slice(0, 1) },
      confirm: true,
    });
    expect(dropped.status).toBe(200);
    expect((await admin.delete(`/api/media/${media}`)).status).toBe(204);
  });
});
