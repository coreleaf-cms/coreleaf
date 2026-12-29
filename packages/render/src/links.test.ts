import { type ContentDocument, createBaseContentRegistry } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { renderToHtml } from "./html.ts";
import { renderRichText } from "./rich-text.ts";

/**
 * The server's validator (the base registry's `documentSchema`, which the
 * core uses for entries) and the render share one rule, `isSafeHref` from
 * `@coreleaf/schema`: they must accept and refuse exactly the same addresses.
 */

const registry = createBaseContentRegistry();

const withLink = (href: string): ContentDocument => ({
  type: "doc",
  version: 1,
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "x", marks: [{ type: "link", attrs: { href } }] }],
    },
  ],
});

const TABLE: readonly (readonly [href: string, safe: boolean])[] = [
  ["https://example.com/a", true],
  ["http://example.com", true],
  ["HTTPS://EXAMPLE.COM", true],
  ["mailto:someone@example.com", true],
  ["tel:+34600000000", true],
  ["/about", true],
  ["/about?x=1#y", true],
  ["#section", true],
  ["javascript:alert(1)", false],
  ["JavaScript:alert(1)", false],
  ["JAVASCRIPT:alert(1)", false],
  [" javascript:alert(1)", false],
  ["\tjavascript:alert(1)", false],
  ["java\tscript:alert(1)", false],
  ["java&#x09;script:alert(1)", false],
  ["javascript&colon;alert(1)", false],
  ["&#106;avascript:alert(1)", false],
  ["data:text/html,<script>alert(1)</script>", false],
  ["DATA:text/html,x", false],
  ["vbscript:msgbox(1)", false],
  ["VBScript:msgbox(1)", false],
  ["//evil.example", false],
  ["/\\evil.example", false],
  ["about", false],
  ["./about", false],
  ["../about", false],
  ["https:", false],
  ["mailto:", false],
  ["", false],
];

describe("links: the validator and the render agree", () => {
  it.each(TABLE)("%j safe=%s", (href, safe) => {
    const validated = registry.documentSchema.safeParse(withLink(href)).success;
    const rendered = renderToHtml(renderRichText(withLink(href), { media: () => undefined }));
    expect(validated).toBe(safe);
    expect(rendered.includes("<a ")).toBe(safe);
    // A refused address never loses the text.
    expect(rendered).toContain(">x<");
  });
});
