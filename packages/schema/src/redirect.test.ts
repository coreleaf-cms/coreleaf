import { describe, expect, it } from "vitest";
import { RedirectRuleInputSchema } from "./redirect.ts";

const messages = (input: unknown) => {
  const result = RedirectRuleInputSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("redirect rules (ADR 0038)", () => {
  it("takes an exact path or a prefix to a path or an http(s) URL, 301 by default", () => {
    expect(RedirectRuleInputSchema.parse({ source: "/old", destination: "/new" })).toEqual({
      source: "/old",
      match: "exact",
      destination: "/new",
      status: 301,
    });
    expect(
      messages({
        source: "/blog/2019",
        match: "prefix",
        destination: "https://archive.example.com/2019",
        status: 302,
      }),
    ).toEqual([]);
    expect(messages({ source: "/caf%C3%A9", destination: "/new?from=old" })).toEqual([]);
  });

  it("refuses the front page, the CMS's paths and malformed sources", () => {
    expect(messages({ source: "/", match: "prefix", destination: "/new" })).toEqual([
      "source: The front page cannot be redirected",
    ]);
    for (const source of ["/api", "/admin/x", "/assets/a.css", "/media/1.jpg"]) {
      expect(messages({ source, destination: "/new" })[0]).toMatch(/which is the CMS's own/);
    }
    for (const source of ["old", "/old/", "/a//b", "/old?x=1", "/old#x", "/a b", "/a/../b"]) {
      expect(messages({ source, destination: "/new" })).toHaveLength(1);
    }
  });

  it("refuses unsafe destinations, a prefix's query and a rule to itself", () => {
    for (const destination of ["javascript:alert(1)", "//evil.example", "mailto:a@b.c", "new"]) {
      expect(messages({ source: "/old", destination })).toEqual([
        "destination: Use a path of the site or an http(s) URL",
      ]);
    }
    expect(messages({ source: "/old", match: "prefix", destination: "/new?x=1" })[0]).toMatch(
      /no query/,
    );
    expect(messages({ source: "/old", destination: "/old" })).toEqual([
      "destination: It redirects to itself",
    ]);
    expect(messages({ source: "/old", destination: "/new", status: 307 })).toHaveLength(1);
  });
});
