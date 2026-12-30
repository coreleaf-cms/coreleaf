import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  compileLiquidTheme,
  dataBlockQueries,
  LIQUID_THEME_LIMITS,
  readLiquidThemeFiles,
  readsOf,
  showsText,
  templateReads,
} from "./liquid-theme.ts";

const manifest = {
  defaultLocale: "en",
  islands: {},
  menuLocations: {},
  namedTemplates: { pages: { author: { label: "Author", translations: {} } } },
};

/** A small theme that uses every kind of file. */
const GOOD: Readonly<Record<string, string>> = {
  "layout.liquid":
    '{%- data -%}{ "footer": { "menu": "footer" } }{%- enddata -%}\n<header>{{ site.name }}</header>{{ content }}{% for item in footer.items %}{{ item.label }}{% endfor %}',
  "templates/index.liquid": "<h1>{{ page.title }}</h1>{{ page.body }}",
  "templates/home.liquid":
    '{%- data -%}\n{ "posts": { "entries": "posts", "limit": 6, "order": { "by": "published_at", "direction": "desc" } } }\n{%- enddata -%}\n{% for post in posts %}{% render "card", entry: post %}{% endfor %}{{ "more" | t }}',
  "templates/single-posts.liquid":
    "<h1>{{ post.title }}</h1>{{ post.published_at | date }}{{ post.image | image_tag }}{% for tag in post.terms.tags %}{{ tag.name }}{% endfor %}",
  "templates/pages/author.liquid": '{% render "card", entry: page %}',
  "parts/card.liquid":
    '<a href="{{ entry.url }}">{{ entry.title }}</a>{% render "meta/date", at: entry.published_at %}',
  "parts/meta/date.liquid": "{{ at | date }}",
  "locales/en.json": '{ "more": "More" }',
  "locales/es.json": '{ "more": "Más" }',
};

const compile = (files: Readonly<Record<string, string>>, over: object = {}) =>
  compileLiquidTheme(new Map(Object.entries(files)), { ...manifest, ...over });

const messages = (result: { problems: readonly { file: string; message: string }[] }) =>
  result.problems.map((found) => `${found.file}: ${found.message}`);

