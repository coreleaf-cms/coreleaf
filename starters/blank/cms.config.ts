// The site's code definitions: collections, plugins, themes and settings that
// the admin shows as fixed. The rest is set in the admin.
import { defineConfig } from "coreleaf";

export default defineConfig({
  // The site's own theme, in themes/starter: it is yours, and CoreLeaf never
  // updates it. Appearance also offers the base theme, which is updated with
  // CoreLeaf; choosing a theme there wins over defaultTheme.
  themes: ["./themes/starter"],
  defaultTheme: "starter",
});
