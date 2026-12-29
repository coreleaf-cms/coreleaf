// A site for the base theme's end-to-end tests (phase 3 task 4): the base
// theme with content on every level of the hierarchy, for the accessibility
// check. Not part of the build: run it from source with `node
// --conditions=development src/e2e-base-theme-site.ts`, with the server's
// variables.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createTermsService, SYSTEM_ACTOR, userActor } from "@coreleaf/core";
import { serve } from "@hono/node-server";
import { createServer } from "./boot.ts";
import { loadConfig } from "./config.ts";

const config = loadConfig(process.env);
// A plugin that adds JSON-LD to every page's head (render:head, ADR 0038),
// with a payload that would close its element if it were not escaped.
const structured = join(config.CMS_SITE_DIR, "plugins", "structured");
mkdirSync(join(structured, "dist"), { recursive: true });
writeFileSync(
  join(structured, "package.json"),
  JSON.stringify({ name: "@e2e/structured", version: "1.0.0", type: "module" }),
);
writeFileSync(
  join(structured, "plugin.json"),
  JSON.stringify({
    name: "@e2e/structured",
    version: "1.0.0",
    engines: { cms: ">=0.1.0" },
    entry: "./dist/index.js",
    label: { label: "Structured data" },
    permissions: { "render:head": true },
    head: { meta: ["twitter:*"], jsonLd: true },
  }),
);
writeFileSync(
  join(structured, "dist", "index.js"),
  `export default { head: (page) => [
  { kind: "meta", name: "twitter:card", content: "summary" },
  { kind: "jsonLd", data: { "@context": "https://schema.org", "@type": "WebPage", url: page.url,
      name: "</script><script>alert(1)</script>" } },
] };\n`,
);
// A collection with an archive and fields of every kind the fields list shows.
writeFileSync(
  config.CMS_CONFIG_FILE,
  `export default ${JSON.stringify({
    plugins: { packages: ["./plugins/structured"] },
    collections: [
      {
        slug: "products",
        labels: { singular: "Product", plural: "Products" },
        fields: [
          { name: "name", label: "Name", type: "text", required: true },
          { name: "price", label: "Price", type: "number", decimals: 2, filterable: true },
          { name: "available", label: "Available", type: "boolean", filterable: true },
          { name: "released", label: "Released", type: "date", mode: "date", filterable: true },
          {
            name: "size",
            label: "Size",
            type: "select",
            filterable: true,
            options: [
              { value: "s", label: "Small" },
              { value: "l", label: "Large" },
            ],
          },
          { name: "related", label: "Related", type: "relation", to: "products", multiple: true },
        ],
        slugSource: "name",
        routing: { pattern: "/products/:slug" },
        archive: true,
      },
    ],
  })};\n`,
);

const cms = await createServer(config);
const system = { actor: SYSTEM_ACTOR };
const [admin] = (await cms.users.list({}, system)).items;
if (admin === undefined) throw new Error("The site has no admin: set CMS_ADMIN_EMAIL");
const terms = createTermsService({ database: cms.database, registry: cms.registry });

for (const step of ["install", "approve", "activate"] as const) {
  await cms.plugins[step]("@e2e/structured", { actor: userActor(admin.id, "admin") });
}

// A member (ADR 0009): signs in, but the admin is not for them (members.spec.ts).
await cms.users.create(
  { name: "Mia", email: "mia@example.com", password: "a member's horse battery", role: "member" },
  system,
);

// Two posts per page, so the front page paginates.
await cms.settings.update({ "reading.perPage": 2 }, system);

// A 1×1 PNG with its alternative text.
const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
const image = await cms.media.upload(
  { filename: "lake.png", mime: "image/png", alt: "A lake at dawn", body: png },
  { actor: userActor(admin.id, "admin") },
);