describe("A Liquid theme, compiled", () => {
  it("finds its templates by their files, and its queries in their data blocks", () => {
    const result = compile(GOOD);
    expect(messages(result)).toEqual([]);
    expect(result.warnings).toEqual([]);
    const theme = result.theme;
    expect(theme?.templates.hasTemplate("index")).toBe(true);
    expect(theme?.templates.hasTemplate("single-posts")).toBe(true);
    expect(theme?.templates.hasTemplate("single")).toBe(false);
    expect(theme?.templates.hasNamedTemplate("pages", "author")).toBe(true);
    expect(theme?.queries("templates/home")).toEqual({
      posts: {
        kind: "entries",
        collection: "posts",
        limit: 6,
        order: { by: "publishedAt", direction: "desc" },
        terms: {},
        paginate: false,
        expand: [],
        related: [],
        fields: [],
      },
    });
    expect(theme?.queries("layout")).toEqual({ footer: { kind: "menu", location: "footer" } });
    expect(theme?.queries("templates/index")).toEqual({});
    expect(theme?.strings.byLocale["es"]).toEqual({ more: "Más" });
  });

  it("takes templates/500.liquid as the error page, outside the hierarchy", () => {
    const result = compile({ ...GOOD, "templates/500.liquid": "<p>{{ error.status }}</p>" });
    expect(result.problems).toEqual([]);
    expect(result.theme?.engine.has("templates/500")).toBe(true);
    expect(result.theme?.templates.hasTemplate("500")).toBe(false);
  });

  it("renders a template with its parts, the data block printing nothing", () => {
    const theme = compile(GOOD).theme;
    const html = theme?.engine.render(
      "templates/home",
      { posts: [{ title: "Hi", url: "/hi", published_at: null }] },
      {
        locale: "es",
        timeZone: "UTC",
        strings: theme.strings,
        assetUrl: () => null,
      },
    );
    expect(html).toBe('<a href="/hi">Hi</a>Más');
  });

  it("is the same compiled theme for the same files, and another for a change", () => {
    const first = compile(GOOD).theme;
    expect(compile({ ...GOOD }).theme).toBe(first);
    const changed = compile({
      ...GOOD,
      "templates/index.liquid": "<h1>{{ page.title }}!</h1>",
    }).theme;
    expect(changed).not.toBe(first);
    expect(changed?.hash).not.toBe(first?.hash);
  });

  it.each<[string, Readonly<Record<string, string>>, string]>([
    [
      "a named template theme.json does not declare",
      { "templates/posts/wide.liquid": "x" },
      "templates/posts/wide.liquid: theme.json namedTemplates does not declare it",
    ],
    [
      "a template under a name it cannot have",
      { "templates/Single.liquid": "x" },
      "templates/Single.liquid: Not a template's name",
    ],
    [
      "a syntax error, with its line",
      { "templates/index.liquid": "<h1>\n{% if page %}\nno end" },
      "templates/index.liquid: tag {% if page %} not closed",
    ],
    [
      "an unknown filter",
      { "templates/index.liquid": "{{ page.title | shout }}" },
      "undefined filter: shout",
    ],
    [
      "include",
      { "templates/index.liquid": '{% include "card" %}' },
      'The tag "include" is not available to themes',
    ],
    ["the raw filter", { "templates/index.liquid": "{{ page.title | raw }}" }, ""],
    [
      "a missing part",
      { "templates/index.liquid": '{% render "nope" %}' },
      'templates/index.liquid: {% render "nope" %}: parts/nope.liquid is missing',
    ],
    [
      "a part named by a variable",
      { "templates/index.liquid": "{% render which %}" },
      "a part is named in quotes",
    ],
    [
      "parts that render each other",
      { "parts/a.liquid": '{% render "b" %}', "parts/b.liquid": '{% render "a" %}' },
      "Parts render each other in a loop: a → b → a",
    ],
    [
      "a data block that is not first",
      { "templates/index.liquid": '<h1>x</h1>{% data %}{ "m": { "menu": "main" } }{% enddata %}' },
      "The data block goes first",
    ],
    [
      "a data block twice",
      {
        "templates/index.liquid":
          '{% data %}{ "m": { "menu": "a" } }{% enddata %}{% data %}{}{% enddata %}',
      },
      "one data block at most",
    ],
    [
      "a data block in YAML",
      { "templates/index.liquid": "{% data %}\nposts:\n  entries: posts\n{% enddata %}" },
      "The data block is not JSON",
    ],
    [
      "a data block in a part",
      { "parts/card.liquid": '{% data %}{ "m": { "menu": "a" } }{% enddata %}x' },
      "A part has no data block",
    ],
    [
      "a query of no kind",
      { "templates/index.liquid": '{% data %}{ "posts": { "fetch": "https://x" } }{% enddata %}' },
      '"posts": not a query',
    ],
    [
      "a name the core gives",
      { "templates/index.liquid": '{% data %}{ "page": { "menu": "a" } }{% enddata %}' },
      '"page": the core gives every template that name',
    ],
    [
      "a name in camelCase",
      { "templates/index.liquid": '{% data %}{ "latestPosts": { "menu": "a" } }{% enddata %}' },
      "a data name is snake_case",
    ],
    [
      "too many entries",
      {
        "templates/index.liquid":
          '{% data %}{ "p": { "entries": "posts", "limit": 500 } }{% enddata %}',
      },
      "Data block:",
    ],
    [
      "two paginated queries, with the layout's",
      {
        "layout.liquid":
          '{% data %}{ "a": { "entries": "posts", "paginate": true } }{% enddata %}{{ content }}',
        "templates/index.liquid":
          '{% data %}{ "b": { "entries": "posts", "paginate": true } }{% enddata %}',
      },
      "Data block:",
    ],
    [
      "a locale that is not flat strings",
      { "locales/en.json": '{ "nested": { "a": "b" } }' },
      "locales/en.json: A locale's file maps keys to strings, flat",
    ],
    [
      "a locale file of no locale",
      { "locales/en_US.json": "{}" },
      "locales/en_US.json: Not a locale's file",
    ],
  ])("refuses %s", (_, change, message) => {
    const result = compile({ ...GOOD, ...change });
    expect(result.theme).toBeNull();
    expect(messages(result).join("\n")).toContain(message);
  });

  it("refuses a theme without an index template", () => {
    const { "templates/index.liquid": _, ...rest } = GOOD;
    expect(messages(compile(rest))).toContain(
      "templates/index.liquid: Missing: every theme has an index template",
    );
  });

  it("gives the line of a syntax error", () => {
    const result = compile({ ...GOOD, "templates/index.liquid": "<h1>\n{% if page %}\nno end" });
    expect(result.problems[0]).toMatchObject({ file: "templates/index.liquid", line: 2 });
  });

  it("refuses a named template theme.json declares without its file", () => {
    const { "templates/pages/author.liquid": _, ...rest } = GOOD;
    expect(messages(compile(rest))).toEqual([
      "theme.json namedTemplates: templates/pages/author.liquid is missing",
    ]);
  });

  it("warns of a variable the data model does not have, and a translation a locale lacks", () => {
    const result = compile({
      ...GOOD,
      "templates/index.liquid":
        '{% if page.titel %}{{ page.titel }}{% endif %}{{ user.name }}{{ "missing" | t }}{% assign x = page.title %}{{ x }}',
    });
    expect(result.theme).not.toBeNull();
    expect(result.warnings.map((found) => `${found.file}: ${found.message}`)).toEqual([
      'templates/index.liquid: "missing" is not in locales/en.json',
      'templates/index.liquid: "missing" is not in locales/es.json',
      "templates/index.liquid: page.titel is not in the theme data (see the reference)",
      "templates/index.liquid: user.name is not in the theme data (see the reference)",
    ]);
  });

  it("checks 500.liquid against what it receives: the site and the status, no layout, no page", () => {
    const only =
      "which only receives site.name, site.tagline, site.url, site.locale, site.time_zone and error.status";
    const result = compile({
      ...GOOD,
      "parts/head.liquid": "<title>{{ page.title }}</title>",
      "templates/500.liquid":
        '<p>{{ site.name }} {{ site.time_zone }}: {{ error.status }}</p>{{ site.logo.url }}{{ settings.footer }}{{ menus.header }}{{ footer.items }}{% render "head", page: page %}',
      // The same part, given a page where there is one: nothing to say.
      "templates/single-posts.liquid": '{% render "head", page: post %}{{ post.title }}',
      // `error` is the error page's alone.
      "templates/index.liquid": "<h1>{{ page.title }}</h1>{{ error.status }}",
    });
    expect(result.theme).not.toBeNull();
    expect(result.warnings.map((found) => `${found.file}: ${found.message}`)).toEqual([
      "templates/index.liquid: error.status is not in the theme data (see the reference)",
      `templates/500.liquid: site.logo.url is not available in 500.liquid, ${only}`,
      `templates/500.liquid: settings.footer is not available in 500.liquid, ${only}`,
      `templates/500.liquid: menus.header is not available in 500.liquid, ${only}`,
      // A name the layout's data block gives: the error page has no layout around it.
      `templates/500.liquid: footer.items is not available in 500.liquid, ${only}`,
      `templates/500.liquid: page is not available in 500.liquid, ${only}`,
    ]);
  });

  it("warns that 500.liquid runs no data block and mounts no island", () => {
    const result = compile(
      {
        ...GOOD,
        "templates/500.liquid":
          '{%- data -%}{ "latest": { "entries": "posts", "limit": 2 } }{%- enddata -%}{% for post in latest %}{{ post.title }}{% endfor %}{% island "menu" %}<b>Menu</b>{% endisland %}',
      },
      { islands: { menu: { script: "./menu.js", load: "now", props: {} } } },
    );
    expect(result.theme).not.toBeNull();
    expect(result.warnings.map((found) => `${found.file}: ${found.message}`)).toEqual([
      "templates/500.liquid: 500.liquid runs no queries: its data block is never run, and its results are always empty",
      "templates/500.liquid: An island in 500.liquid never mounts: the error page loads no island scripts, and shows its HTML as it is",
      "templates/500.liquid: latest is not available in 500.liquid, which only receives site.name, site.tagline, site.url, site.locale, site.time_zone and error.status",
    ]);
  });

  it("warns of a setting the template reads that theme.json does not declare", () => {
    const result = compile(
      { ...GOOD, "templates/index.liquid": "{{ settings.footer_text }}{{ settings.footer_txt }}" },
      { settings: [{ name: "footer_text", label: "Footer", type: "text", required: false }] },
    );
    expect(result.theme).not.toBeNull();
    expect(result.warnings.map((found) => `${found.file}: ${found.message}`)).toEqual([
      'templates/index.liquid: settings.footer_txt is not declared in theme.json "settings"',
    ]);
  });

  it("warns of a file asset_url names that theme.json does not list by that path", () => {
    const result = compile(
      {
        ...GOOD,
        "templates/index.liquid":
          '{{ "./styles.css" | asset_url }}{{ "styles.css" | asset_url }}{{ "./missing.png" | asset_url }}',
      },
      { assets: [{ path: "./styles.css" }] },
    );
    expect(result.theme).not.toBeNull();
    expect(result.warnings.map((found) => `${found.file}:${found.line}: ${found.message}`)).toEqual(
      [
        'templates/index.liquid:1: "styles.css" | asset_url gives nothing: name the file as theme.json "assets" lists it, "./styles.css"',
        'templates/index.liquid:1: "./missing.png" | asset_url gives nothing: the file is not in theme.json "assets"',
      ],
    );
  });

  it("warns of image_tag's priority: an unknown value, and high on a lazy image", () => {
    const result = compile({
      ...GOOD,
      "templates/index.liquid": [
        '{{ page.image | image_tag: sizes: "(min-width: 40rem) 40rem, 100vw", fetchpriority: "high" }}',
        '{{ page.image | image_tag: fetchpriority: "high", loading: "lazy" }}',
        '{{ page.image | image_tag: fetchpriority: "urgent" }}',
        '{{ page.image | image_tag: fetchpriority: "low", loading: "lazy" }}',
      ].join("\n"),
    });
    expect(result.theme).not.toBeNull();
    expect(result.warnings.map((found) => `${found.file}:${found.line}: ${found.message}`)).toEqual(
      [
        'templates/index.liquid:2: image_tag asks for fetchpriority "high" and loading "lazy": the browser waits to load an image it should load first. Remove loading: "lazy" from the page\'s main image',
        'templates/index.liquid:3: image_tag\'s fetchpriority "urgent" is ignored: write "high", "low" or "auto"',
      ],
    );
  });

  it("warns that the default locale's strings are missing when a template translates", () => {
    const { "locales/en.json": _, ...rest } = GOOD;
    const result = compile(rest);
    expect(result.warnings.map((found) => found.file)).toContain("locales/en.json");
  });
});

