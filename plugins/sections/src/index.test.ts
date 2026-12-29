import type { PublicMedia } from "@coreleaf/plugin-kit";
import type { NodeRender } from "@coreleaf/render";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import plugin from "./index.ts";

const photo: PublicMedia = {
  id: "m1",
  url: "/media/m1/photo.jpg",
  mime: "image/jpeg",
  width: 1200,
  height: 800,
  alt: "From the library",
  variants: [],
} as unknown as PublicMedia;

const renders: Readonly<Record<string, { render: NodeRender }>> = plugin.blocks ?? {};

function render(block: string, attrs: Record<string, unknown>): string {
  const blockRender = renders[block]?.render;
  if (blockRender === undefined) throw new Error(`No render for ${block}`);
  const node = { type: `sections/${block}`, attrs };
  return renderToString(
    h(
      () =>
        blockRender({
          node,
          children: null,
          context: { media: (id: string) => (id === "m1" ? photo : undefined) },
        }) as never,
      {},
    ),
  );
}

describe("the sections plugin", () => {
  it("renders a hero: its heading, text, link and image, with the image's own text", () => {
    const html = render("hero", {
      heading: "Welcome",
      text: "We bake bread.",
      linkLabel: "Our shop",
      linkUrl: "/shop",
      image: { media: "m1", alt: "Loaves on a table" },
    });
    expect(html).toContain('<section class="sections-block sections-hero">');
    expect(html).toContain("<h2>Welcome</h2><p>We bake bread.</p>");
    expect(html).toContain('<a class="sections-button" href="/shop">Our shop</a>');
    expect(html).toContain('alt="Loaves on a table"');
    expect(html).toContain('width="1200" height="800"');
    // Decorative: an empty text; not described: the library's.
    expect(render("hero", { heading: "A", image: { media: "m1", alt: "" } })).toMatch(/ alt[ />]/);
    expect(render("hero", { heading: "A", image: { media: "m1", alt: null } })).toContain(
      'alt="From the library"',
    );
    // Gone from the library: no image at all.
    expect(render("hero", { heading: "A", image: { media: "gone", alt: "x" } })).not.toContain(
      "<img",
    );
  });

  it("escapes text and drops a link it would not allow", () => {
    const html = render("cta", {
      heading: "</h2><script>alert(1)</script>",
      buttonLabel: "Go",
      buttonUrl: "javascript:alert(1)",
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;/h2>&lt;script>");
    expect(html).not.toContain("<a");
  });

  it("renders features as a list of items, and a CTA's outlined button", () => {
    const html = render("features", {
      heading: "Why us",
      items: [{ title: "Fresh", text: "Every morning." }, { title: "" }, { title: "Local" }],
    });
    expect(html).toContain(
      '<ul class="sections-features-list" role="list"><li><h3>Fresh</h3><p>Every morning.</p></li><li><h3>Local</h3></li></ul>',
    );
    expect(render("features", {})).toBe("");
    expect(
      render("cta", { heading: "Join", buttonLabel: "Go", buttonUrl: "/join", style: "secondary" }),
    ).toContain('<a class="sections-button sections-button-outlined" href="/join">Go</a>');
  });
});
