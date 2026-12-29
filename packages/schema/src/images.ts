import type { ContentDocument, ContentNode } from "./document.ts";

// Apart from content.ts on purpose: the entry schemas need only this, and the
// registry, the embeds and the link rule stay out of the bundles that do not.

type Path = (string | number)[];

/** Every image node of a document, with the path of its node. */
function imagesOf(nodes: readonly ContentNode[], path: Path): { node: ContentNode; path: Path }[] {
  return nodes.flatMap((node, index) => {
    const here = [...path, index];
    return [
      ...(node.type === "image" ? [{ node, path: here }] : []),
      ...imagesOf(node.content ?? [], [...here, "content"]),
    ];
  });
}

/** The images whose alternative text is still to be filled in. */
/** What publishing an image without alternative text says (ADR 0022). */
export const ALT_REQUIRED = "Describe the image, or mark it as decorative";

export function imagesWithoutAlt(document: ContentDocument): Path[] {
  return imagesOf(document.content, ["content"])
    .filter(({ node }) => typeof node.attrs?.["alt"] !== "string")
    .map(({ path }) => [...path, "attrs", "alt"]);
}
