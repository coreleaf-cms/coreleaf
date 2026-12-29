import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

const REPOSITORY = "https://github.com/coreleaf-cms/coreleaf/blob/main";

// Read in the repository for the alpha: deploying it needs its absolute links
// to follow a base path. English first; Spanish later, with Starlight's i18n.
export default defineConfig({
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
      head: [{ tag: "link", attrs: { rel: "icon", href: "/favicon.ico", sizes: "32x32" } }],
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
