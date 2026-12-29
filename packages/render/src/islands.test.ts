import { h } from "preact";
import { describe, expect, it } from "vitest";
import { importMapText, renderPage } from "./document.ts";
import {
  ISLAND_PROPS_MAX_BYTES,
  type IslandPropsSchema,
  islandComponent,
  recordPageUse,
} from "./islands.ts";
import { renderRichText } from "./rich-text.ts";

/** A schema of `{ label: string }`, as Zod's `safeParse` answers. */
const labelSchema: IslandPropsSchema<{ label: string }> = {
  safeParse(value) {
    if (
      typeof value === "object" &&
      value !== null &&
      typeof (value as { label?: unknown }).label === "string"
    ) {
      return { success: true, data: { label: (value as { label: string }).label } };
    }
    return { success: false, error: { message: "label: expected a string" } };
  },
};

const Toggle = islandComponent({
  name: "menu-toggle",
  props: labelSchema,
  component: ({ label }) => h("button", { type: "button", hidden: true }, label),
});

const HOSTILE = `" ' < > & </script><script>alert(1)</script> "><img src=x onerror=alert(1)>    😀 ñandú`;

describe("islands", () => {
  it("writes the props in one attribute, escaped by the renderer, and records the island", () => {
    const { html, used } = renderPage({
      lang: "en",
      title: "T",
      body: h("main", null, h(Toggle, { label: HOSTILE })),
    });
    expect([...used.islands]).toEqual(["menu-toggle"]);
    expect(used.problems).toEqual([]);
    // Nothing the props hold became markup: one button, no other element.
    expect(html.match(/<script/g)).toBeNull();
    expect(html.match(/<img/g)).toBeNull();
    const attribute = /data-cms-props="([^"]*)"/.exec(html)?.[1] ?? "";
    // What a browser does to an attribute value: decode the entities.
    const decoded = attribute
      .replaceAll("&quot;", '"')
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&amp;", "&");
    expect(JSON.parse(decoded)).toEqual({ label: HOSTILE });
    expect(html).toContain('<div data-cms-island="menu-toggle" data-cms-props="');
  });

  it("marks an island that waits to be seen, deferred unless another container loads it now", () => {
    const Waiting = islandComponent({
      name: "acme-map",
      props: labelSchema,
      component: ({ label }) => h("figure", null, label),
      load: "visible",
    });
    const Eager = islandComponent({
      name: "acme-map",
      props: labelSchema,
      component: ({ label }) => h("figure", null, label),
    });
    const one = renderPage({
      lang: "en",
      title: "T",
      body: h("main", null, h(Waiting, { label: "Here" }), h(Toggle, { label: "Menu" })),
    });
    expect(one.html).toContain(
      '<div data-cms-island="acme-map" data-cms-props="{&quot;label&quot;:&quot;Here&quot;}" data-cms-load="visible">',
    );
    expect(one.html).not.toMatch(/data-cms-island="menu-toggle"[^>]*data-cms-load/);
    expect([...one.used.islands].sort()).toEqual(["acme-map", "menu-toggle"]);
    expect([...one.used.deferred]).toEqual(["acme-map"]);
    // One container that loads now: the island's script is needed at once.
    const both = renderPage({
      lang: "en",
      title: "T",
      body: h("main", null, h(Waiting, { label: "A" }), h(Eager, { label: "B" })),
    });
    expect([...both.used.deferred]).toEqual([]);
  });

  it("renders the HTML without a container when the props fail their schema or weigh too much", () => {
    const invalid = recordPageUse(() =>
      renderPage({ lang: "en", title: "T", body: h(Toggle, { label: 3 as unknown as string }) }),
    );
    const page = invalid.value;
    expect(page.html).toContain("<button");
    expect(page.html).not.toContain("data-cms-island");
    expect(page.used.islands.size).toBe(0);
    expect(page.used.problems).toEqual([
      { code: "island_props_invalid", island: "menu-toggle", message: "label: expected a string" },
    ]);

    const big = renderPage({
      lang: "en",
      title: "T",
      body: h(Toggle, { label: "x".repeat(ISLAND_PROPS_MAX_BYTES) }),
    });
    expect(big.html).not.toContain("data-cms-island");
    expect(big.used.problems.map(({ code }) => code)).toEqual(["island_props_too_large"]);
  });

  it("refuses props that do not survive JSON, as the browser would get them", () => {
    const Dated = islandComponent<{ at: Date }>({
      name: "clock",
      props: {
        safeParse: (value) =>
          (value as { at?: unknown }).at instanceof Date
            ? { success: true, data: value as { at: Date } }
            : { success: false, error: { message: "at: expected a date" } },
      },
      component: () => h("time", null),
    });
    const { used } = renderPage({ lang: "en", title: "T", body: h(Dated, { at: new Date() }) });
    expect(used.problems[0]?.code).toBe("island_props_invalid");
    expect(used.problems[0]?.message).toMatch(/^Its props do not survive JSON/);
  });

  it("records the node types of rich text, and links only what the page used", () => {
    const { html, used } = renderPage({
      lang: "en",
      title: "T",
      body: () =>
        renderRichText(
          { type: "doc", version: 1, content: [{ type: "blockquote", content: [] }] },
          { media: () => undefined },
        ),
      assets: (page) => ({
        stylesheets: [...page.blocks].map((type) => `/${type}.css`),
        scripts: null,
      }),
    });
    expect([...used.blocks]).toEqual(["blockquote"]);
    expect(html).toContain('<link rel="stylesheet" href="/blockquote.css"/>');
    expect(html).not.toContain("<script");
  });

  it("writes the import map first, then the preloads and the loader, on a page with islands", () => {
    const importMap = importMapText({ preact: "/assets/core/abc/preact.mjs", "x</script>": "/&" });
    expect(importMap).not.toMatch(/[<>&]/);
    expect(JSON.parse(importMap)).toEqual({
      imports: { preact: "/assets/core/abc/preact.mjs", "x</script>": "/&" },
    });
    const { html } = renderPage({
      lang: "en",
      title: "T",
      body: h(Toggle, { label: "Menu" }),
      assets: () => ({
        stylesheets: ["/a.css"],
        scripts: {
          importMap,
          modulePreloads: ["/assets/core/abc/preact.mjs"],
          modules: ["/assets/core/abc/islands.js"],
        },
      }),
    });
    expect(html).toContain(
      `<link rel="stylesheet" href="/a.css"/><script type="importmap">${importMap}</script><link rel="modulepreload" href="/assets/core/abc/preact.mjs"/><script type="module" src="/assets/core/abc/islands.js"></script></head>`,
    );
    expect(() =>
      renderPage({
        lang: "en",
        title: "T",
        body: null,
        assets: () => ({
          stylesheets: [],
          scripts: { importMap: "</script>", modulePreloads: [], modules: [] },
        }),
      }),
    ).toThrow(/importMapText/);
  });
});
