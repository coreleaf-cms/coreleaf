import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createThemeEngine,
  THEME_LIMITS,
  type THEME_TAGS,
  type ThemeLimits,
  ThemeRenderError,
} from "./engine.ts";
import type { ThemeRenderContext } from "./filters.ts";
import { SafeHtml } from "./safe-html.ts";

const context: ThemeRenderContext = {
  locale: "en",
  timeZone: "UTC",
  strings: { defaultLocale: "en", byLocale: { en: {} } },
  assetUrl: () => null,
};

function render(
  source: string,
  data: Record<string, unknown> = {},
  options: { files?: Record<string, string>; limits?: ThemeLimits; page?: ThemeRenderContext } = {},
): string {
  const engine = createThemeEngine(
    { "page.liquid": source, ...options.files },
    options.limits ?? THEME_LIMITS,
  );
  return engine.render("page", data, options.page ?? context);
}

function failure(run: () => unknown): ThemeRenderError {
  try {
    run();
  } catch (error) {
    if (error instanceof ThemeRenderError) return error;
    throw error;
  }
  throw new Error("It rendered");
}

describe("The theme engine's escaping", () => {
  it("escapes every value a template prints, HTML a contributor typed in a text field too", () => {
    const html = '<script>alert(1)</script><img src=x onerror="alert(2)">';
    expect(render("<p>{{ post.subtitle }}</p>", { post: { subtitle: html } })).toBe(
      "<p>&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=&#34;alert(2)&#34;&gt;</p>",
    );
    expect(render("{{ value | upcase }}", { value: "<b>" })).toBe("&lt;B&gt;");
    expect(render("{% assign x = value %}{{ x }}", { value: "<b>" })).toBe("&lt;b&gt;");
    expect(render("{% echo value %}", { value: "<b>" })).toBe("&lt;b&gt;");
  });

  it("prints the core's SafeHtml as it is, and escapes it once a filter makes it text", () => {
    const body = SafeHtml.trusted("<p>Hello <strong>you</strong></p>");
    expect(render("{{ post.body }}", { post: { body } })).toBe("<p>Hello <strong>you</strong></p>");
    expect(render('{{ post.body | append: "" }}', { post: { body } })).toBe(
      "&lt;p&gt;Hello &lt;strong&gt;you&lt;/strong&gt;&lt;/p&gt;",
    );
  });

  it("refuses the raw filter like an unknown one, and keeps the raw tag's literal text", () => {
    const error = failure(() => render("{{ value | raw }}", { value: "<b>" }));
    expect(error.kind).toBe("template");
    expect(error.message).toContain('The filter "raw" is not available to themes');
    expect(render("{% raw %}{{ not a variable }}{% endraw %}")).toBe("{{ not a variable }}");
  });
});

