// The base theme's Liquid files, compiled and rendered with the core's engine
// on data built as the render pipeline builds it (ADR 0058).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type CompiledLiquidTheme, compileLiquidTheme, readLiquidThemeFiles } from "@coreleaf/core";
import {
  type RouteEntryInput,
  SafeHtml,
  type ThemeDataInput,
  type ThemeDataSources,
  type ThemeRenderContext,
  themeData,
} from "@coreleaf/render";
import type { EntryResponse, PublicFields, PublicMedia } from "@coreleaf/schema";
import { ThemeManifestSchema } from "@coreleaf/schema/manifests";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const manifest = ThemeManifestSchema.parse(
  JSON.parse(readFileSync(new URL("../theme.json", import.meta.url), "utf8")),
);

function compile(): CompiledLiquidTheme {
  const read = readLiquidThemeFiles(root);
  const result = compileLiquidTheme(read.files, manifest);
  if (result.theme === null) throw new Error(JSON.stringify(result.problems));
  return result.theme;
}

const theme = compile();

const image: PublicMedia = {
  id: "m1",
  url: "/media/lake.jpg",
  mime: "image/jpeg",
  width: 1200,
  height: 800,
  alt: "A lake",
  variants: [{ width: 640, height: 427, url: "/media/lake-640.jpg" }],
};

function entry(
  values: Record<string, unknown>,
  more: Partial<RouteEntryInput> = {},
): RouteEntryInput {
  const base: EntryResponse = {
    id: "b1",
    collection: "books",
    slug: "a-book",
    slugManual: false,
    status: "published",
    author: { id: "u1", name: "Ada" },
    locale: "en",
    parent: null,
    position: null,
    template: null,
    createdAt: "2026-12-09T23:30:00.000Z",
    updatedAt: "2026-12-09T23:30:00.000Z",
    publishedAt: "2026-12-09T23:30:00.000Z",
    deletedAt: null,
    version: 1,
    values,
    terms: {},
    incomplete: false,
    route: { path: "/books/a-book", live: true },
  };
  return {
    ...base,
    preview: { summary: null, summarySource: null, image: null },
    expanded: {},
    expandedTerms: {},
    assignedTerms: {},
    ...more,
  };
}

const bookFields: PublicFields = {
  titleField: "name",
  fields: [
    { name: "name", label: "Name", type: "text" },
    { name: "subtitle", label: "Subtitle", type: "text" },
    { name: "pages", label: "Pages", type: "number" },
    { name: "price", label: "Price", type: "number", decimals: 2 },
    { name: "inPrint", label: "In print", type: "boolean" },
    { name: "released", label: "Released", type: "date", mode: "date" },
    {
      name: "format",
      label: "Format",
      type: "select",
      multiple: true,
      options: [
        { value: "pb", label: "Paperback" },
        { value: "hb", label: "Hardback" },
      ],
    },
    { name: "cover", label: "Cover", type: "media", multiple: false },
    { name: "author", label: "Written by", type: "relation", to: "people", multiple: false },
    { name: "series", label: "Series", type: "relation", to: "books", multiple: true },
    { name: "genre", label: "Genre", type: "term", taxonomy: "genres", multiple: true },
    { name: "notes", label: "Notes", type: "richText" },
    {
      name: "editions",
      label: "Editions",
      type: "group",
      multiple: true,
      fields: [
        { name: "year", label: "Year", type: "number" },
        { name: "press", label: "Press", type: "text" },
        { name: "publisher", label: "Publisher", type: "relation", to: "people", multiple: false },
      ],
    },
  ],
};

const postFields: PublicFields = {
  titleField: "title",
  fields: [
    { name: "title", label: "Title", type: "text" },
    { name: "featuredImage", label: "Featured image", type: "media", multiple: false },
    { name: "body", label: "Body", type: "richText" },
  ],
};

