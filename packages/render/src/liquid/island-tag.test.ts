import { type ThemeIsland, ThemeIslandSchema } from "@coreleaf/schema/manifests";
import { describe, expect, it } from "vitest";
import { recordPageUse } from "../islands.ts";
import { createThemeEngine, THEME_LIMITS } from "./engine.ts";
import type { ThemeRenderContext } from "./filters.ts";

const context: ThemeRenderContext = {
  locale: "en",
  timeZone: "UTC",
  strings: { defaultLocale: "en", byLocale: {} },
  assetUrl: () => null,
};

const islands: Record<string, ThemeIsland> = {
  menu: ThemeIslandSchema.parse({
    script: "./islands/menu.js",
    props: {
      label: { type: "string", maxLength: 40 },
      items: {
        type: "list",
        max: 3,
        items: { type: "object", fields: { title: { type: "string" }, url: { type: "url" } } },
      },
      open: { type: "boolean", optional: true },
    },
  }),
  gallery: ThemeIslandSchema.parse({
    script: "./islands/gallery.js",
    load: "visible",
    props: { note: { type: "string", maxLength: 10_000, optional: true } },
  }),
};

function engineOf(source: string) {
  return createThemeEngine({ "page.liquid": source }, THEME_LIMITS, islands);
}

function render(source: string, data: Record<string, unknown> = {}, preview = false) {
  return recordPageUse(() =>
    engineOf(source).render(
      "page",
      data,
      preview
        ? { ...context, preview: { islandOff: (island) => `The island "${island}" is off` } }
        : context,
    ),
  );
}

const MENU =
  '{% island "menu", label: label, items: items %}<details><summary>{{ label }}</summary></details>{% endisland %}';

const items = [
  { title: "About", url: "/about", id: "x1", current: true },
  { title: "Docs", url: "https://example.com/docs" },
];

describe("The island tag", () => {
  it("writes the server's HTML in a container with the checked props, and records the island", () => {
    const { value, used } = render(MENU, { label: 'Menu "<b>"', items });
    expect(value).toBe(
      '<div data-cms-island="menu" data-cms-mount data-cms-props="{&quot;label&quot;:&quot;Menu \\&quot;&lt;b&gt;\\&quot;&quot;,&quot;items&quot;:[{&quot;title&quot;:&quot;About&quot;,&quot;url&quot;:&quot;/about&quot;},{&quot;title&quot;:&quot;Docs&quot;,&quot;url&quot;:&quot;https://example.com/docs&quot;}]}">' +
        "<details><summary>Menu &#34;&lt;b&gt;&#34;</summary></details></div>",
    );
    expect([...used.islands]).toEqual(["menu"]);
    expect([...used.mounted]).toEqual(["menu"]);
    expect([...used.deferred]).toEqual([]);
    expect(used.problems).toEqual([]);
  });

  it("sends only the declared fields of an object: the data model's others stay on the server", () => {
    const { value } = render(MENU, { label: "Menu", items });
    expect(value).not.toContain("x1");
    expect(value).not.toContain("current");
  });

  it("marks an island that loads when seen, which is not preloaded", () => {
    const { value, used } = render('{% island "gallery" %}<ul></ul>{% endisland %}');
    expect(value).toBe(
      '<div data-cms-island="gallery" data-cms-mount data-cms-props="{}" data-cms-load="visible"><ul></ul></div>',
    );
    expect([...used.deferred]).toEqual(["gallery"]);
  });

  it("renders the HTML without a container when the props fail, and says why", () => {
    const cases: [Record<string, unknown>, string, string][] = [
      [{ items }, "label", "expected string"],
      [{ label: "x".repeat(41), items }, "label", "longer than 40 characters"],
      [
        { label: "Menu", items: [{ title: "Bad", url: "javascript:alert(1)" }] },
        "items",
        "not a path of the site nor an http(s) address (at 0.url)",
      ],
      [{ label: "Menu", items: [...items, ...items] }, "items", "more than 3 items"],
    ];
    for (const [data, prop, reason] of cases) {
      const { value, used } = render(MENU, data);
      expect(value.startsWith("<details>")).toBe(true);
      expect(used.islands.size).toBe(0);
      expect(used.problems).toEqual([
        { code: "island_props_invalid", island: "menu", prop, message: reason },
      ]);
    }
  });

  it("gives one problem per prop that failed, and never the value", () => {
    const hostile = '<img src=x onerror="alert(1)">'.repeat(3);
    const { used } = render(MENU, { label: hostile, items: [{ title: 1, url: hostile }] });
    expect(used.problems.map((problem) => problem.prop)).toEqual(["label", "items"]);
    for (const problem of used.problems) {
      expect(problem.message).not.toContain("onerror");
      expect(problem.message).not.toContain("<img");
    }
  });

  it("shows the degraded island beside its HTML in the admin's preview only", () => {
    const data = { label: "x".repeat(41), items };
    const preview = render(MENU, data, true).value;
    expect(preview).toBe(
      '<p class="cms-preview-island" role="note">The island &#34;menu&#34; is off: label: longer than 40 characters</p><details><summary>' +
        "x".repeat(41) +
        "</summary></details>",
    );
    expect(render(MENU, data).value).not.toContain("cms-preview-island");
  });

  it("refuses props past 32 KB as JSON", () => {
    const source = '{% island "gallery", note: note %}<p></p>{% endisland %}';
    // JSON writes a control character as six bytes.
    const note = "\u0001".repeat(9_000);
    const { value, used } = render(source, { note });
    expect(value).toBe("<p></p>");
    expect(used.problems[0]?.code).toBe("island_props_too_large");
  });

  it("leaves out an optional prop that is nil", () => {
    const { value } = render('{% island "gallery", note: missing %}{% endisland %}');
    expect(value).toContain('data-cms-props="{}"');
  });

  it("is a problem of the template when the island or a prop is not declared", () => {
    const problem = (source: string) => engineOf(source).problem("page")?.message;
    expect(problem('{% island "nope" %}{% endisland %}')).toContain(
      'Unknown island "nope": declare it in theme.json islands',
    );
    expect(problem('{% island "menu", colour: 1 %}{% endisland %}')).toContain(
      'The island "menu" has no prop "colour"',
    );
    expect(problem("{% island menu %}{% endisland %}")).toContain(
      "The island's name comes first, in quotes",
    );
    expect(problem('{% island "menu" %}<p>')).toContain("not closed");
    expect(problem('{% island "toString" %}{% endisland %}')).toContain("Unknown island");
  });

  it("gives cms check the variables its props and its body read", () => {
    const variables = engineOf(
      '{% island "menu", label: menu.name, items: menu.items %}{{ site.name }}{% endisland %}',
    ).variables("page");
    expect(variables).toEqual(
      expect.arrayContaining([
        ["menu", "name"],
        ["menu", "items"],
        ["site", "name"],
      ]),
    );
  });
});
