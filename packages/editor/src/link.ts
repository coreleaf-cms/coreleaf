import { isSafeHref } from "@coreleaf/schema";
import { Mark, mergeAttributes } from "@tiptap/core";

/**
 * The address to store for what a person typed or pasted: ends trimmed and
 * inner spaces encoded, then checked by the rule of the server (ADR 0022).
 * `null` when it may not be a link.
 */
export function cleanHref(input: string): string | null {
  const href = input.trim().replaceAll(" ", "%20");
  return isSafeHref(href) ? href : null;
}

/** The link mark, with only `href`: Tiptap's own adds attributes the registry refuses. */
export const Link = Mark.create({
  name: "link",
  inclusive: false,
  addAttributes: () => ({ href: { default: null } }),
  parseHTML: () => [
    {
      tag: "a[href]",
      getAttrs: (element) => {
        const href = cleanHref(element.getAttribute("href") ?? "");
        return href === null ? false : { href };
      },
    },
  ],
  renderHTML: ({ HTMLAttributes }) => [
    "a",
    mergeAttributes(HTMLAttributes, { rel: "noopener noreferrer nofollow" }),
    0,
  ],
});
