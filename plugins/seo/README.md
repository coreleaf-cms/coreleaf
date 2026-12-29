# @coreleaf/plugin-seo

Bundled plugin, on by default: the description, the Open Graph tags and the image that search engines and link previews read of each public page ([ADR 0048](../../docs/adr/0048-seo-by-shape.md)).

- It uses only `render:head`, and declares `head: { meta: ["description", "og:*"] }`.
- Its policy is its own, so another SEO plugin can choose otherwise:
  - **description:** the entry's SEO description, else its summary, cut to about 160 characters; the site's tagline on the front page and the index's page; a term's description on its page;
  - **title:** the entry's SEO title, else the page's own label; the site's name on the front page;
  - **image:** the entry's SEO image, else its own image (ADR 0046), the variant nearest 1200 px;
  - **type:** `article` for the index's entries, `website` otherwise.
- The SEO group is read by its shape (`SEO_GROUP`): any collection with a public top-level group `seo` (`title`, `description`, optional `image`) gets it.
- Deactivating it removes these tags and keeps the data. The core still writes the title, the canonical URL and the feed's link.