function sources(fields: PublicFields, mapLinkTemplate?: string): ThemeDataSources {
  return {
    fields: () => fields,
    preview: (shown) =>
      "preview" in shown
        ? (shown as RouteEntryInput).preview
        : { summary: null, summarySource: null, image: null },
    media: (id) => (id === image.id ? image : null),
    richText: (value) => {
      if (typeof value !== "object" || value === null) return null;
      const doc = value as { content?: { content?: unknown[] }[] };
      const empty =
        !Array.isArray(doc.content) ||
        doc.content.every((node) => (node.content ?? []).length === 0);
      return empty ? null : SafeHtml.trusted("<p>rich body</p>");
    },
    mapLinkTemplate:
      mapLinkTemplate ?? "https://www.openstreetmap.org/?mlat={lat}&mlon={lng}#map=16/{lat}/{lng}",
  };
}

const SITE = {
  name: "Site",
  tagline: null,
  url: "https://example.com",
  locale: "en",
  timeZone: "UTC",
};

function context(locale = "en"): ThemeRenderContext {
  return { locale, timeZone: "UTC", strings: theme.strings, assetUrl: (path) => `/assets/${path}` };
}

/** A template's HTML; the white space between tags, which the indented files leave, removed. */
function render(
  template: string,
  input: Omit<ThemeDataInput, "site"> & { site?: ThemeDataInput["site"] },
  fields: PublicFields = bookFields,
  mapLinkTemplate?: string,
): string {
  const site = input.site ?? SITE;
  const data = themeData({ ...input, site }, sources(fields, mapLinkTemplate));
  return theme.engine
    .render(`templates/${template}`, data, context(site.locale))
    .replace(/>\s+</g, "><")
    .trim();
}

describe("the theme's files", () => {
  it("compile with no problem nor warning, every level of the hierarchy and its named template", () => {
    const result = compileLiquidTheme(readLiquidThemeFiles(root).files, manifest);
    expect([result.problems, result.warnings]).toEqual([[], []]);
    for (const name of [
      "index",
      "404",
      "home",
      "archive",
      "taxonomy",
      "single",
      "single-posts",
      "page",
    ]) {
      expect(theme.engine.has(`templates/${name}`), name).toBe(true);
    }
    expect(theme.engine.has("templates/pages/full-width")).toBe(true);
  });

  it("have the same strings in English and Spanish", () => {
    const { en, es } = theme.strings.byLocale;
    expect(Object.keys(es ?? {}).sort()).toEqual(Object.keys(en ?? {}).sort());
  });
});

