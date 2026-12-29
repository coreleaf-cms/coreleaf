/** The first admin of the site the end-to-end tests start. */
export const ADMIN = { email: "admin@example.com", password: "correct horse battery" };

/**
 * A third site for the phase 2 exit test, so its sign-ins do not count
 * against the main site's limit: on SQLite, or on Postgres when
 * `CMS_E2E_DATABASE_URL` names an empty database (the CI `postgres` job).
 */
export const EXIT_SITE = { port: 3102, databaseVariable: "CMS_E2E_DATABASE_URL" } as const;

/** A site with the base theme and content on every level, for its accessibility (phase 3 task 4). */
export const BASE_THEME_SITE = { port: 3105 } as const;

/** A site with the fixture theme, for the public pipeline's CSP (phase 3 task 1). */
export const PUBLIC_SITE = { port: 3103 } as const;

/** A second site, without users, for the installer and the settings (ADR 0024). */
export const FRESH_SITE = { port: 3101, dirVariable: "CMS_E2E_FRESH_SITE" } as const;

/** The owner the installer creates on the second site. */
export const FRESH_OWNER = {
  name: "Ana",
  email: "ana@example.com",
  password: "correct horse battery",
} as const;

/** A contributor of the main site, created by the setup project. */
export const CONTRIBUTOR = {
  name: "Carla",
  email: "carla@example.com",
  password: "another horse battery",
};

/** A member of the base theme's site (ADR 0009), created by its script with its own password. */
export const MEMBER = {
  name: "Mia",
  email: "mia@example.com",
  password: "a member's horse battery",
};

/**
 * A site for the menus (phase 3 task 3), with the base theme: its admin
 * creates an editor, so its sign-ins do not count against the main site's limit.
 */
export const MENUS_SITE = { port: 3104 } as const;

/** The site of the uploaded themes' versions: activating one changes its public site. */
export const THEMES_SITE = { port: 3106 } as const;

/** A landing site that turns posts off (ADR 0046): what `/` shows changes for the whole site. */
export const LANDING_SITE = { port: 3107 } as const;

/**
 * The forms plugin's public side (phase 4 step 5d-4): a site for each
 * language, since a form's rate limit counts by address and every test sends
 * from the same one.
 */
export const FORMS_SITES = { en: { port: 3108 }, es: { port: 3109 } } as const;

/**
 * A form in content every page shows (ADR 0036, amended): the built server
 * with a small Liquid theme whose footer renders a singleton's rich text.
 */
export const FOOTER_FORM_SITE = { port: 3111 } as const;

/**
 * The phase 4 exit test's own site (spec task 6): an uploaded plugin's whole
 * life. SQLite, or Postgres when `CMS_E2E_PHASE4_DATABASE_URL` names an empty
 * database (the CI `postgres` job).
 */
export const PHASE4_EXIT_SITE = {
  port: 3110,
  databaseVariable: "CMS_E2E_PHASE4_DATABASE_URL",
} as const;

/** The editor of the menus' site: menus, not the theme. */
export const EDITOR = {
  name: "Elena",
  email: "elena@example.com",
  password: "a third horse battery",
};

/**
 * Signed-in sessions saved by the setup project (`auth.setup.ts`): sign-in
 * limits its attempts, so the specs share them instead of signing in again.
 */
export const SESSIONS = { dirVariable: "CMS_E2E_SESSIONS" } as const;

export const sessionFile = (who: "admin" | "contributor" | "editor"): string =>
  `${process.env[SESSIONS.dirVariable] ?? ""}/${who}.json`;

/** Sites made from the starters (the alpha, task 3), each from its folder in `starters/`. */
export const STARTER_SITES = {
  blank: { port: 3112 },
  // Installed by its test, with the sample content: the installer's link is in its log.
  blog: { port: 3113, dirVariable: "CMS_E2E_BLOG_SITE" },
} as const;
