import {
  type ContentDocument,
  type ContentNode,
  createBaseContentRegistry,
  type PublicMedia,
} from "@coreleaf/schema";
import {
  blogPost,
  eventHotels,
  knitJacket,
  linenBlouse,
  shopContact,
} from "@coreleaf/schema/fixtures";
import { Fragment, h } from "preact";
import { describe, expect, it } from "vitest";
import { renderToHtml } from "./html.ts";
import {
  MARK_RENDERS,
  NODE_RENDERS,
  type NodeRender,
  type RichTextContext,
  renderRichText,
} from "./rich-text.ts";

const doc = (...content: ContentNode[]): ContentDocument => ({ type: "doc", version: 1, content });
const text = (value: string, ...marks: ContentNode["marks"] & object): ContentNode => ({
  type: "text",
  text: value,
  ...(marks.length > 0 && { marks }),
});
const node = (type: string, attrs?: Record<string, unknown>, ...content: ContentNode[]) => ({
  type,
  ...(attrs !== undefined && { attrs }),
  ...(content.length > 0 && { content }),
});

const photo: PublicMedia = {
  id: "m1",
  url: "/media/2026/12/m1-photo.jpg",
  mime: "image/jpeg",
  width: 1200,
  height: 800,
  alt: "Library text",
  variants: [],
};

const context = (media: readonly PublicMedia[] = [photo]): RichTextContext => ({
  media: (id) => media.find((m) => m.id === id),
});

const html = (document: ContentDocument, ctx: RichTextContext = context()) =>
  renderToHtml(renderRichText(document, ctx));

