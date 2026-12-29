// The files the public site serves beside its pages (ADR 0027): `robots.txt`,
// the sitemap and the posts' RSS feed. Every URL in them is absolute and
// built from the site's base URL, never from the request's `Host`.

/** The URLs one sitemap file may hold (sitemaps.org); above it, `/sitemap.xml` is an index. */
export const SITEMAP_MAX_URLS = 50_000;

/** Posts in the feed. */
export const FEED_SIZE = 20;

export const ROBOTS_PATH = "/robots.txt";
export const SITEMAP_PATH = "/sitemap.xml";
export const FEED_PATH = "/feed.xml";
/** `/sitemap-1.xml`, `/sitemap-2.xml`…: the parts of an index. */
export const SITEMAP_PART = /^\/sitemap-([1-9][0-9]{0,6})\.xml$/;

export const XML_TYPE = "application/xml; charset=utf-8";
export const RSS_TYPE = "application/rss+xml; charset=utf-8";
export const TEXT_TYPE = "text/plain; charset=utf-8";

/** Characters XML 1.0 does not allow, removed rather than escaped. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are the characters to remove.
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

/** Text or an attribute value, escaped for XML. */
export function xmlEscape(text: string): string {
  return text
    .replace(NOT_XML, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>\n';

/**
 * `robots.txt`: the admin and the API kept out, and the sitemap named.
 * Assets and media stay open: search engines need the styles to render a
 * page, and images may be indexed. With "Discourage search engines",
 * everything is disallowed.
 */
export function robotsTxt(base: string, discourage: boolean): string {
  if (discourage) return "User-agent: *\nDisallow: /\n";
  return `User-agent: *\nDisallow: /admin/\nDisallow: /api/\n\nSitemap: ${base}${SITEMAP_PATH}\n`;
}

/** A sitemap's URLs. */
export function sitemapXml(
  base: string,
  items: readonly { path: string; lastmod: string | null }[],
): string {
  const urls = items.map(
    ({ path, lastmod }) =>
      `<url><loc>${xmlEscape(`${base}${path}`)}</loc>${lastmod === null ? "" : `<lastmod>${xmlEscape(lastmod)}</lastmod>`}</url>`,
  );
  return `${XML_DECLARATION}<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join("")}</urlset>\n`;
}

/** The index of a sitemap split in `parts` files. */
export function sitemapIndexXml(
  base: string,
  parts: readonly { lastmod: string | null }[],
): string {
  const sitemaps = parts.map(
    ({ lastmod }, index) =>
      `<sitemap><loc>${xmlEscape(`${base}/sitemap-${index + 1}.xml`)}</loc>${lastmod === null ? "" : `<lastmod>${xmlEscape(lastmod)}</lastmod>`}</sitemap>`,
  );
  return `${XML_DECLARATION}<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemaps.join("")}</sitemapindex>\n`;
}

export interface FeedItem {
  /** The entry's id: the item's `guid`, so a new slug is not a new item. */
  id: string;
  title: string;
  /** Absolute. */
  link: string;
  publishedAt: string | null;
  description: string | null;
}

export interface Feed {
  title: string;
  /** The site's home, absolute. */
  link: string;
  description: string;
  /** The feed's own URL, absolute. */
  self: string;
  /** A BCP 47 tag. */
  language: string;
  items: readonly FeedItem[];
}

/** An RFC 822 date, as RSS 2.0 writes them. */
const rfc822 = (iso: string) => new Date(iso).toUTCString();

/** The posts' feed in RSS 2.0. */
export function rssXml(feed: Feed): string {
  const element = (name: string, value: string) => `<${name}>${xmlEscape(value)}</${name}>`;
  const items = feed.items.map((item) =>
    [
      "<item>",
      element("title", item.title),
      element("link", item.link),
      `<guid isPermaLink="false">urn:uuid:${xmlEscape(item.id)}</guid>`,
      item.publishedAt === null ? "" : element("pubDate", rfc822(item.publishedAt)),
      item.description === null ? "" : element("description", item.description),
      "</item>",
    ].join(""),
  );
  const newest = feed.items.find((item) => item.publishedAt !== null)?.publishedAt ?? null;
  return `${XML_DECLARATION}<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>${[
    element("title", feed.title),
    element("link", feed.link),
    element("description", feed.description),
    element("language", feed.language),
    `<atom:link href="${xmlEscape(feed.self)}" rel="self" type="application/rss+xml"/>`,
    newest === null ? "" : element("lastBuildDate", rfc822(newest)),
    ...items,
  ].join("")}</channel></rss>\n`;
}

/** The feed's description when the site has no tagline, in the site's language. */
export function defaultFeedDescription(locale: string, siteName: string): string {
  return locale === "es" || locale.startsWith("es-")
    ? `Últimas entradas de ${siteName}`
    : `Latest posts of ${siteName}`;
}
