import { describe, expect, it } from "vitest";
import { isSafeHref } from "./link.ts";

describe("isSafeHref", () => {
  it.each([
    "https://example.com/a?b=1#c",
    "HTTP://Example.com",
    "mailto:ana@example.com",
    "tel:+34600000000",
    "/about",
    "/",
    "#section",
  ])("accepts %s", (href) => {
    expect(isSafeHref(href)).toBe(true);
  });

  it.each([
    "javascript:alert(1)",
    " JaVaScRiPt:alert(1)",
    "JAVASCRIPT:alert(1)",
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "java\u0000script:alert(1)",
    "\u0001javascript:alert(1)",
    "java​script:alert(1)",
    "javascript&colon;alert(1)",
    "&#106;avascript:alert(1)",
    "&#x6A;avascript:alert(1)",
    "java&Tab;script:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "ftp://example.com",
    "//evil.example.com",
    "/\\evil.example.com",
    "/&#47;evil.example.com",
    "https:evil",
    "https:///path",
    "mailto:",
    "page.html",
    "",
    " https://example.com",
    "https://example.com/a b",
  ])("refuses %j", (href) => {
    expect(isSafeHref(href)).toBe(false);
  });
});