const news = await terms.create("categories", { name: "News" }, system);
const tips = await terms.create("tags", { name: "Tips" }, system);
const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
for (const [i, title] of ["First steps", "Second thoughts", "Third time"].entries()) {
  await cms.entries.create(
    "posts",
    {
      values: {
        title,
        excerpt: `The excerpt of the ${title.toLowerCase()} post.`,
        ...(i === 2 && { featuredImage: image.id }),
        body: {
          type: "doc",
          version: 1,
          content: [
            paragraph("A paragraph with a "),
            {
              type: "heading",
              attrs: { level: 2 },
              content: [{ type: "text", text: "A heading" }],
            },
            {
              type: "bulletList",
              content: [{ type: "listItem", content: [paragraph("An item")] }],
            },
          ],
        },
      },
      terms: { categories: [news.id], tags: [tips.id] },
      slug: title.toLowerCase().replaceAll(" ", "-"),
      status: "published",
      publishedAt: new Date(Date.UTC(2026, 11, 1 + i)).toISOString(),
    },
    system,
  );
}
const about = await cms.entries.create(
  "pages",
  {
    values: {
      title: "About",
      body: { type: "doc", version: 1, content: [paragraph("Who we are.")] },
    },
    slug: "about",
    status: "published",
  },
  system,
);
// The bundled sections plugin's blocks (phase 4 step 2e): every variant, for
// the accessibility check and the contrast of each button style
// (sections.spec.ts). Each CTA style, and one without a style.
const block = (name: string, attrs: Record<string, unknown>) => ({
  type: `sections/${name}`,
  attrs,
});
await cms.entries.create(
  "pages",
  {
    values: {
      title: "Sections",
      body: {
        type: "doc",
        version: 1,
        content: [
          block("hero", {
            heading: "Build pages from sections",
            text: "A hero without an image, and a link.",
            linkLabel: "Read about us",
            linkUrl: "/about",
          }),
          block("hero", {
            heading: "A hero with a decorative image",
            text: "Screen readers skip its image.",
            image: { media: image.id, alt: "" },
          }),
          block("features", {
            heading: "What you get",
            items: [
              { title: "Fast", text: "Pages are rendered on the server." },
              { title: "Accessible", text: "Every block meets WCAG 2.2 AA." },
              { title: "Yours", text: "Content stays when a plugin is deactivated." },
            ],
          }),
          block("cta", {
            heading: "Filled",
            text: "The primary style.",
            buttonLabel: "Get started",
            buttonUrl: "/about",
            style: "primary",
          }),
          block("cta", {
            heading: "Outlined",
            text: "The secondary style.",
            buttonLabel: "Learn more",
            buttonUrl: "/about",
            style: "secondary",
          }),
          block("cta", {
            heading: "Without a style",
            buttonLabel: "Contact us",
            buttonUrl: "/about",
          }),
        ],
      },
    },
    slug: "sections",
    status: "published",
  },
  system,
);
// The bundled map plugin (phase 4 step 5c): a provider set, whose tiles the
// test serves from its own route (map.spec.ts); a map far down a page, so its
// island waits to be seen, and a place without an address.
await cms.settings.update(
  {
    "plugin.@coreleaf/plugin-map.tileUrl": "https://tile.e2e-maps.test/{z}/{x}/{y}.png",
    "plugin.@coreleaf/plugin-map.attribution": "© E2E map contributors",
  },
  system,
);
const filler = Array.from({ length: 40 }, (_, index) =>
  paragraph(`Paragraph ${index + 1} before the map, so that it starts below the screen.`),
);
await cms.entries.create(
  "pages",
  {
    values: {
      title: "Map",
      body: {
        type: "doc",
        version: 1,
        content: [
          ...filler,
          {
            type: "map/map",
            attrs: {
              place: { lat: 19.4326, lng: -99.1332, address: "Zócalo, Mexico City" },
              zoom: 14,
            },
          },
          { type: "map/map", attrs: { place: { lat: 40.4168, lng: -3.7038 } } },
        ],
      },
    },
    slug: "map",
    status: "published",
  },
  system,
);
const small = await cms.entries.create(
  "products",
  {
    values: { name: "Small lamp", price: "10.50", available: true, size: "s" },
    status: "published",
  },
  system,
);
await cms.entries.create(
  "products",
  {
    values: {
      name: "Large lamp",
      price: "1250.00",
      available: false,
      released: "2026-12-09",
      size: "l",
      related: [small.id],
    },
    status: "published",
  },
  system,
);

/** Quotes, markup, line separators, an emoji and accents, in a menu label the island carries. */
const HOSTILE_LABEL = `Odd "' <b>&amp;</b></script><img src=x onerror=alert(1)> \u2028\u2029 😀 ñandú`;

const header = await cms.menus.create(
  {
    name: "Main",
    items: [
      { key: "about", target: { kind: "entry", entryId: about.id } },
      { key: "products", target: { kind: "archive", collection: "products" } },
      { key: "news", target: { kind: "term", termId: news.id } },
      // Everything that could break out of the island's props attribute (base-theme.spec.ts).
      { key: "odd", target: { kind: "url", url: "/odd" }, label: HOSTILE_LABEL },
    ],
  },
  system,
);
const footer = await cms.menus.create(
  { name: "Footer", items: [{ key: "about", target: { kind: "entry", entryId: about.id } }] },
  system,
);
await cms.menus.setLocations({ header: header.id, footer: footer.id }, system);

serve({ fetch: cms.app.fetch, port: config.PORT }, (info) => {
  console.log(`Base theme end-to-end site listening on http://localhost:${info.port}`);
});