describe("The theme engine's configuration", () => {
  it("reads only the data's own properties, never a prototype's (ownPropertyOnly)", () => {
    const post = Object.create({ secret: "inherited" }) as Record<string, unknown>;
    post["title"] = "Own";
    expect(render("{{ post.title }}|{{ post.secret }}|{{ post.constructor }}", { post })).toBe(
      "Own||",
    );
  });

  it("fails on an unknown filter (strictFilters), and prints nothing for an unknown variable", () => {
    expect(failure(() => render("{{ 'x' | nope }}")).message).toContain("nope");
    expect(render("[{{ missing }}][{{ post.missing.deeper }}]", { post: {} })).toBe("[][]");
  });

  it("refuses include, which shares the caller's scope, and renders a part with render", () => {
    const files = { "card.liquid": "<b>{{ title }}</b>{{ secret }}" };
    expect(
      render(
        '{% render "card", title: post.title %}',
        { post: { title: "Hi" }, secret: "s" },
        {
          files,
        },
      ),
    ).toBe("<b>Hi</b>");
    const error = failure(() => render('{% include "card" %}', {}, { files }));
    expect(error.message).toContain('The tag "include" is not available to themes');
  });

  it("parses every tag of its closed list", () => {
    const uses: Record<(typeof THEME_TAGS)[number], string> = {
      "#": "{% # a comment %}",
      assign: "{% assign a = 1 %}",
      block: "{% block b %}{% endblock %}",
      break: "{% for i in (1..2) %}{% break %}{% endfor %}",
      capture: "{% capture c %}x{% endcapture %}",
      case: "{% case 1 %}{% when 1 %}one{% endcase %}",
      comment: "{% comment %}x{% endcomment %}",
      continue: "{% for i in (1..2) %}{% continue %}{% endfor %}",
      cycle: "{% cycle 'a', 'b' %}",
      data: '{%- data -%}{ "a": { "menu": "header" } }{%- enddata -%}',
      decrement: "{% decrement d %}",
      echo: "{% echo 'e' %}",
      for: "{% for i in (1..1) %}{{ i }}{% endfor %}",
      if: "{% if true %}y{% endif %}",
      increment: "{% increment n %}",
      // Needs a declared island: its own tests cover it.
      island: "",
      layout: "",
      liquid: "{% liquid\n assign l = 1\n%}",
      raw: "{% raw %}{% endraw %}",
      render: "",
      tablerow: "{% tablerow i in (1..1) %}{{ i }}{% endtablerow %}",
      unless: "{% unless false %}u{% endunless %}",
    };
    for (const source of Object.values(uses)) expect(() => render(source)).not.toThrow();
    expect(render(`${uses.data}after`)).toBe("after");
    expect(
      render(
        '{% layout "frame" %}{% block main %}in{% endblock %}',
        {},
        {
          files: { "frame.liquid": "[{% block main %}{% endblock %}]" },
        },
      ),
    ).toBe("[in]");
  });

  it("never reads the disk: a file beside the process is not a theme's file (templates)", () => {
    const beside = join(process.cwd(), "theme-engine-probe.liquid");
    writeFileSync(beside, "from the disk");
    try {
      expect(() => render('{% render "theme-engine-probe" %}')).toThrow(ThemeRenderError);
      expect(() => createThemeEngine({}).render("theme-engine-probe", {}, context)).toThrow(
        'The theme has no file "theme-engine-probe"',
      );
    } finally {
      rmSync(beside);
    }
  });
});

describe("The theme engine's analysis (ADR 0027, amended)", () => {
  it("names every variable path of a file, the loops' and the parts' too", () => {
    const engine = createThemeEngine({
      "templates/home.liquid":
        '{% for post in listing.items %}{% render "card", entry: post %}{% endfor %}',
      "card.liquid": "{{ entry.terms.tags.first.name }}",
      "broken.liquid": '{% render "missing" %}',
    });
    expect(engine.paths("templates/home")).toEqual(
      expect.arrayContaining([
        ["listing", "items"],
        ["entry", "terms", "tags", "first", "name"],
      ]),
    );
    // Only what it reads itself, for `cms check`: the loop's and the part's are not the data's.
    expect(engine.variables("templates/home")).toEqual([["listing", "items"]]);
    expect(engine.paths("broken")).toBeNull();
  });
});

describe("The theme engine's limits", () => {
  const small: ThemeLimits = { parseLimit: 200, renderLimit: 20, memoryLimit: 10_000 };

  it("has the values of ADR 0058", () => {
    expect(THEME_LIMITS).toEqual({
      parseLimit: 1_000_000,
      renderLimit: 250,
      memoryLimit: 10_000_000,
    });
  });

  it("stops a template longer than parseLimit, its parts counted", () => {
    const error = failure(() =>
      render(
        '{% render "long" %}',
        {},
        { files: { "long.liquid": "x".repeat(300) }, limits: small },
      ),
    );
    expect([error.kind, error.limit, error.template]).toEqual(["limit", "parseLimit", "page"]);
  });

  it("stops a loop past renderLimit, and the next render is not affected", () => {
    const engine = createThemeEngine(
      {
        "loop.liquid":
          "{% for i in (1..5000) %}{% for j in (1..5000) %}{{ j }}{% endfor %}{% endfor %}",
        "fine.liquid": "fine",
      },
      { ...THEME_LIMITS, renderLimit: small.renderLimit },
    );
    const error = failure(() => engine.render("loop", {}, context));
    expect([error.kind, error.limit]).toEqual(["limit", "renderLimit"]);
    expect(error.message).toBe('The template "loop" went past the theme\'s renderLimit (20)');
    expect(engine.render("fine", {}, context)).toBe("fine");
  });

  it("stops what builds more than memoryLimit", () => {
    const doubling =
      '{% assign list = "1,2,3" | split: "," %}{% for i in (1..32) %}{% assign list = list | concat: list %}{% endfor %}';
    const error = failure(() =>
      render(doubling, {}, { limits: { ...small, parseLimit: THEME_LIMITS.parseLimit } }),
    );
    expect([error.kind, error.limit]).toEqual(["limit", "memoryLimit"]);
  });
});

