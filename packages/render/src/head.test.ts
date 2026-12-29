import { describe, expect, it } from "vitest";
import { jsonLdText, renderDocument } from "./document.ts";

describe("plugins' head elements (ADR 0038)", () => {
  it("writes JSON-LD that cannot close its element", () => {
    const payload = {
      "@type": "Thing",
      name: "</script><script>alert(1)</script>",
      x: "a & b\u2028c",
    };
    const text = jsonLdText(payload);
    expect(text).not.toMatch(/[<>&\u2028\u2029]/);
    expect(text).toContain("\\u003c/script\\u003e");
    expect(JSON.parse(text)).toEqual(payload);
    expect(() => jsonLdText(undefined)).toThrow(/JSON value/);
  });

  it("puts meta, links and JSON-LD after the core's own elements, escaped", () => {
    const html = renderDocument({
      lang: "en",
      title: "Home",
      head: [
        { kind: "meta", property: "og:image:alt", content: '"><script>x</script>' },
        { kind: "link", rel: "alternate", href: "/es/", hreflang: "es" },
        { kind: "jsonLd", data: { name: "</script><script>alert(1)</script>" } },
      ],
      body: "Hello",
    });
    const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
    expect(head.indexOf("<title>")).toBeLessThan(head.indexOf('property="og:image:alt"'));
    expect(head).toContain('content="&quot;>&lt;script>x&lt;/script>"');
    expect(head).toContain('<link rel="alternate" href="/es/" hreflang="es"/>');
    expect(head).toContain(
      '<script type="application/ld+json">{"name":"\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e"}</script>',
    );
    // One script element only: the payload did not open another.
    expect(head.match(/<script/g)).toHaveLength(1);
  });

  it("keeps them on a page with islands, before the import map", () => {
    const html = renderDocument({
      lang: "en",
      title: "Home",
      head: [{ kind: "jsonLd", data: { a: 1 } }],
      assets: () => ({
        stylesheets: [],
        scripts: { importMap: '{"imports":{}}', modulePreloads: [], modules: ["/loader.js"] },
      }),
      body: "Hello",
    });
    expect(html).toContain(
      '<script type="application/ld+json">{"a":1}</script><script type="importmap">',
    );
  });
});
