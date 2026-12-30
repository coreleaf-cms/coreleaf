import {
  type EntryResponse,
  type PublicFields,
  type PublicMedia,
  ThemeDataSchema,
  ThemeEntrySchema,
  ThemeImageSchema,
} from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { type RouteEntryInput, type ThemeDataSources, themeData, themeImage } from "./data.ts";
import { createThemeEngine } from "./engine.ts";
import type { ThemeRenderContext } from "./filters.ts";
import { SafeHtml } from "./safe-html.ts";

const photo: PublicMedia = {
  id: "m1",
  url: "/media/photo.jpg",
  mime: "image/jpeg",
  width: 2000,
  height: 1000,
  alt: "A red sky",
  variants: [
    { width: 640, height: 320, url: "/media/photo-640.jpg" },
    { width: 1280, height: 640, url: "/media/photo-1280.jpg" },
  ],
};

const pdf: PublicMedia = {
  id: "m2",
  url: "/media/menu.pdf",
  mime: "application/pdf",
  width: null,
  height: null,
  alt: null,
  variants: [],
};

function entry(values: Record<string, unknown>, over: Partial<EntryResponse> = {}): EntryResponse {
  return {
    id: "e1",
    collection: "posts",
    slug: "first-light",
    slugManual: false,
    status: "published",
    author: { id: "u1", name: "Ana" },
    locale: "en",
    parent: null,
    position: null,
    template: null,
    createdAt: "2026-12-20T10:00:00.000Z",
    updatedAt: "2026-12-21T10:00:00.000Z",
    publishedAt: "2026-12-21T02:30:00.000Z",
    deletedAt: null,
    version: 1,
    values,
    terms: {},
    incomplete: false,
    route: { path: "/first-light", live: true },
    ...over,
  };
}

const postFields: PublicFields = {
  titleField: "title",
  fields: [
    { name: "title", label: "Title", type: "text" },
    { name: "body", label: "Body", type: "richText" },
    { name: "featuredImage", label: "Image", type: "media", multiple: false },
    { name: "gallery", label: "Gallery", type: "media", multiple: true },
    { name: "readingTime", label: "Minutes", type: "number" },
    { name: "isPinned", label: "Pinned", type: "boolean" },
    { name: "eventDate", label: "Date", type: "date", mode: "date" },
    {
      name: "mood",
      label: "Mood",
      type: "select",
      multiple: false,
      options: [{ value: "calm", label: "Calm" }],
    },
    { name: "related", label: "Related", type: "relation", to: "posts", multiple: true },
    { name: "category", label: "Category", type: "term", taxonomy: "categories", multiple: false },
    { name: "place", label: "Place", type: "location" },
    {
      name: "faq",
      label: "FAQ",
      type: "group",
      multiple: true,
      fields: [
        { name: "question", label: "Q", type: "text" },
        { name: "answerLink", label: "Link", type: "url" },
      ],
    },
  ],
};

const sources: ThemeDataSources = {
  fields: (shown) =>
    "collection" in shown && shown.collection === "posts"
      ? postFields
      : { titleField: null, fields: [] },
  preview: () => ({ summary: "A summary", summarySource: "field", image: photo }),
  media: (id) => (id === photo.id ? photo : id === pdf.id ? pdf : null),
  richText: (value) =>
    typeof value === "object" && value !== null ? SafeHtml.trusted("<p>Hello</p>") : null,
  mapLinkTemplate: "https://maps.example/?q={lat},{lng}",
};

const routeEntry: RouteEntryInput = {
  ...entry({
    title: "First light",
    body: { type: "doc", version: 1, content: [] },
    featuredImage: "m1",
    gallery: ["m1", "missing", "m2"],
    readingTime: 4,
    isPinned: true,
    eventDate: "2026-12-24",
    mood: "calm",
    related: ["e2"],
    category: "t1",
    place: { lat: 10.5, lng: -66.9, address: "Caracas" },
    faq: [{ question: "Why?", answerLink: "https://example.com", id: "x" }],
  }),
  preview: { summary: "A summary", summarySource: "field", image: photo },
  expanded: { related: [entry({ title: "Second" }, { id: "e2", slug: "second" })] },
  expandedTerms: {
    category: { id: "t1", name: "Travel", slug: "travel", route: { path: "/categories/travel" } },
  },
  assignedTerms: {
    tags: [
      { id: "t2", name: "Beach", slug: "beach", route: { path: "/tags/beach" } },
      { id: "t3", name: "Dusk", slug: "dusk", route: null },
    ],
  },
};

