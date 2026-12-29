import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import { DOCS_BASE, DOCS_SITE } from "./src/lib/links.ts";

const REPOSITORY = "https://github.com/coreleaf-cms/coreleaf/blob/main";

// Published on GitHub Pages under a base path (ADR 0050): Astro puts it in
// front of its own assets; the content's links carry it, and the build's link
// check fails on one that does not. English first; Spanish later, with
// Starlight's i18n.
export default defineConfig({
  site: DOCS_SITE,
  base: DOCS_BASE,
  integrations: [
    starlight({
      title: "CoreLeaf",
      description: "How to use, extend and run CoreLeaf, a self-hosted CMS in TypeScript.",
      // brand/ is the source; public/ holds copies of the favicons, which
      // scripts/brand.test.ts keeps equal.
      logo: {
        light: "../../brand/logo-light.svg",
        dark: "../../brand/logo-dark.svg",
        replacesTitle: true,
      },
      favicon: "/favicon.svg",
      head: [
        { tag: "link", attrs: { rel: "icon", href: `${DOCS_BASE}/favicon.ico`, sizes: "32x32" } },
      ],
      sidebar: [
        { label: "Users", items: [{ autogenerate: { directory: "users" } }] },
        { label: "Running a site", items: [{ autogenerate: { directory: "sites" } }] },
        { label: "Theme handbook", items: [{ autogenerate: { directory: "themes" } }] },
        { label: "Plugin handbook", items: [{ autogenerate: { directory: "plugins" } }] },
        { label: "Reference", items: [{ autogenerate: { directory: "reference" } }] },
        { label: "Architecture", items: [{ autogenerate: { directory: "architecture" } }] },
      ],
      editLink: { baseUrl: `${REPOSITORY}/apps/docs/` },
    }),
  ],
});