describe("What a template shows besides its entry (0.6.1)", () => {
  it("is sure the text is hidden only when no path of the entry may show it", () => {
    // Shown: its body, its fields whole or by name, its list of fields, its summary.
    for (const path of [
      ["page", "body"],
      ["post", "body"],
      ["page", "fields", "long_text"],
      ["page", "fields"],
      ["page", "fields", "*"],
      ["page", "field_list"],
      ["page", "summary"],
    ]) {
      expect(showsText([path], "longText"), path.join(".")).toBe(true);
    }
    // In doubt: passed whole, read by a computed key, or an analysis that failed.
    expect(showsText([["page"]], "body")).toBe(true);
    expect(showsText([["page", "*"]], "body")).toBe(true);
    expect(showsText(null, "body")).toBe(true);
    // Hidden: other fields of the page, and anything of other names.
    expect(
      showsText(
        [
          ["page", "title"],
          ["page", "fields", "subtitle"],
          ["item", "body"],
          ["listing", "items"],
        ],
        "body",
      ),
    ).toBe(false);
  });

  it("lists the singletons and collections a data block queries, once each", () => {
    expect(
      templateReads({
        a: { kind: "singleton", slug: "contact" },
        b: { kind: "entries", collection: "posts" },
        c: { kind: "entry", collection: "team", ref: { slug: "ada" } },
        d: { kind: "entries", collection: "posts" },
        e: { kind: "menu", location: "header" },
        f: { kind: "terms", taxonomy: "tags" },
      } as never),
    ).toEqual({ singletons: ["contact"], collections: ["posts", "team"] });
  });
});