const site = {
  name: "Leaf",
  tagline: null,
  url: "https://leaf.example",
  locale: "en",
  timeZone: "America/Caracas",
};

describe("A template's data", () => {
  it("gives the page's entry in snake_case, every field type resolved, and fits its schema", () => {
    const data = themeData(
      { site, path: "/first-light", entry: routeEntry, isPost: true },
      sources,
    );
    expect(() => ThemeDataSchema.parse(data)).not.toThrow();
    const page = ThemeEntrySchema.parse(data.page);
    expect(data.post).toBe(data.page);
    expect(page).toMatchObject({
      title: "First light",
      url: "/first-light",
      author: { name: "Ana" },
      summary: "A summary",
      published_at: "2026-12-21T02:30:00.000Z",
      terms: {
        tags: [
          { name: "Beach", slug: "beach", url: "/tags/beach" },
          { name: "Dusk", slug: "dusk", url: null },
        ],
      },
    });
    expect((page.body as SafeHtml).html).toBe("<p>Hello</p>");
    const fields = page.fields;
    expect(Object.keys(fields)).toEqual([
      "title",
      "body",
      "featured_image",
      "gallery",
      "reading_time",
      "is_pinned",
      "event_date",
      "mood",
      "related",
      "category",
      "place",
      "faq",
    ]);
    expect(fields["body"]).toBe(page.body);
    expect(ThemeImageSchema.parse(fields["featured_image"]).alt).toBe("A red sky");
    expect((fields["gallery"] as { url: string }[]).map((image) => image.url)).toEqual([
      "/media/photo.jpg",
      "/media/menu.pdf",
    ]);
    expect([fields["reading_time"], fields["is_pinned"], fields["event_date"]]).toEqual([
      4,
      true,
      "2026-12-24",
    ]);
    expect(fields["mood"]).toEqual({ value: "calm", label: "Calm" });
    expect(fields["related"]).toMatchObject([{ id: "e2", title: "Second", url: "/first-light" }]);
    expect(fields["category"]).toEqual({
      name: "Travel",
      slug: "travel",
      url: "/categories/travel",
    });
    expect(fields["place"]).toEqual({
      lat: 10.5,
      lng: -66.9,
      address: "Caracas",
      map_url: "https://maps.example/?q=10.5,-66.9",
    });
    expect(fields["faq"]).toEqual([{ question: "Why?", answer_link: "https://example.com" }]);
  });

  it("lists the entry's fields with their labels, in order, without its title field", () => {
    const page = themeData({ site, path: "/first-light", entry: routeEntry }, sources).page;
    expect(page?.summary_source).toBe("field");
    const rows = page?.field_list ?? [];
    expect(rows.map((row) => [row.name, row.label, row.type, row.empty])).toEqual([
      ["body", "Body", "richText", true],
      ["featured_image", "Image", "media", false],
      ["gallery", "Gallery", "media", false],
      ["reading_time", "Minutes", "number", false],
      ["is_pinned", "Pinned", "boolean", false],
      ["event_date", "Date", "date", false],
      ["mood", "Mood", "select", false],
      ["related", "Related", "relation", false],
      ["category", "Category", "term", false],
      ["place", "Place", "location", false],
      ["faq", "FAQ", "group", false],
    ]);
    expect(rows.find((row) => row.name === "event_date")).toMatchObject({
      mode: "date",
      value: "2026-12-24",
    });
    expect(rows.find((row) => row.name === "faq")?.rows).toEqual([
      [
        expect.objectContaining({
          name: "question",
          label: "Q",
          value: "Why?",
          empty: false,
          decimals: null,
        }),
        expect.objectContaining({
          name: "answer_link",
          label: "Link",
          value: "https://example.com",
        }),
      ],
    ]);
  });

  it("gives a listing's filters with their current values, and its pages around this one", () => {
    const listing = themeData(
      {
        site,
        path: "/products",
        listing: {
          label: "Products",
          items: [],
          page: 5,
          pages: 9,
          total: 90,
          filterFields: [
            { name: "price", label: "Price", type: "number", filterable: true },
            { name: "title", label: "Title", type: "text", filterable: true },
            { name: "inStock", label: "In stock", type: "boolean", filterable: true },
            {
              name: "size",
              label: "Size",
              type: "select",
              multiple: true,
              filterable: true,
              options: [
                { value: "s", label: "Small" },
                { value: "l", label: "Large" },
              ],
            },
            {
              name: "tags",
              label: "Tags",
              type: "term",
              taxonomy: "tags",
              multiple: true,
              filterable: true,
            },
            { name: "hidden", label: "Hidden", type: "number" },
          ],
          filters: {
            "filter.price.min": "100",
            "filter.inStock": "true",
            "filter.size": ["l"],
            "filter.tags": ["red", "gone"],
          },
          filterTerms: { tags: [{ slug: "red", name: "Red" }] },
        },
        pageUrl: (n) => (n === 1 ? "/products" : `/products?page=${n}`),
      },
      sources,
    );
    expect(() => ThemeDataSchema.parse(listing)).not.toThrow();
    expect(listing.listing?.reset_url).toBe("/products");
    expect(
      listing.listing?.filters.map((filter) => [filter.param, filter.min, filter.value]),
    ).toEqual([
      ["filter.price", "100", ""],
      ["filter.inStock", "", "true"],
      ["filter.size", "", ""],
      ["filter.tags", "", "red"],
    ]);
    expect(listing.listing?.filters[2]?.options).toEqual([
      { value: "s", label: "Small", checked: false },
      { value: "l", label: "Large", checked: true },
    ]);
    expect(listing.listing?.filters[3]?.options).toEqual([
      { value: "red", label: "Red", checked: true },
      { value: "gone", label: "gone", checked: true },
    ]);
    expect(listing.listing?.pagination.map((link) => link?.number ?? null)).toEqual([
      1,
      null,
      3,
      4,
      5,
      6,
      7,
      null,
      9,
    ]);
    expect(listing.listing?.pagination[4]).toEqual({
      number: 5,
      url: "/products?page=5",
      current: true,
    });
  });

  it("is a page's only for an entry that is not a post, and gives a listing with its pages", () => {
    const page = themeData({ site, path: "/about", entry: routeEntry }, sources);
    expect([page.page === null, page.post]).toEqual([false, null]);
    const listing = themeData(
      {
        site,
        path: "/blog/page/2",
        listing: {
          label: null,
          items: [{ ...entry({ title: "One" }), preview: routeEntry.preview }],
          page: 2,
          pages: 3,
          total: 25,
        },
        pageUrl: (number) => (number === 1 ? "/blog" : `/blog/page/${number}`),
      },
      sources,
    );
    expect(() => ThemeDataSchema.parse(listing)).not.toThrow();
    expect(listing.listing).toMatchObject({
      page: 2,
      previous_url: "/blog",
      next_url: "/blog/page/3",
      items: [{ title: "One", image: { src: "/media/photo-1280.jpg" } }],
    });
    expect([listing.page, listing.post, listing.term]).toEqual([null, null, null]);
  });

  it("gives a listed entry its terms and the page its previous and next, in the schema's shape (ADR 0027, amended)", () => {
    const beach = { id: "t2", name: "Beach", slug: "beach", route: { path: "/tags/beach" } };
    const listing = themeData(
      {
        site,
        path: "/",
        listing: {
          label: null,
          items: [
            {
              ...entry({ title: "One" }),
              preview: routeEntry.preview,
              assignedTerms: { tags: [beach] },
            },
            { ...entry({ title: "Two" }, { id: "e3" }), preview: routeEntry.preview },
          ],
          page: 1,
          pages: 1,
          total: 2,
        },
      },
      sources,
    );
    expect(() => ThemeDataSchema.parse(listing)).not.toThrow();
    expect(listing.listing?.items.map((item) => item.terms)).toEqual([
      { tags: [{ name: "Beach", slug: "beach", url: "/tags/beach" }] },
      {},
    ]);
    const older = {
      ...entry(
        { title: "Older" },
        { id: "e0", slug: "older", route: { path: "/older", live: true } },
      ),
      preview: routeEntry.preview,
      assignedTerms: { tags: [beach] },
    };
    const page = themeData(
      { site, path: "/first-light", entry: { ...routeEntry, previous: older, next: null } },
      sources,
    );
    expect(() => ThemeDataSchema.parse(page)).not.toThrow();
    expect(page.page?.previous).toMatchObject({
      title: "Older",
      url: "/older",
      terms: { tags: [{ name: "Beach" }] },
    });
    expect(page.page?.next).toBeNull();
    // Not loaded: `nil`, as at an end.
    const unread = themeData({ site, path: "/first-light", entry: routeEntry }, sources);
    expect([unread.page?.previous, unread.page?.next]).toEqual([null, null]);
  });

  it("marks the menu item of the page being shown", () => {
    const data = themeData(
      {
        site,
        path: "/about",
        menus: {
          header: [
            { label: "Home", url: "/", children: [] },
            {
              label: "About",
              url: "/about",
              children: [{ label: "Team", url: "/team", children: [] }],
            },
          ],
          footer: [],
        },
      },
      sources,
    );
    expect(data.menus["header"]?.map((item) => item.current)).toEqual([false, true]);
    expect(data.menus["header"]?.[1]?.children[0]?.current).toBe(false);
    expect(data.menus["footer"]).toEqual([]);
  });
});