describe("renderRichText", () => {
  it("has a component for every node and mark of the base registry", () => {
    const registry = createBaseContentRegistry();
    const nodes = registry.nodeTypes().filter((type) => type !== "text");
    expect(nodes.filter((type) => !Object.hasOwn(NODE_RENDERS, type))).toEqual([]);
    expect(registry.markTypes().filter((type) => !Object.hasOwn(MARK_RENDERS, type))).toEqual([]);
    // And no component for a type the registry does not have.
    expect(Object.keys(NODE_RENDERS).filter((type) => !nodes.includes(type))).toEqual([]);
  });

  it("renders the base nodes", () => {
    expect(
      html(
        doc(
          node("heading", { level: 3 }, text("Title")),
          node("paragraph", undefined, text("One"), node("hardBreak"), text("two")),
          node(
            "orderedList",
            { start: 3 },
            node("listItem", undefined, node("paragraph", undefined, text("Item"))),
          ),
          node(
            "bulletList",
            undefined,
            node("listItem", undefined, node("paragraph", undefined, text("Dot"))),
          ),
          node("blockquote", undefined, node("paragraph", undefined, text("Quote"))),
          node("codeBlock", { language: "ts" }, text("const a = 1 < 2;")),
          node("horizontalRule"),
        ),
      ),
    ).toBe(
      '<h3>Title</h3><p>One<br/>two</p><ol start="3"><li><p>Item</p></li></ol><ul><li><p>Dot</p></li></ul><blockquote><p>Quote</p></blockquote><pre><code class="language-ts">const a = 1 &lt; 2;</code></pre><hr/>',
    );
  });

  it("escapes text, and an invalid code language becomes no class", () => {
    expect(
      html(
        doc(
          node("paragraph", undefined, text('<script>alert("x")</script>')),
          node("codeBlock", { language: 'x" onclick="y' }, text("a")),
        ),
      ),
    ).toBe("<p>&lt;script>alert(&quot;x&quot;)&lt;/script></p><pre><code>a</code></pre>");
  });

  it("nests marks with the first one outermost", () => {
    expect(
      html(
        doc(
          node(
            "paragraph",
            undefined,
            text("both", { type: "link", attrs: { href: "/about" } }, { type: "bold" }),
          ),
        ),
      ),
    ).toBe('<p><a href="/about"><strong>both</strong></a></p>');
  });

  it("checks a link again and renders a refused one as text", () => {
    for (const href of ["javascript:alert(1)", "java&#x09;script:x", "//evil.example", "data:x"]) {
      expect(
        html(
          doc(
            node(
              "paragraph",
              undefined,
              text("click", { type: "link", attrs: { href } }, { type: "italic" }),
            ),
          ),
        ),
      ).toBe("<p><em>click</em></p>");
    }
    expect(html(doc(node("paragraph", undefined, text("x", { type: "link", attrs: {} }))))).toBe(
      "<p>x</p>",
    );
  });

  it("renders an image with its dimensions and alternative text", () => {
    expect(html(doc(node("image", { media: "m1", alt: "Own text" }, text("A caption"))))).toBe(
      '<figure><img src="/media/2026/12/m1-photo.jpg" alt="Own text" width="1200" height="800" loading="lazy" decoding="async"/><figcaption>A caption</figcaption></figure>',
    );
    // No own text: the library's; decorative (""): kept empty.
    expect(html(doc(node("image", { media: "m1", alt: null })))).toContain('alt="Library text"');
    // `alt` without a value is the empty text (HTML): a decorative image.
    expect(html(doc(node("image", { media: "m1", alt: "" })))).toMatch(/<img [^>]*\balt width=/);
    expect(
      html(
        doc(node("image", { media: "m2", alt: null })),
        context([{ ...photo, id: "m2", alt: null, width: null, height: null }]),
      ),
    ).toBe(
      '<figure><img src="/media/2026/12/m1-photo.jpg" alt loading="lazy" decoding="async"/></figure>',
    );
  });

  it("renders nothing for an image whose media is gone", () => {
    expect(html(doc(node("image", { media: "missing", alt: "x" }, text("Caption"))))).toBe("");
  });

  it("renders a YouTube embed from youtube-nocookie.com", () => {
    expect(html(doc(node("embed", { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" })))).toBe(
      '<div class="embed"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="YouTube video" width="560" height="315" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="fullscreen; picture-in-picture; encrypted-media" allowfullscreen></iframe></div>',
    );
  });

  it("renders a Vimeo embed with dnt=1 and keeps its hash and start time", () => {
    const out = html(doc(node("embed", { url: "https://vimeo.com/123456/abcdef12#t=30s" })));
    expect(out).toContain('src="https://player.vimeo.com/video/123456?h=abcdef12&amp;dnt=1#t=30s"');
    expect(out).not.toContain("autoplay");
  });

  it("renders nothing for an embed that is not an allowed video", () => {
    expect(html(doc(node("embed", { url: "https://www.google.com/maps/embed?pb=x" })))).toBe("");
  });

  it("reports node and mark types without a component and renders nothing for them", () => {
    const unknown: string[] = [];
    const out = html(
      doc(
        node(
          "contact-forms/form",
          { form: "contact" },
          node("paragraph", undefined, text("inside")),
        ),
        node("paragraph", undefined, text("kept", { type: "code" })),
      ),
      { ...context(), onUnknown: (kind, type) => unknown.push(`${kind}:${type}`) },
    );
    expect(out).toBe("<p>kept</p>");
    expect(unknown).toEqual(["node:contact-forms/form", "mark:code"]);
  });

  it("shows what `unknownNode` gives in place of a node without a component, as the preview does", () => {
    const out = html(doc(node("contact-forms/form", { form: "contact" })), {
      ...context(),
      unknownNode: (type) => h("p", { class: "notice" }, `Unknown block: ${type}`),
    });
    expect(out).toBe('<p class="notice">Unknown block: contact-forms/form</p>');
  });

  it("lets overrides replace a base component", () => {
    const paragraph: NodeRender = ({ children }) => h("p", { class: "lead" }, children);
    expect(
      renderToHtml(
        renderRichText(doc(node("paragraph", undefined, text("x"))), context(), {
          nodes: { paragraph },
        }),
      ),
    ).toBe('<p class="lead">x</p>');
  });

  it("gives an image with variants a srcset and the theme's sizes", () => {
    const variants = [320, 640, 960, 1280, 1920].map((width) => ({
      width,
      height: Math.round((width * 2) / 3),
      url: `/media/2026/12/m1-photo-w${width}.jpg`,
    }));
    const media = { ...photo, width: 2400, height: 1600, variants };
    const out = html(doc(node("image", { media: "m1", alt: "x" })), {
      media: () => media,
      sizes: "(min-width: 60rem) 60rem, 100vw",
    });
    expect(out).toContain('src="/media/2026/12/m1-photo-w1280.jpg"');
    expect(out).toContain(
      'srcset="/media/2026/12/m1-photo-w320.jpg 320w, /media/2026/12/m1-photo-w640.jpg 640w, /media/2026/12/m1-photo-w960.jpg 960w, /media/2026/12/m1-photo-w1280.jpg 1280w, /media/2026/12/m1-photo-w1920.jpg 1920w"',
    );
    expect(out).toContain('sizes="(min-width: 60rem) 60rem, 100vw"');
    expect(out).toContain('width="2400" height="1600"');
    expect(html(doc(node("image", { media: "m1", alt: "x" })), { media: () => media })).toContain(
      'sizes="100vw"',
    );
  });

  it("never sets a style attribute nor inserts a script", () => {
    const out = [blogPost.body, shopContact.body, eventHotels.body]
      .map((d) => html(d, fixtureContext))
      .join("");
    expect(out).not.toMatch(/\sstyle=|<style|<script/i);
  });
});

/**
 * The real pages of phase 1, task 0 (phase 3, task 1). They use blocks of
 * themes and plugins outside the base registry: layout blocks are unwrapped
 * by test overrides (as a theme would render them), and the rest is reported
 * as unknown; each snapshot test checks that report, so a page can never
 * render empty without anyone noticing.
 */
const LAYOUT = ["group", "columns", "column", "hero", "heroSlide", "mediaText", "cards", "card"];
const unwrap: NodeRender = ({ children }) => h(Fragment, null, children);
const overrides = { nodes: Object.fromEntries(LAYOUT.map((type) => [type, unwrap])) };

/** Every media id resolves to a placeholder image, so image nodes render. */
const fixtureContext: RichTextContext = {
  media: (id) => ({ ...photo, id, url: `/media/fixtures/${id}.jpg` }),
};

function renderFixture(document: ContentDocument) {
  const unknown = new Set<string>();
  const out = renderToHtml(
    renderRichText(
      document,
      { ...fixtureContext, onUnknown: (kind, type) => unknown.add(`${kind}:${type}`) },
      overrides,
    ),
  );
  return { html: out, unknown: [...unknown].sort() };
}

describe("the fixtures of phase 1, task 0", () => {
  it("renders the blog post", () => {
    const { html: out, unknown } = renderFixture(blogPost.body);
    expect(unknown).toEqual(["node:membership/gate"]);
    expect(out).toMatchSnapshot();
  });

  it("renders the shop's contact page", () => {
    const { html: out, unknown } = renderFixture(shopContact.body);
    expect(unknown).toEqual(["node:contact-forms/form"]);
    expect(out).toMatchSnapshot();
  });

  it("renders the shop's products", () => {
    const documents = [knitJacket, linenBlouse].flatMap((product) =>
      Object.values(product).filter(
        (value): value is ContentDocument =>
          typeof value === "object" && value !== null && "type" in value && value.type === "doc",
      ),
    );
    expect(documents.length).toBeGreaterThan(0);
    for (const document of documents) {
      const { html: out, unknown } = renderFixture(document);
      expect(unknown).toEqual([]);
      expect(out).toMatchSnapshot();
    }
  });

  it("renders the festival's hotels page", () => {
    const { html: out, unknown } = renderFixture(eventHotels.body);
    expect(unknown).toMatchSnapshot();
    expect(out).toMatchSnapshot();
  });
});
