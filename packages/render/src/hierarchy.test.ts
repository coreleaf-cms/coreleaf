import { describe, expect, it } from "vitest";
import {
  selectTemplate,
  type TemplateCandidate,
  type TemplateTarget,
  type ThemeTemplates,
  templateHierarchy,
} from "./hierarchy.ts";

/** Candidates written compactly: `named:<collection>/<name>` or the hierarchy name. */
const names = (candidates: TemplateCandidate[]) =>
  candidates.map((c) => (c.kind === "named" ? `named:${c.collection}/${c.name}` : c.name));

const CASES: readonly (readonly [string, TemplateTarget, string[]])[] = [
  [
    "1. an entry of posts without a named template",
    { kind: "entry", collection: "posts", slug: "hello", template: null, templates: "single" },
    ["single-posts", "single", "index"],
  ],
  [
    "2. an entry with a named template",
    { kind: "entry", collection: "posts", slug: "hello", template: "wide", templates: "single" },
    ["named:posts/wide", "single-posts", "single", "index"],
  ],
  [
    "4. an entry of a collection with the page templates",
    { kind: "entry", collection: "pages", slug: "about", template: null, templates: "page" },
    ["page", "index"],
  ],
  [
    "4. an entry with the page templates and a named template",
    { kind: "entry", collection: "pages", slug: "contact", template: "contact", templates: "page" },
    ["named:pages/contact", "page", "index"],
  ],
  [
    "5. the front page showing a page",
    {
      kind: "front-page",
      shows: "page",
      collection: "pages",
      slug: "home",
      template: "landing",
      templates: "page",
    },
    ["front-page", "named:pages/landing", "page", "index"],
  ],
  [
    "5. the front page showing a page without a named template",
    {
      kind: "front-page",
      shows: "page",
      collection: "pages",
      slug: "home",
      template: null,
      templates: "page",
    },
    ["front-page", "page", "index"],
  ],
  [
    "5. the front page showing an entry of a collection with the single templates",
    {
      kind: "front-page",
      shows: "page",
      collection: "landings",
      slug: "home",
      template: null,
      templates: "single",
    },
    ["front-page", "single-landings", "single", "index"],
  ],
  [
    "6. the front page showing the site's index",
    { kind: "front-page", shows: "index" },
    ["front-page", "home", "archive", "index"],
  ],
  ["7. the posts page", { kind: "index-page" }, ["home", "archive", "index"]],
  [
    "8. a collection archive",
    { kind: "archive", collection: "products" },
    ["archive-products", "archive", "index"],
  ],
  [
    "9. a term",
    { kind: "term", taxonomy: "categories", slug: "news" },
    ["taxonomy-categories", "taxonomy", "archive", "index"],
  ],
  ["10. not found", { kind: "not-found" }, ["404", "index"]],
];

/** A theme with these templates and named templates (`<collection>/<name>`). */
function theme(templates: string[], namedTemplates: string[] = []): ThemeTemplates {
  return {
    hasTemplate: (name) => templates.includes(name),
    hasNamedTemplate: (collection, name) => namedTemplates.includes(`${collection}/${name}`),
  };
}

describe("templateHierarchy", () => {
  it.each(CASES)("%s", (_, target, expected) => {
    expect(names(templateHierarchy(target))).toEqual(expected);
  });

  it("never builds a template name from a slug", () => {
    const random = (length: number) =>
      Array.from(
        { length },
        () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)],
      ).join("");
    for (let i = 0; i < 500; i++) {
      const slug = `s${random(12)}`;
      const targets: TemplateTarget[] = [
        { kind: "entry", collection: "posts", slug, template: null, templates: "single" },
        { kind: "entry", collection: "pages", slug, template: null, templates: "page" },
        { kind: "entry", collection: "products", slug, template: "card", templates: "single" },
        {
          kind: "front-page",
          shows: "page",
          collection: "pages",
          slug,
          template: null,
          templates: "page",
        },
        { kind: "term", taxonomy: "tags", slug },
      ];
      for (const target of targets) {
        for (const name of names(templateHierarchy(target))) {
          expect(name).not.toContain(slug);
          expect(name).not.toMatch(/^(single-[^-]+-|page-)/);
        }
      }
    }
  });
});

describe("selectTemplate", () => {
  it("uses the first template the theme has", () => {
    const target: TemplateTarget = {
      kind: "entry",
      collection: "posts",
      slug: "a",
      template: null,
      templates: "single",
    };
    expect(selectTemplate(target, theme(["single", "index"]))).toEqual({
      template: { kind: "hierarchy", name: "single" },
      templateMissing: false,
    });
    expect(selectTemplate(target, theme(["single-posts", "single", "index"]))?.template).toEqual({
      kind: "hierarchy",
      name: "single-posts",
    });
  });

  it("resolves every case with a theme that has only index", () => {
    for (const [, target] of CASES) {
      expect(selectTemplate(target, theme(["index"]))?.template).toEqual({
        kind: "hierarchy",
        name: "index",
      });
    }
  });

  it("uses an offered named template, and flags one the theme does not offer", () => {
    const target: TemplateTarget = {
      kind: "entry",
      collection: "pages",
      slug: "contact",
      template: "contact",
      templates: "page",
    };
    expect(selectTemplate(target, theme(["page", "index"], ["pages/contact"]))).toEqual({
      template: { kind: "named", collection: "pages", name: "contact" },
      templateMissing: false,
    });
    // Offered for another collection only: not this one.
    expect(selectTemplate(target, theme(["page", "index"], ["posts/contact"]))).toEqual({
      template: { kind: "hierarchy", name: "page" },
      templateMissing: true,
    });
  });

  it("lets front-page win over the page's named template", () => {
    const target: TemplateTarget = {
      kind: "front-page",
      shows: "page",
      collection: "pages",
      slug: "home",
      template: "landing",
      templates: "page",
    };
    expect(selectTemplate(target, theme(["front-page", "index"], ["pages/landing"]))).toEqual({
      template: { kind: "hierarchy", name: "front-page" },
      templateMissing: false,
    });
    expect(selectTemplate(target, theme(["page", "index"], ["pages/landing"]))?.template).toEqual({
      kind: "named",
      collection: "pages",
      name: "landing",
    });
  });

  it("is null for a theme without index", () => {
    expect(selectTemplate({ kind: "not-found" }, theme(["single"]))).toBeNull();
  });
});