describe("The image filters", () => {
  const context: ThemeRenderContext = {
    locale: "en",
    timeZone: "UTC",
    strings: { defaultLocale: "en", byLocale: {} },
    assetUrl: () => null,
  };
  const render = (source: string, data: Record<string, unknown>) =>
    createThemeEngine({ "page.liquid": source }).render("page", data, context);
  const image = themeImage(photo);

  it("gives an image's src, or the narrowest variant at least as wide as asked", () => {
    expect(render("{{ i | image_url }}", { i: image })).toBe("/media/photo-1280.jpg");
    expect(render("{{ i | image_url: 600 }}|{{ i | image_url: 1500 }}", { i: image })).toBe(
      "/media/photo-640.jpg|/media/photo.jpg",
    );
    expect(render("{{ i | image_url }}", { i: "not an image" })).toBe("");
  });

  it("writes an img with its sources and size, every value escaped, nothing for a document", () => {
    const hostile = themeImage({ ...photo, alt: 'a "quote" <b>' });
    expect(
      render('{{ i | image_tag: sizes: "50vw", class: "cover", loading: "eager" }}', {
        i: hostile,
      }),
    ).toBe(
      '<img src="/media/photo-1280.jpg" srcset="/media/photo-640.jpg 640w, /media/photo-1280.jpg 1280w" sizes="50vw" alt="a &#34;quote&#34; &lt;b&gt;" width="2000" height="1000" class="cover" loading="eager" decoding="async">',
    );
    expect(render('{{ i | image_tag: alt: "", loading: "soon" }}', { i: themeImage(pdf) })).toBe(
      "",
    );
    expect(render("{{ i | image_tag: class: x }}", { i: image, x: '"><script>' })).toContain(
      'class="&#34;&gt;&lt;script&gt;"',
    );
  });

  it("asks for a priority: high loads eagerly unless the author says lazy; an unknown one writes none", () => {
    const tag = (options: string) => render(`{{ i | image_tag: ${options} }}`, { i: image });
    expect(tag('fetchpriority: "high"')).toContain('loading="eager" fetchpriority="high"');
    expect(tag('fetchpriority: "high", loading: "lazy"')).toContain(
      'loading="lazy" fetchpriority="high"',
    );
    expect(tag('fetchpriority: "low"')).toContain('loading="lazy" fetchpriority="low"');
    expect(tag('fetchpriority: "auto"')).toContain('fetchpriority="auto"');
    expect(tag('fetchpriority: "urgent"')).not.toContain("fetchpriority");
    expect(tag('sizes: "50vw"')).not.toContain("fetchpriority");
  });
});