describe("What a template reads that costs queries (ADR 0027, amended)", () => {
  it("counts terms below any root but the page's own, and previous or next under any name", () => {
    expect(readsOf([["page", "terms", "tags"]])).toEqual({
      terms: false,
      neighbors: false,
      listingUrl: false,
    });
    expect(readsOf([["post", "terms", "tags"]])).toEqual({
      terms: true,
      neighbors: false,
      listingUrl: false,
    });
    expect(readsOf([["page", "previous", "terms"]])).toEqual({
      terms: true,
      neighbors: true,
      listingUrl: false,
    });
    expect(readsOf([["older", "next", "url"]])).toEqual({
      terms: false,
      neighbors: true,
      listingUrl: false,
    });
    expect(readsOf([["terms"], ["listing", "previous_url"]])).toEqual({
      terms: false,
      neighbors: false,
      listingUrl: false,
    });
    expect(readsOf([["post", "listing_url"]])).toEqual({
      terms: false,
      neighbors: false,
      listingUrl: true,
    });
    // An analysis that failed reads everything: the page never misses its data.
    expect(readsOf(null)).toEqual({ terms: true, neighbors: true, listingUrl: true });
  });

  it("follows the template, the layout and the parts they render", () => {
    const theme = compile({
      ...GOOD,
      "templates/home.liquid":
        '{% for post in listing.items %}{% render "card", entry: post %}{% endfor %}',
      "parts/card.liquid": "{% for tag in entry.terms.tags %}{{ tag.name }}{% endfor %}",
      "templates/single-posts.liquid": "<h1>{{ post.title }}</h1>",
      "templates/index.liquid": "<h1>{{ page.title }}</h1>{{ page.terms.tags.size }}",
      "layout.liquid": "{{ content }}{% if page.next %}{{ page.next.title }}{% endif %}",
    }).theme;
    expect(theme?.reads("templates/home")).toEqual({
      terms: true,
      neighbors: true,
      listingUrl: false,
    });
    expect(theme?.reads("templates/index")).toEqual({
      terms: false,
      neighbors: true,
      listingUrl: false,
    });
    const plain = compile({
      ...GOOD,
      "layout.liquid": "{{ content }}",
      "templates/single-posts.liquid": "<h1>{{ post.title }}</h1>",
    }).theme;
    expect(plain?.reads("templates/single-posts")).toEqual({
      terms: false,
      neighbors: false,
      listingUrl: false,
    });
    expect(plain?.reads("templates/home")).toEqual({
      terms: false,
      neighbors: false,
      listingUrl: false,
    });
  });
});

