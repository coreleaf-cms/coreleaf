// What the core writes in a page's head for search engines (ADR 0027): the
// canonical URL and the feed's link; the description, Open Graph and the image
// are the seo plugin's (ADR 0048). Every URL here is absolute and built from
// the site's base URL, never from the request's `Host` (a cached page would
// keep a forged one).
import { Fragment, h, type VNode } from "preact";

/**
 * The head of a public page, beyond its title, that the core writes: the
 * canonical URL and the index's feed. The description, Open Graph and the
 * image are the seo plugin's (ADR 0048).
 */
export interface SeoHead {
  /** Absolute. */
  canonical: string;
  /** The index's feed: its absolute URL and its title. */
  feed: { url: string; title: string } | null;
}

/** The head elements of `head`, in a fixed order. */
export function seoElements(head: SeoHead): VNode {
  return h(
    Fragment,
    null,
    h("link", { rel: "canonical", href: head.canonical }),
    head.feed === null
      ? null
      : h("link", {
          rel: "alternate",
          type: "application/rss+xml",
          title: head.feed.title,
          href: head.feed.url,
        }),
  );
}
