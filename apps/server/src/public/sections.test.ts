import type { EntryResponse } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { bootTestServer, type Client, signInAdmin } from "../test-helpers.ts";

/** The bundled `sections` plugin (phase 4 step 2d): on by default, its blocks on a page. */

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

const upload = async (client: Client) =>
  (
    await client.request<{ id: string }>("POST", "/api/media?filename=bread.png", PNG, {
      "content-type": "image/png",
    })
  ).body.id;

const PAGES = "/api/collections/pages/entries";

describe("the bundled sections plugin", () => {
  it("is active on a new site: a page with its blocks shows them, with their styles and images", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const media = await upload(admin);
    const hero = (alt: string | null) => ({
      type: "sections/hero",
      attrs: {
        heading: "Fresh bread",
        text: "Every morning.",
        image: { media, alt },
        linkLabel: "Visit us",
        linkUrl: "/contact",
      },
    });
    const body = (alt: string | null) => ({
      type: "doc",
      version: 1,
      content: [
        hero(alt),
        {
          type: "sections/features",
          attrs: { heading: "Why us", items: [{ title: "Local", text: "Flour from nearby." }] },
        },
        {
          type: "sections/cta",
          attrs: { heading: "Order now", buttonLabel: "Order", buttonUrl: "/order" },
        },
      ],
    });

    // Publishing asks for the image's text, as for an image in the text.
    const refused = await admin.post<unknown>(PAGES, {
      values: { title: "Home", body: body(null) },
      status: "published",
    });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain("alt_required");

    const created = await admin.post<EntryResponse>(PAGES, {
      values: { title: "Home", body: body("Loaves on a table") },
      status: "published",
    });
    expect(created.status).toBe(201);
    const html = await (await server.app.request(`/${created.body.slug}`)).text();
    expect(html).toContain('<section class="sections-block sections-hero">');
    expect(html).toContain("<h2>Fresh bread</h2>");
    expect(html).toMatch(
      // A small image has a WebP variant at its own width: a srcset too.
      /<img class="sections-hero-image" src="\/media\/[^"]+\.webp" srcset="[^"]+" [^>]*alt="Loaves on a table"/,
    );
    expect(html).toContain('<a class="sections-button" href="/contact">Visit us</a>');
    expect(html).toContain("<li><h3>Local</h3><p>Flour from nearby.</p></li>");
    expect(html).toContain('<a class="sections-button" href="/order">Order</a>');
    // Its stylesheet, once, before the theme's: a theme can restyle it.
    const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(
      (m) => m[1] ?? "",
    );
    const own = links.findIndex((href) =>
      /^\/assets\/plugin\/[a-z0-9_]+\/[0-9a-f]+\/styles\.css$/.test(href),
    );
    const theme = links.findIndex((href) => href.startsWith("/assets/theme/"));
    expect(own).toBeGreaterThan(-1);
    expect(links.filter((href) => href.startsWith("/assets/plugin/"))).toHaveLength(1);
    expect(own).toBeLessThan(theme);

    // The image is in use: the library will not delete it.
    const remove = await admin.request("DELETE", `/api/media/${media}`);
    expect(remove.status).toBe(409);
  });
});