describe("A data block's queries", () => {
  it("turns each kind into a query of q, its names into the schema's", () => {
    const { queries, problems } = dataBlockQueries({
      latest: {
        entries: "posts",
        paginate: true,
        terms: { tags: ["sun"] },
        expand: ["related_posts"],
      },
      about: { entry: "pages", slug: "about" },
      footer: { singleton: "footer" },
      main: { menu: "main" },
      tags: { terms: "tags" },
    });
    expect(problems).toEqual([]);
    expect(queries).toMatchObject({
      latest: {
        kind: "entries",
        paginate: true,
        terms: { tags: ["sun"] },
        expand: ["relatedPosts"],
      },
      about: { kind: "entry", collection: "pages", ref: { slug: "about" } },
      footer: { kind: "singleton", slug: "footer" },
      main: { kind: "menu", location: "main" },
      tags: { kind: "terms", taxonomy: "tags" },
    });
  });

  it("turns its filters into a query's filters and relation filters (ADR 0027)", () => {
    const { queries, problems } = dataBlockQueries({
      products: {
        entries: "products",
        filters: [
          { field: "species", op: "relates", to: "page" },
          { field: "made_by", op: "relates", to: { slug: "acme" } },
          { field: "kind", op: "any", values: ["drops", "tablets"] },
          { field: "price", op: "range", min: "5" },
          { field: "on_sale", op: "boolean", value: true },
        ],
        fields: ["sku", "made_by"],
      },
    });
    expect(problems).toEqual([]);
    expect(queries["products"]).toMatchObject({
      kind: "entries",
      fields: ["sku", "madeBy"],
      related: [
        { field: "species", to: "page" },
        { field: "madeBy", to: { slug: "acme" } },
      ],
      filters: {
        "filter.kind": ["drops", "tablets"],
        "filter.price.min": ["5"],
        "filter.onSale": ["true"],
      },
    });
    const wrong = dataBlockQueries({
      twice: {
        entries: "products",
        filters: [
          { field: "kind", op: "any", values: ["a"] },
          { field: "kind", op: "any", values: ["b"] },
        ],
      },
      open: { entries: "products", filters: [{ field: "price", op: "range" }] },
      unknown: { entries: "products", filters: [{ field: "kind", op: "near", values: ["a"] }] },
      camel: { entries: "products", filters: [{ field: "madeBy", op: "relates", to: "page" }] },
    });
    expect(wrong.problems).toHaveLength(4);
    expect(wrong.problems.join("\n")).toMatch(/"kind" is filtered twice/);
    expect(wrong.problems.join("\n")).toMatch(/needs min, max or both/);
  });

  it("refuses a query related to the page in a template that never shows an entry", () => {
    const related =
      '{%- data -%}{ "items": { "entries": "posts", "filters": [{ "field": "more", "op": "relates", "to": "page" }] } }{%- enddata -%}{{ items.size }}';
    const result = compileLiquidTheme(
      new Map(
        Object.entries({
          ...GOOD,
          "templates/archive-posts.liquid": related,
          "templates/single-posts.liquid": related,
        }),
      ),
      manifest,
    );
    expect(messages(result)).toEqual([
      'templates/archive-posts.liquid: Data block: "items" relates to "page", but this template never shows an entry',
    ]);
  });
});