describe("single: the fields of a collection without a template", () => {
  const person = entry(
    { name: "Grace" },
    { id: "p1", collection: "people", route: { path: "/people/grace", live: true } },
  );
  const draftless = entry({ name: "No route" }, { id: "b2", route: null });
  const book = entry(
    {
      name: "The Book",
      pages: 12345,
      price: "10.50",
      genre: ["g1", "g2"],
      subtitle: "  ",
      inPrint: false,
      released: "2026-12-09",
      format: ["pb", "hb"],
      cover: "m1",
      author: "p1",
      series: ["b2"],
      notes: { type: "doc", version: 1, content: [{ type: "paragraph" }] },
      editions: [
        { year: 2020, press: "North", publisher: "p1" },
        { year: null, press: "" },
      ],
    },
    {
      expanded: { author: person, series: [draftless] },
      expandedTerms: {
        genre: [
          { id: "g1", name: "Fiction", slug: "fiction", route: { path: "/genres/fiction" } },
          { id: "g2", name: "Unlisted", slug: "unlisted", route: null },
        ],
      },
    },
  );

  it("omits the title field and empty fields, in the definition's order", () => {
    const out = render("single", { path: "/books/a-book", entry: book });
    expect(out).toContain("<h1>The Book</h1>");
    const terms = [...out.matchAll(/<dt>(.*?)<\/dt>/g)].map((m) => m[1]);
    expect(terms).toEqual([
      "Pages",
      "Price",
      "In print",
      "Released",
      "Format",
      "Cover",
      "Written by",
      "Series",
      "Genre",
      "Editions",
      // The group's own list.
      "Year",
      "Press",
      "Publisher",
    ]);
  });

  it("shows each type: numbers and dates in the locale, booleans, options, media and relations", () => {
    const out = render("single", { path: "/books/a-book", entry: book });
    expect(out).toContain("<dd>12,345</dd>");
    // Exactly its decimals: a price keeps its zero.
    expect(out).toContain("<dd>10.50</dd>");
    // Terms are linked to their page, or plain without one.
    expect(out).toContain(
      '<dd><ul><li><a href="/genres/fiction">Fiction</a></li><li>Unlisted</li></ul></dd>',
    );
    expect(out).toContain("<dd>No</dd>");
    expect(out).toContain("<dd>December 9, 2026</dd>");
    expect(out).toContain("<dd>Paperback, Hardback</dd>");
    expect(out).toContain('alt="A lake"');
    // A relation links to its route; a target without one is plain text; multiple ones are a list.
    expect(out).toContain('<dd><a href="/people/grace">Grace</a></dd>');
    expect(out).toContain("<dd><ul><li>No route</li></ul></dd>");
    // A multiple group lists its non-empty items, each as a list of its own;
    // a relation inside a group is not expanded: its count shows it exists.
    expect(out).toContain(
      '<ol><li><dl class="fields"><dt>Year</dt><dd>2020</dd><dt>Press</dt><dd>North</dd><dt>Publisher</dt><dd>1 item</dd></dl></li></ol>',
    );
  });

  it("speaks Spanish on a Spanish site", () => {
    const out = render("single", {
      path: "/books/a-book",
      entry: book,
      site: { ...SITE, locale: "es" },
    });
    expect(out).toContain("<dd>9 de diciembre de 2026</dd>");
    expect(out).toContain("<dd>12.345</dd>");
    expect(out).toContain("<dd>10,50</dd>");
    expect(out).toContain("<dd>1 elemento</dd>");
  });

  it("links safe URLs, an email and a configured map, and never an unsafe address", () => {
    const fields: PublicFields = {
      titleField: null,
      fields: [
        { name: "website", label: "Website", type: "url" },
        { name: "email", label: "Email", type: "email" },
        { name: "location", label: "Location", type: "location" },
        { name: "other", label: "Other", type: "url" },
      ],
    };
    const source = entry({
      website: "https://example.org",
      email: "ana@example.org",
      location: { lat: 40, lng: -3, address: "Madrid" },
      other: "javascript:alert(1)",
    });
    const out = render(
      "single",
      { path: "/x", entry: source },
      fields,
      "https://maps.example/{lat}/{lng}",
    );
    expect(out).toContain('<a href="https://example.org">https://example.org</a>');
    expect(out).toContain('<a href="mailto:ana@example.org">ana@example.org</a>');
    expect(out).toContain('<a href="https://maps.example/40/-3">View on map</a>');
    expect(out).toContain("Madrid");
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("<dt>Other</dt>");
  });

  it("shows a location without an address as its coordinates, with 5 decimals", () => {
    const fields: PublicFields = {
      titleField: null,
      fields: [{ name: "location", label: "Location", type: "location" }],
    };
    const source = entry({ location: { lat: 40.4167754, lng: -3.7037902, address: null } });
    const out = render(
      "single",
      { path: "/x", entry: source, site: { ...SITE, locale: "es" } },
      fields,
    );
    expect(out).toContain("40.41678, -3.70379");
    expect(out).toContain(
      'href="https://www.openstreetmap.org/?mlat=40.416775&amp;mlon=-3.70379#map=16/40.416775/-3.70379"',
    );
    expect(out).toContain("Ver en el mapa");
  });
});

