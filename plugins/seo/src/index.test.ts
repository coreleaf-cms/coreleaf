import type { PluginHeadData, PublicMedia } from "@coreleaf/plugin-kit";
import { describe, expect, it } from "vitest";
import { headOf } from "./index.ts";

const image = (id: string, mime = "image/jpeg"): PublicMedia => ({
  id,
  url: `/media/${id}.jpg`,
  mime,
  width: 2400,
  height: 1600,
  alt: `Alt of ${id}`,
  variants: [320, 1024, 1600].map((width) => ({
    width,
    height: Math.round((width * 2) / 3),
    url: `/media/${id}-${width}.jpg`,
  })),
});

const page = (over: Partial<PluginHeadData> = {}): PluginHeadData => ({
  path: "/hello",
  url: "https://example.com/hello",
  locale: "es-ES",
  kind: "entry",
  entry: { id: "1", collection: "products", slug: "hello" },
  term: null,
  site: { name: "Shop", tagline: "Things" },
  label: "Hello",
  shown: {
    roles: { index: false, frontPage: false },
    preview: { summary: "The summary", summarySource: "field", image: image("own") },
    seo: null,
  },
  termDescription: null,
  ...over,
});

const value = (elements: ReturnType<typeof headOf>, key: string) => {
  for (const element of elements) {
    if (element.kind === "meta" && (element.name ?? element.property) === key) {
      return element.content;
    }
  }
  return null;
};

describe("the seo plugin's head", () => {
  it("uses the SEO group first, and the entry's summary and image when it is empty", () => {
    const own = headOf(page());
    expect(value(own, "description")).toBe("The summary");
    expect(value(own, "og:title")).toBe("Hello");
    expect(value(own, "og:image")).toBe("https://example.com/media/own-1024.jpg");
    expect(value(own, "og:locale")).toBe("es_ES");

    const seo = headOf(
      page({
        shown: {
          roles: { index: false, frontPage: false },
          preview: { summary: "The summary", summarySource: "field", image: image("own") },
          seo: { title: "Better title", description: "Better text", image: image("seo") },
        },
      }),
    );
    expect(value(seo, "description")).toBe("Better text");
    expect(value(seo, "og:description")).toBe("Better text");
    expect(value(seo, "og:title")).toBe("Better title");
    expect(value(seo, "og:image")).toBe("https://example.com/media/seo-1024.jpg");
    expect(value(seo, "og:image:alt")).toBe("Alt of seo");

    const blank = headOf(
      page({
        shown: {
          roles: { index: false, frontPage: false },
          preview: { summary: "The summary", summarySource: "field", image: null },
          seo: { title: "  ", description: "", image: null },
        },
      }),
    );
    expect(value(blank, "description")).toBe("The summary");
    expect(value(blank, "og:title")).toBe("Hello");
    expect(value(blank, "og:image")).toBeNull();
  });

  it("never gives a WebP variant as the preview image: the nearest other one, else the original", () => {
    const webp = (id: string, extra: PublicMedia["variants"] = []): PublicMedia => ({
      ...image(id),
      variants: [
        ...[320, 640, 960, 1280, 1920].map((width) => ({
          width,
          height: Math.round((width * 2) / 3),
          url: `/media/${id}-w${width}.webp`,
        })),
        ...extra,
      ],
    });
    const shown = (preview: PublicMedia) => ({
      roles: { index: false, frontPage: false },
      preview: { summary: "S", summarySource: "field" as const, image: preview },
      seo: null,
    });
    const onlyWebp = headOf(page({ shown: shown(webp("a")) }));
    expect(value(onlyWebp, "og:image")).toBe("https://example.com/media/a.jpg");
    expect(value(onlyWebp, "og:image:width")).toBe("2400");
    // The original listed as a candidate (narrower than 1,920 px) is not WebP.
    const listed = headOf(
      page({ shown: shown(webp("b", [{ width: 1000, height: 667, url: "/media/b.jpg" }])) }),
    );
    expect(value(listed, "og:image")).toBe("https://example.com/media/b.jpg");
  });

  it("cuts the description to about 160 characters, and leaves out an image that is not one", () => {
    const long = `${"word ".repeat(60)}end`;
    const elements = headOf(
      page({
        shown: {
          roles: { index: true, frontPage: false },
          preview: {
            summary: long,
            summarySource: "derived",
            image: image("doc", "application/pdf"),
          },
          seo: null,
        },
      }),
    );
    const description = value(elements, "description") ?? "";
    expect(description.endsWith("word…")).toBe(true);
    expect([...description].length).toBeLessThanOrEqual(161);
    expect(value(elements, "og:type")).toBe("article");
    expect(value(elements, "og:image")).toBeNull();
  });

  it("describes the front page by the tagline, a term by its description, and a listing not at all", () => {
    const front = headOf(
      page({ kind: "front-page", path: "/", entry: null, label: null, shown: null }),
    );
    expect(value(front, "description")).toBe("Things");
    expect(value(front, "og:title")).toBe("Shop");
    expect(value(front, "og:type")).toBe("website");
    const term = headOf(
      page({
        kind: "term",
        entry: null,
        label: "News",
        shown: null,
        termDescription: "What happened",
      }),
    );
    expect(value(term, "description")).toBe("What happened");
    expect(value(term, "og:title")).toBe("News");
    const archive = headOf(page({ kind: "archive", entry: null, label: "Products", shown: null }));
    expect(value(archive, "description")).toBeNull();
    expect(value(archive, "og:description")).toBeNull();
  });
});