describe("The core's filters", () => {
  const at = "2026-12-21T02:30:00.000Z";

  it("formats a date in the site's locale and time zone, never the server's", () => {
    const caracas = { ...context, locale: "es", timeZone: "America/Caracas" };
    expect(render("{{ d | date }}", { d: at })).toBe("December 21, 2026");
    expect(render("{{ d | date }}", { d: at }, { page: caracas })).toBe("20 de diciembre de 2026");
    expect(render('{{ d | date: "short", "short" }}', { d: at }, { page: caracas })).toBe(
      "20/12/26, 22:30",
    );
    expect(render('{{ d | date: "nonsense" }}|{{ x | date }}', { d: at, x: "not a date" })).toBe(
      "December 21, 2026|",
    );
    expect(render("{{ d | date_to_xmlschema }}", { d: at })).toBe("2026-12-21T02:30:00+00:00");
  });

  it("shows a date field's day as it is: no time zone moves a day of the calendar", () => {
    const caracas = { ...context, locale: "es", timeZone: "America/Caracas" };
    expect(
      render(
        '{{ d | date }}|{{ d | date: "short", "short" }}',
        { d: "2026-12-09" },
        { page: caracas },
      ),
    ).toBe("9 de diciembre de 2026|9/12/26");
  });

  it("formats a number in the site's locale, grouped from five digits, with exact decimals", () => {
    const spanish = { ...context, locale: "es" };
    expect(
      render("{{ a | number }}|{{ b | number }}|{{ c | number: 2 }}", {
        a: 2026,
        b: 12500,
        c: "1250.5",
      }),
    ).toBe("2026|12,500|1250.50");
    expect(
      render(
        "{{ c | number: 2 }}|{{ x | number }}|{{ y | number }}",
        { c: 12500.5, x: "1e9", y: "abc" },
        { page: spanish },
      ),
    ).toBe("12.500,50||");
  });

  it("translates a theme's string, falling back to its language, then the theme's default", () => {
    const page: ThemeRenderContext = {
      ...context,
      locale: "es-VE",
      strings: {
        defaultLocale: "en",
        byLocale: {
          en: { "footer.rights": "© {year} {site}", "nav.more": "More", only: "<b>bold</b>" },
          es: { "footer.rights": "© {year} {site}. Derechos reservados." },
        },
      },
    };
    expect(render('{{ "footer.rights" | t: year: 2026, site: s }}', { s: "A&B" }, { page })).toBe(
      "© 2026 A&amp;B. Derechos reservados.",
    );
    expect(render('{{ "nav.more" | t }}|{{ "missing.key" | t }}', {}, { page })).toBe(
      "More|missing.key",
    );
    expect(render('{{ "only" | t }}', {}, { page })).toBe("&lt;b&gt;bold&lt;/b&gt;");
  });

  it("gives the URL of a theme's asset, and nothing for a file it does not have", () => {
    const page = {
      ...context,
      assetUrl: (path: string) =>
        path === "./styles.css" ? "/assets/theme/1.0.0/styles.css" : null,
    };
    expect(
      render('{{ "./styles.css" | asset_url }}|{{ "nope.css" | asset_url }}', {}, { page }),
    ).toBe("/assets/theme/1.0.0/styles.css|");
  });
});
