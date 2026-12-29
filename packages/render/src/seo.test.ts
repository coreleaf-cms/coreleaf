import { h } from "preact";
import { describe, expect, it } from "vitest";
import { renderPage } from "./document.ts";
import type { SeoHead } from "./seo.ts";

describe("the head of a public page", () => {
  const seo: SeoHead = {
    canonical: 'https://example.com/hello?a="b"',
    feed: { url: "https://example.com/feed.xml", title: `Fish & "chips"` },
  };

  it("writes the canonical URL and the feed, escaped: the rest is the seo plugin's", () => {
    const { html } = renderPage({ lang: "en", title: "Hello · Site", body: null, seo });
    expect(html).toContain(
      '<link rel="canonical" href="https://example.com/hello?a=&quot;b&quot;"/><link rel="alternate" type="application/rss+xml" title="Fish &amp; &quot;chips&quot;" href="https://example.com/feed.xml"/>',
    );
    expect(html).not.toContain('name="description"');
    expect(html).not.toContain("og:");
  });

  it("leaves out the feed when the site has no index", () => {
    const { html } = renderPage({
      lang: "en",
      title: "T",
      body: h("main", null),
      seo: { ...seo, feed: null },
    });
    expect(html).not.toContain("application/rss+xml");
  });
});