describe("posts and pages", () => {
  const post = entry(
    {
      title: "Hello",
      featuredImage: "m1",
      body: { type: "doc", content: [{ type: "paragraph", content: [{}] }] },
    },
    {
      collection: "posts",
      // The featured image, as the pipeline gives it: the preview's.
      preview: { summary: null, summarySource: null, image },
      assignedTerms: {
        categories: [{ id: "c1", name: "News", slug: "news", route: { path: "/categories/news" } }],
        tags: [],
      },
    },
  );

  it("a post shows its date, its author, its featured image, its body and its categories", () => {
    const out = render("single-posts", { path: "/hello", entry: post, isPost: true }, postFields);
    expect(out).toContain(
      '<time datetime="2026-12-09T23:30:00.000Z">December 9, 2026</time> by Ada',
    );
    expect(out).toContain('class="featured-image"');
    expect(out).toContain('loading="eager"');
    expect(out).toContain('<div class="prose"><p>rich body</p></div>');
    // Its categories linked to their archive; a taxonomy without terms says nothing.
    expect(out).toContain(
      '<dl class="entry-terms"><dt>Categories</dt><dd><ul><li><a href="/categories/news">News</a></li></ul></dd></dl>',
    );
    expect(out).not.toContain("<dt>Tags</dt>");
  });

  it("a page has no date, author nor terms; Full width drops the reading width", () => {
    const page = { ...post, collection: "pages" };
    const out = render("page", { path: "/hello", entry: page }, postFields);
    expect(out).not.toContain("<time");
    expect(out).not.toContain("entry-terms");
    expect(out).toContain(
      '<article class="entry"><header class="entry-header"><h1>Hello</h1></header>',
    );
    expect(render("pages/full-width", { path: "/hello", entry: page }, postFields)).toContain(
      '<article class="entry entry-full">',
    );
  });

  it("escapes what an editor typed: a title is text, never markup", () => {
    const hostile = entry(
      { title: '<script>alert(1)</script><img src=x onerror="x">' },
      { collection: "posts" },
    );
    const out = render("single-posts", { path: "/x", entry: hostile, isPost: true }, postFields);
    expect(out).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<img src=x");
  });
});

describe("listings", () => {
  const listing = (items: RouteEntryInput[], page = 1, pages = 1, label: string | null = null) => ({
    label,
    items,
    page,
    pages,
    total: items.length,
  });

  it("an empty archive says so, translated", () => {
    expect(
      render("archive", { path: "/products", listing: listing([], 1, 1, "Products") }),
    ).toContain('<h1>Products</h1></header><p class="empty">There is nothing here yet.</p>');
    expect(
      render("home", { path: "/", listing: listing([]), site: { ...SITE, locale: "es" } }),
    ).toContain("Todavía no hay nada aquí.");
  });

  it("heads the posts' index with the posts page's title, or Blog", () => {
    expect(render("home", { path: "/", listing: listing([], 1, 1, "Journal") })).toContain(
      "<h1>Journal</h1>",
    );
    expect(render("home", { path: "/", listing: listing([]) })).toContain("<h1>Blog</h1>");
  });

  it("paginates with the current page marked and ?page=1 never linked", () => {
    const one = entry(
      { title: "One" },
      {
        collection: "posts",
        preview: { summary: "First words", summarySource: "field", image: null },
      },
    );
    const out = render(
      "home",
      {
        path: "/blog",
        listing: listing([one], 2, 3),
        pageUrl: (n) => (n === 1 ? "/blog" : `/blog?page=${n}`),
      },
      postFields,
    );
    expect(out).toContain('<a href="/books/a-book">One</a>');
    expect(out).toContain("<p>First words</p>");
    expect(out).toContain('<a href="/blog" rel="prev">Previous</a>');
    expect(out).toContain('<a href="/blog?page=2" aria-current="page" aria-label="Page 2">2</a>');
    expect(out).toContain('<a href="/blog?page=3" rel="next">Next</a>');
    expect(out).toContain("Page 2 of 3");
  });

  it("lists the summary its editor wrote, never one derived from the text (ADR 0046)", () => {
    const derived = entry(
      { title: "Two" },
      {
        collection: "posts",
        preview: { summary: "From the body", summarySource: "derived", image: null },
      },
    );
    const out = render("home", { path: "/blog", listing: listing([derived]) }, postFields);
    expect(out).toContain(">Two</a>");
    expect(out).not.toContain("From the body");
  });

  it("a term's page names its taxonomy and its term", () => {
    const out = render("taxonomy", {
      path: "/categories/news",
      listing: listing([], 1, 1, "Category"),
      term: {
        name: "News",
        slug: "news",
        taxonomy: "categories",
        description: "What happened",
        url: "/categories/news",
      },
    });
    expect(out).toContain(
      '<p class="eyebrow">Category</p><h1>News</h1><p class="term-description">What happened</p>',
    );
  });

  it("filters with a plain form that works without JavaScript", () => {
    const out = render("archive", {
      path: "/products",
      listing: {
        ...listing([], 1, 1, "Products"),
        filterFields: [{ name: "price", label: "Price", type: "number", filterable: true }],
        filters: { "filter.price.min": "100" },
      },
    });
    expect(out).toContain('<form method="get" action="/products"><fieldset><legend>Price</legend>');
    expect(out).toContain('<input name="filter.price.min" type="number" step="any" value="100">');
    expect(out).toContain(
      '<button type="submit">Apply filters</button><a href="/products">Clear filters</a>',
    );
  });
});