describe("A Liquid theme's files, read", () => {
  let root = "";
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const folder = (files: Readonly<Record<string, string>>) => {
    root = mkdtempSync(join(tmpdir(), "cms-liquid-"));
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return root;
  };

  it("reads templates, parts, locales and the layout, and nothing else", () => {
    const read = readLiquidThemeFiles(
      folder({ ...GOOD, "theme.json": "{}", "styles.css": "", "assets/x.js": "" }),
    );
    expect(read.problems).toEqual([]);
    expect([...read.files.keys()].sort()).toEqual(Object.keys(GOOD).sort());
  });

  it("refuses a file of another kind, a hidden one, a link and a file too large", () => {
    const dir = folder({
      ...GOOD,
      "templates/notes.md": "",
      "parts/.secret.liquid": "",
      "parts/big.liquid": "x".repeat(LIQUID_THEME_LIMITS.fileBytes + 1),
    });
    symlinkSync("/etc/hosts", join(dir, "parts", "link.liquid"));
    const found = readLiquidThemeFiles(dir).problems.map((p) => `${p.file}: ${p.message}`);
    expect(found).toEqual([
      "templates/notes.md: Only .liquid files go in templates/",
      "parts/.secret.liquid: A hidden file: themes have none",
      "parts/big.liquid: Larger than 256 KiB",
      "parts/link.liquid: A link: themes hold files, not links",
    ]);
  });
});
