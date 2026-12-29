import { describe, expect, it } from "vitest";
import {
  defaultFeedDescription,
  robotsTxt,
  rssXml,
  sitemapIndexXml,
  sitemapXml,
  xmlEscape,
} from "./feeds.ts";

const BASE = "https://example.com";

describe("the site's files", () => {
  it("escapes text for XML, and drops what XML cannot hold", () => {
    expect(xmlEscape(`Fish & "chips" <b>'s\u0001`)).toBe(
      "Fish &amp; &quot;chips&quot; &lt;b&gt;&apos;s",
    );
  });

  it("keeps the admin and the API out of robots.txt, never the assets nor the media", () => {
    const robots = robotsTxt(BASE, false);
    expect(robots).toBe(
      `User-agent: *\nDisallow: /admin/\nDisallow: /api/\n\nSitemap: ${BASE}/sitemap.xml\n`,
    );
    expect(robots).not.toMatch(/Disallow: \/(assets|media)/);
    expect(robotsTxt(BASE, true)).toBe("User-agent: *\nDisallow: /\n");
  });

  it("writes a sitemap and its index", () => {
    expect(
      sitemapXml(BASE, [
        { path: "/", lastmod: "2026-12-09T10:00:00.000Z" },
        { path: "/a&b", lastmod: null },
      ]),
    ).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/</loc><lastmod>2026-12-09T10:00:00.000Z</lastmod></url><url><loc>https://example.com/a&amp;b</loc></url></urlset>\n',
    );
    expect(
      sitemapIndexXml(BASE, [{ lastmod: "2026-12-09T10:00:00.000Z" }, { lastmod: null }]),
    ).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://example.com/sitemap-1.xml</loc><lastmod>2026-12-09T10:00:00.000Z</lastmod></sitemap><sitemap><loc>https://example.com/sitemap-2.xml</loc></sitemap></sitemapindex>\n',
    );
  });

  it("writes RSS 2.0 with the channel's required elements and a guid that is not the URL", () => {
    const xml = rssXml({
      title: "Fish & chips",
      link: `${BASE}/`,
      description: "Latest <posts>",
      self: `${BASE}/feed.xml`,
      language: "en",
      items: [
        {
          id: "0193f7a0-0000-7000-8000-000000000001",
          title: `"Quoted" & <tagged>`,
          link: `${BASE}/hello`,
          publishedAt: "2026-12-09T10:00:00.000Z",
          description: "An excerpt",
        },
        {
          id: "0193f7a0-0000-7000-8000-000000000002",
          title: "Bare",
          link: `${BASE}/bare`,
          publishedAt: null,
          description: null,
        },
      ],
    });
    expect(xml).toContain(
      '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Fish &amp; chips</title><link>https://example.com/</link><description>Latest &lt;posts&gt;</description><language>en</language><atom:link href="https://example.com/feed.xml" rel="self" type="application/rss+xml"/><lastBuildDate>Wed, 09 Dec 2026 10:00:00 GMT</lastBuildDate>',
    );
    expect(xml).toContain(
      '<item><title>&quot;Quoted&quot; &amp; &lt;tagged&gt;</title><link>https://example.com/hello</link><guid isPermaLink="false">urn:uuid:0193f7a0-0000-7000-8000-000000000001</guid><pubDate>Wed, 09 Dec 2026 10:00:00 GMT</pubDate><description>An excerpt</description></item>',
    );
    expect(xml).toContain(
      '<item><title>Bare</title><link>https://example.com/bare</link><guid isPermaLink="false">urn:uuid:0193f7a0-0000-7000-8000-000000000002</guid></item>',
    );
  });

  it("describes the feed in the site's language when there is no tagline", () => {
    expect(defaultFeedDescription("en", "Leaf")).toBe("Latest posts of Leaf");
    expect(defaultFeedDescription("es-MX", "Hoja")).toBe("Últimas entradas de Hoja");
  });
});
