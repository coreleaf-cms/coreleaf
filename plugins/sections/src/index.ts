import { definePlugin, imageSources, isSafeHref, type PublicMedia } from "@coreleaf/plugin-kit";
import { type ComponentChild, h } from "preact";

/**
 * The bundled `sections` plugin (ADR 0036): hero, features and call to action.
 * Each block is a `<section>` with its heading (`h2`: the page's title is the
 * `h1`). Text goes through Preact's escaping; links are checked again.
 */

type Attrs = Readonly<Record<string, unknown>> | undefined;
type Media = (id: string) => PublicMedia | undefined;

const text = (attrs: Attrs, name: string): string | null => {
  const value = attrs?.[name];
  return typeof value === "string" && value.trim() !== "" ? value : null;
};

const safeUrl = (attrs: Attrs, name: string): string | null => {
  const value = text(attrs, name);
  return value !== null && isSafeHref(value) ? value : null;
};

/** A block: a `<section>` (not a landmark: no name), its heading inside. */
const section = (block: string, children: ComponentChild[]): ComponentChild =>
  h("section", { class: `sections-block sections-${block}` }, ...children);

/** An image of the library: its own text, `""` when decorative, else the library's. */
function image(value: unknown, media: Media): ComponentChild {
  if (typeof value !== "object" || value === null) return null;
  const { media: id, alt } = value as { media?: unknown; alt?: unknown };
  const found = typeof id === "string" ? media(id) : undefined;
  if (found === undefined) return null;
  const sources = imageSources(found);
  return h("img", {
    class: "sections-hero-image",
    src: sources.src,
    ...(sources.srcset !== undefined && {
      srcset: sources.srcset,
      sizes: "(min-width: 64rem) 50vw, 100vw",
    }),
    alt: typeof alt === "string" ? alt : (found.alt ?? ""),
    ...(found.width !== null && { width: found.width }),
    ...(found.height !== null && { height: found.height }),
    decoding: "async",
  });
}

export default definePlugin({
  blocks: {
    hero: {
      render: ({ node, context }) => {
        const attrs = node.attrs;
        const heading = text(attrs, "heading");
        const label = text(attrs, "linkLabel");
        const url = safeUrl(attrs, "linkUrl");
        const picture = image(attrs?.["image"], context.media);
        return section("hero", [
          h(
            "div",
            { class: "sections-hero-body" },
            heading === null ? null : h("h2", null, heading),
            text(attrs, "text") === null ? null : h("p", null, text(attrs, "text")),
            label !== null && url !== null
              ? h("a", { class: "sections-button", href: url }, label)
              : null,
          ),
          picture,
        ]);
      },
    },
    features: {
      render: ({ node }) => {
        const attrs = node.attrs;
        const heading = text(attrs, "heading");
        const raw = attrs?.["items"];
        const items = (Array.isArray(raw) ? raw : []).flatMap((item: unknown) => {
          if (typeof item !== "object" || item === null) return [];
          const values = item as Record<string, unknown>;
          const title = text(values, "title");
          return title === null ? [] : [{ title, text: text(values, "text") }];
        });
        if (items.length === 0 && heading === null) return null;
        return section("features", [
          heading === null ? null : h("h2", null, heading),
          h(
            "ul",
            { class: "sections-features-list", role: "list" },
            items.map((item, index) =>
              h(
                "li",
                { key: index },
                h("h3", null, item.title),
                item.text === null ? null : h("p", null, item.text),
              ),
            ),
          ),
        ]);
      },
    },
    cta: {
      render: ({ node }) => {
        const attrs = node.attrs;
        const heading = text(attrs, "heading");
        const label = text(attrs, "buttonLabel");
        const url = safeUrl(attrs, "buttonUrl");
        const outlined = attrs?.["style"] === "secondary";
        return section("cta", [
          heading === null ? null : h("h2", null, heading),
          text(attrs, "text") === null ? null : h("p", null, text(attrs, "text")),
          label !== null && url !== null
            ? h(
                "a",
                {
                  class: `sections-button${outlined ? " sections-button-outlined" : ""}`,
                  href: url,
                },
                label,
              )
            : null,
        ]);
      },
    },
  },
});
