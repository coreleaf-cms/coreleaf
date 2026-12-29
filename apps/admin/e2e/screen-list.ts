// The admin's main screens (the redesign's R-0 and R-7), shared by the
// reference screenshots and by the accessibility pass over every screen.

/** The admin's main screens and their paths: screenshotted, and checked by axe on each run. */
export const SCREENS = [
  { name: "dashboard", path: "/admin/" },
  { name: "pages", path: "/admin/content/pages" },
  { name: "posts", path: "/admin/content/posts" },
  { name: "post-new", path: "/admin/content/posts/new" },
  { name: "categories", path: "/admin/taxonomies/categories" },
  { name: "media", path: "/admin/media" },
  { name: "structure", path: "/admin/structure" },
  { name: "appearance-theme", path: "/admin/appearance/theme" },
  { name: "appearance-tokens", path: "/admin/appearance/tokens" },
  { name: "menus", path: "/admin/menus" },
  { name: "plugins", path: "/admin/plugins" },
  { name: "plugin-forms", path: "/admin/plugins/@coreleaf/plugin-forms/forms" },
  {
    name: "plugin-submissions",
    path: "/admin/plugins/@coreleaf/plugin-forms/submissions",
  },
  { name: "users", path: "/admin/users" },
  { name: "settings", path: "/admin/settings" },
  { name: "settings-general", path: "/admin/settings/general" },
  { name: "settings-reading", path: "/admin/settings/reading" },
  { name: "settings-links", path: "/admin/settings/links" },
  { name: "settings-language", path: "/admin/settings/language" },
  { name: "settings-media", path: "/admin/settings/media" },
  { name: "settings-secrets", path: "/admin/settings/secrets" },
  { name: "settings-config", path: "/admin/settings/config" },
  { name: "settings-system", path: "/admin/settings/system" },
  { name: "settings-email", path: "/admin/settings/email" },
  { name: "settings-backups", path: "/admin/settings/backups" },
  { name: "account", path: "/admin/account" },
] as const;
