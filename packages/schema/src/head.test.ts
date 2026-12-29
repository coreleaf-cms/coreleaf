import { describe, expect, it } from "vitest";
import {
  HeadDeclarationSchema,
  type HeadElement,
  HeadElementSchema,
  HeadElementsSchema,
  headDeclares,
  headKeyOf,
  headOverlap,
} from "./head.ts";

const ok = (value: unknown) => expect(HeadElementSchema.safeParse(value).success).toBe(true);
const refused = (value: unknown, message?: RegExp) => {
  const result = HeadElementSchema.safeParse(value);
  expect(result.success).toBe(false);
  if (message !== undefined)
    expect(result.error?.issues.map((i) => i.message).join(" ")).toMatch(message);
};

describe("head elements (ADR 0038)", () => {
  it("takes meta by name or property, links of safe relations and JSON-LD", () => {
    ok({ kind: "meta", name: "twitter:card", content: "summary" });
    ok({ kind: "meta", property: "og:image:alt", content: "A lake" });
    ok({ kind: "link", rel: "alternate", href: "/es/", hreflang: "es" });
    ok({ kind: "link", rel: "icon", href: "https://cdn.example.com/i.png", sizes: "32x32" });
    ok({ kind: "jsonLd", data: { "@context": "https://schema.org", "@type": "Article" } });
    // The description is the seo plugin's since the core stopped writing it (ADR 0048).
    ok({ kind: "meta", name: "description", content: "A page" });
  });

  it("refuses what could run, restyle or contradict the core", () => {
    refused({ kind: "meta", "http-equiv": "refresh", content: "0;url=https://evil.test" });
    refused({ kind: "meta", name: "viewport", content: "x" }, /writes "viewport"/);
    refused({ kind: "meta", name: "Robots", content: "noindex" }, /writes "robots"/);
    refused({ kind: "meta", name: "a", property: "b", content: "x" }, /not both/);
    refused({ kind: "meta", content: "x" }, /not both/);
    refused({ kind: "meta", name: 'x" onload="y', content: "x" });
    refused({ kind: "link", rel: "stylesheet", href: "/x.css" });
    refused({ kind: "link", rel: "modulepreload", href: "/x.js" });
    refused({ kind: "link", rel: "alternate", href: "javascript:alert(1)" }, /http\(s\) URL/);
    refused({ kind: "meta", name: "x", content: "a\u0000b" }, /control characters/);
    refused({ kind: "script", src: "/x.js" });
    refused({ kind: "jsonLd", data: { big: "x".repeat(70 * 1024) } }, /at most 64 KB/);
    refused({ kind: "jsonLd", data: () => 1 });
  });

  it("takes at most 50 elements from a plugin", () => {
    const meta = { kind: "meta", name: "x", content: "y" };
    expect(HeadElementsSchema.safeParse(Array(50).fill(meta)).success).toBe(true);
    expect(HeadElementsSchema.safeParse(Array(51).fill(meta)).success).toBe(false);
  });
});

describe("what a plugin declares it writes in the head (ADR 0048)", () => {
  const declare = (head: Record<string, unknown>) => HeadDeclarationSchema.parse(head);

  it("covers the keys it names, and every key of a family", () => {
    const seo = declare({ meta: ["description", "og:*"], jsonLd: true, links: ["alternate"] });
    for (const element of [
      { kind: "meta", property: "og:image:width", content: "1" },
      { kind: "meta", name: "Description", content: "x" },
      { kind: "jsonLd", data: {} },
      { kind: "link", rel: "alternate", href: "/es" },
    ] as const) {
      expect(headDeclares(seo, headKeyOf(element as HeadElement)), JSON.stringify(element)).toBe(
        true,
      );
    }
    for (const element of [
      { kind: "meta", name: "twitter:card", content: "x" },
      { kind: "meta", property: "ogx", content: "x" },
      { kind: "link", rel: "author", href: "/me" },
    ] as const) {
      expect(headDeclares(seo, headKeyOf(element as HeadElement)), JSON.stringify(element)).toBe(
        false,
      );
    }
    expect(headDeclares(declare({ meta: ["twitter:card"] }), "jsonLd")).toBe(false);
  });

  it("says what two plugins both write, as people read it", () => {
    const seo = declare({ meta: ["description", "og:*"], jsonLd: true, links: ["alternate"] });
    const pro = declare({ meta: ["og:title", "description", "twitter:*"], jsonLd: true });
    expect(headOverlap(pro, seo)).toEqual(["og:title", "description", "JSON-LD"]);
    expect(headOverlap(seo, pro)).toEqual(["description", "og:title", "JSON-LD"]);
    expect(headOverlap(declare({ meta: ["og:*"] }), declare({ meta: ["og:*"] }))).toEqual(["og:*"]);
    expect(headOverlap(declare({ meta: ["twitter:*"] }), seo)).toEqual([]);
    expect(
      headOverlap(declare({ links: ["alternate"] }), declare({ links: ["alternate", "me"] })),
    ).toEqual(['link rel="alternate"']);
  });
});