describe("the layout and the 404", () => {
  it("has a skip link, landmarks, labelled menus, the current page marked, and the menu island", () => {
    const data = themeData(
      {
        site: SITE,
        path: "/about",
        menus: {
          header: [
            { label: "Home", url: "/", children: [] },
            { label: "About", url: "/about", children: [] },
          ],
          footer: [],
        },
      },
      sources(bookFields),
    );
    const out = theme.engine
      .render("layout", { ...data, content: SafeHtml.trusted("<p>Body</p>") }, context())
      .replace(/>\s+</g, "><");
    expect(out.startsWith('<a class="skip-link" href="#content">Skip to content</a><header')).toBe(
      true,
    );
    // A plain <nav> for wide screens; a <details> for small ones, which the island enhances.
    expect(out).toContain('<nav class="menu menu-header" aria-label="Main">');
    expect(out).toContain('<div data-cms-island="menu-toggle" data-cms-mount data-cms-props="{}">');
    expect(out).toContain(
      '<details class="nav-mobile"><summary>Menu</summary><nav class="menu" aria-label="Main"><ul><li><a href="/">Home</a></li><li><a href="/about" aria-current="page">About</a></li></ul></nav></details>',
    );
    expect(out).toContain('<main id="content" class="wrap" tabindex="-1"><p>Body</p></main>');
    // An empty footer menu renders no navigation.
    expect(out).not.toContain('aria-label="Footer"');
    expect(out).not.toContain("style=");
  });

  it("shows the site's logo in place of its name, the theme's footer text, and the site's social links", () => {
    const layout = (site: ThemeDataInput["site"], settings: Record<string, unknown> = {}) =>
      theme.engine
        .render(
          "layout",
          {
            ...themeData({ site, path: "/", menus: {}, settings }, sources(bookFields)),
            content: SafeHtml.trusted("<p>Body</p>"),
          },
          context(site.locale),
        )
        .replace(/>\s+</g, "><");
    const plain = layout(SITE);
    expect(plain).toContain('<a class="site-name" href="https://example.com/">Site</a>');
    expect(plain).not.toContain("site-footer-text");
    expect(plain).not.toContain("social-links");

    const dressed = layout(
      {
        ...SITE,
        locale: "es",
        logo: image.id,
        social: [
          { network: "instagram", url: "https://instagram.com/site" },
          { network: "other", url: "https://mastodon.social/@site", label: "<Mastodon>" },
        ],
      },
      { footer_text: "Calle 1\n<b>Caracas</b>" },
    );
    expect(dressed).toMatch(
      /<a class="site-name" href="https:\/\/example.com\/"><img class="site-logo" src="[^"]+" alt="Site"( width="\d+" height="\d+")?><\/a>/,
    );
    expect(dressed).toContain(
      '<p class="site-footer-text">Calle 1\n&lt;b&gt;Caracas&lt;/b&gt;</p><ul class="social-links" aria-label="Redes sociales"><li><a href="https://instagram.com/site" rel="me noopener">Instagram</a></li><li><a href="https://mastodon.social/@site" rel="me noopener">&lt;Mastodon&gt;</a></li></ul>',
    );
  });

  it("the 404 says the page is not found and links home", () => {
    expect(render("404", { path: "/nope" })).toBe(
      '<section class="not-found"><h1>Page not found</h1><p>The page you are looking for does not exist or has moved.</p><p><a href="https://example.com/">Go to the home page</a></p></section>',
    );
  });
});
