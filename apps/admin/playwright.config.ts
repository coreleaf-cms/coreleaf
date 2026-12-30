// End-to-end tests of the admin, against the built admin served by the built server (ADR 0018).
// Run `pnpm build` first; `pnpm --filter @coreleaf/admin test:e2e` starts the server.
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import {
  ADMIN,
  BASE_THEME_SITE,
  EXIT_SITE,
  FOOTER_FORM_SITE,
  FORMS_SITES,
  FRESH_SITE,
  LANDING_SITE,
  MENUS_SITE,
  PHASE4_EXIT_SITE,
  PUBLIC_SITE,
  SESSIONS,
  STARTER_SITES,
  THEMES_SITE,
} from "./e2e/site.ts";

const PORT = 3100;
const { CI } = process.env;

// A new site for each run.
const site = mkdtempSync(join(tmpdir(), "cms-e2e-"));

// A plugin of its own (ADR 0033), written here so it never enters a build:
// a table, settings and permissions to approve; activating it writes a row
// with one of its settings, which uninstalling with "delete its data" counts.
const notes = join(site, "plugins", "notes");
mkdirSync(join(notes, "dist"), { recursive: true });
writeFileSync(
  join(notes, "package.json"),
  JSON.stringify({ name: "@e2e/notes", version: "1.0.0", type: "module" }),
);
writeFileSync(
  join(notes, "plugin.json"),
  JSON.stringify({
    name: "@e2e/notes",
    version: "1.0.0",
    engines: { cms: ">=0.1.0" },
    entry: "./dist/index.js",
    label: { label: "Notes", translations: { es: "Notas" } },
    description: { label: "Short notes for editors.", translations: { es: "Notas breves." } },
    permissions: {
      tables: true,
      "content:read": { collections: ["posts"] },
      settings: true,
      jobs: true,
    },
    // Its settings (ADR 0039): the admin generates their form.
    settings: [
      { name: "greeting", label: "Greeting", type: "text", required: true, default: "hello" },
      { name: "limit", label: "Limit", type: "number", integer: true, min: 1 },
    ],
    secrets: [{ name: "apiKey", label: "API key", env: "E2E_NOTES_KEY" }],
    settingLabels: { greeting: { es: "Saludo" }, limit: { es: "Límite" }, apiKey: { es: "Clave" } },
    tables: {
      notes: {
        columns: { id: { type: "uuid", notNull: true }, body: { type: "text" } },
        primaryKey: ["id"],
      },
    },
  }),
);
writeFileSync(
  join(notes, "dist", "index.js"),
  // A job that always fails (ADR 0041): dead after its one attempt, shown in System.
  `export default {
  jobs: { remind: { maxAttempts: 1, run: () => { throw new Error("Mail server offline"); } } },
  async activate(context) {
    await context.tables.insert("notes", { id: crypto.randomUUID(), body: context.settings.get("greeting") });
    await context.jobs.enqueue("remind", { note: 1 }, { key: "welcome" });
  },
};
`,
);
// A plugin with one block, for the editor (ADR 0036): no permissions, nothing to approve.
const callout = join(site, "plugins", "callout");
mkdirSync(join(callout, "dist"), { recursive: true });
writeFileSync(
  join(callout, "package.json"),
  JSON.stringify({ name: "@e2e/callout", version: "1.0.0", type: "module" }),
);
writeFileSync(
  join(callout, "plugin.json"),
  JSON.stringify({
    name: "@e2e/callout",
    version: "1.0.0",
    engines: { cms: ">=0.1.0" },
    entry: "./dist/index.js",
    label: { label: "Callouts", translations: { es: "Avisos" } },
    namespace: "e2e-callout",
    blocks: {
      callout: {
        label: { label: "Callout", translations: { es: "Aviso" } },
        description: { label: "A short note that stands out." },
        attrs: [
          { name: "text", label: "Text", type: "text", required: true },
          { name: "link", label: "Link", type: "url" },
        ],
        attrLabels: { text: { es: "Texto" }, link: { es: "Enlace" } },
      },
    },
  }),
);
writeFileSync(
  join(callout, "dist", "index.js"),
  "export default { blocks: { callout: { render: () => null } } };\n",
);
// A plugin with an admin page (ADR 0037), plain JavaScript that imports the
// admin's shared React and admin-ui: a hook and a dialog with its context, so
// a second copy of React would break it.
const reports = join(site, "plugins", "reports");
mkdirSync(join(reports, "dist"), { recursive: true });
mkdirSync(join(reports, "admin"), { recursive: true });
writeFileSync(
  join(reports, "package.json"),
  JSON.stringify({ name: "@e2e/reports", version: "1.0.0", type: "module" }),
);
writeFileSync(
  join(reports, "plugin.json"),
  JSON.stringify({
    name: "@e2e/reports",
    version: "1.0.0",
    engines: { cms: ">=0.1.0" },
    entry: "./dist/index.js",
    label: { label: "Reports", translations: { es: "Informes" } },
    namespace: "e2e-reports",
    permissions: { "admin:ui": true },
    // A block with its own editor, and one whose editor throws: the generated form instead.
    blocks: {
      metric: {
        label: { label: "Metric" },
        attrs: [
          { name: "label", label: "Label", type: "text", required: true },
          { name: "value", label: "Value", type: "number", integer: true, min: 0 },
        ],
      },
      broken: {
        label: { label: "Broken metric" },
        attrs: [{ name: "label", label: "Label", type: "text", required: true }],
      },
    },
    admin: {
      pages: [
        {
          name: "overview",
          label: { label: "Reports", translations: { es: "Informes" } },
          capability: "settings:manage",
          module: "./admin/overview.js",
        },
        // admin-ui's patterns of the redesign's R-3, as a plugin uses them.
        {
          name: "patterns",
          label: { label: "Patterns" },
          capability: "settings:manage",
          module: "./admin/patterns.js",
        },
      ],
      slots: [
        { slot: "entry.sidebar", module: "./admin/entry.js", collections: ["posts"] },
        { slot: "dashboard", module: "./admin/dashboard.js" },
        { slot: "plugin.settings", module: "./admin/settings.js" },
      ],
      blockEditors: { metric: "./admin/metric.js", broken: "./admin/broken.js" },
      files: ["./admin/texts.js"],
    },
  }),
);
writeFileSync(
  join(reports, "dist", "index.js"),
  "export default { blocks: { metric: { render: () => null }, broken: { render: () => null } } };\n",
);
writeFileSync(
  join(reports, "admin", "entry.js"),
  `import { jsx } from "react/jsx-runtime";
export default ({ collection, entry }) => jsx("p", { children: collection + ": " + (entry === null ? "not saved yet" : entry.slug) });
`,
);
writeFileSync(
  join(reports, "admin", "dashboard.js"),
  `import { jsx } from "react/jsx-runtime";
export default () => jsx("p", { children: "3 reports this week" });
`,
);
writeFileSync(
  join(reports, "admin", "settings.js"),
  `import { jsx } from "react/jsx-runtime";
export default ({ plugin }) => jsx("p", { children: "Reports are sent on Mondays by " + plugin });
`,
);
writeFileSync(
  join(reports, "admin", "metric.js"),
  `import { jsx, jsxs } from "react/jsx-runtime";
export default function MetricEditor({ attrs, onChange, issues }) {
  const label = typeof attrs.label === "string" ? attrs.label : "";
  return jsxs("div", { className: "flex flex-col gap-2", children: [
    jsx("p", { children: "Metric editor" }),
    jsxs("label", { children: ["Metric name", jsx("input", { value: label, onChange: (event) => onChange({ ...attrs, label: event.target.value }) })] }),
    jsx("button", { type: "button", onClick: () => onChange({ ...attrs, value: (attrs.value ?? 0) + 1 }), children: "Value " + (attrs.value ?? 0) }),
    jsx("button", { type: "button", onClick: () => onChange({ ...attrs, value: -5 }), children: "Below zero" }),
    ...Object.entries(issues).map(([name, messages]) => jsx("p", { role: "alert", children: name + ": " + messages.join(" ") }, name)),
  ] });
}
`,
);
writeFileSync(
  join(reports, "admin", "broken.js"),
  `export default function BrokenEditor() { throw new Error("The broken editor threw"); }
`,
);
writeFileSync(
  join(reports, "admin", "texts.js"),
  `import { registerMessages } from "@coreleaf/admin-ui";
export const texts = registerMessages("e2e-reports", {
  en: { title: "Reports", count: "Counted {count}", open: "Details", dialog: "Report details", body: "Numbers of the site." },
  es: { title: "Informes", count: "Contados {count}", open: "Detalles", dialog: "Detalles del informe", body: "Cifras del sitio." },
});
`,
);
writeFileSync(
  join(reports, "admin", "overview.js"),
  `import { useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger, useTranslate } from "@coreleaf/admin-ui";
import { texts } from "./texts.js";
export default function Overview({ plugin, locale }) {
  const t = useTranslate(texts);
  const [count, setCount] = useState(0);
  return jsxs("section", { className: "flex flex-col items-start gap-4", children: [
    jsx("h1", { className: "text-2xl font-semibold", children: t("title") }),
    jsx("p", { children: plugin + " " + locale }),
    jsx(Button, { onClick: () => setCount((n) => n + 1), children: t("count", { count }) }),
    jsxs(Dialog, { children: [
      jsx(DialogTrigger, { asChild: true, children: jsx(Button, { variant: "outline", children: t("open") }) }),
      jsxs(DialogContent, { children: [jsx(DialogTitle, { children: t("dialog") }), jsx(DialogDescription, { children: t("body") })] }),
    ] }),
  ] });
}
`,
);
writeFileSync(
  join(reports, "admin", "patterns.js"),
  `import { useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { Badge, Button, ConfirmDialog, EmptyState, Input, Label, RowActions, Sheet, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@coreleaf/admin-ui";
const PEOPLE = [
  { id: "a", name: "Alpha", email: "alpha@example.com", role: "Editor", posts: 12 },
  { id: "b", name: "Beta", email: "beta@example.com", role: "Author", posts: 3 },
];
export default function Patterns() {
  const [rows, setRows] = useState(PEOPLE);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const body = rows.length === 0
    ? jsx(EmptyState, { title: "No people yet.", description: "Add the first one.", action: jsx(Button, { onClick: () => setRows(PEOPLE), children: "Add people" }) })
    : jsxs(Table, { "aria-label": "People", children: [
        jsx(TableHeader, { children: jsxs(TableRow, { children: [
          jsx(TableHead, { children: "Person" }), jsx(TableHead, { children: "Role" }),
          jsx(TableHead, { numeric: true, children: "Posts" }), jsx(TableHead, { children: jsx("span", { className: "sr-only", children: "Actions" }) }),
        ] }) }),
        jsx(TableBody, { children: rows.map((row) => jsxs(TableRow, { children: [
          jsxs(TableCell, { children: [jsx("div", { className: "font-medium", children: row.name }), jsx("div", { className: "text-muted-foreground", children: row.email })] }),
          jsx(TableCell, { children: jsx(Badge, { children: row.role }) }),
          jsx(TableCell, { numeric: true, children: row.posts }),
          jsx(TableCell, { className: "w-12", children: jsx(RowActions, { label: "Actions for " + row.name, actions: [
            { label: "Edit", onSelect: () => setEditing(row) },
            { label: "View", onSelect: () => {} },
            { label: "Delete", danger: true, onSelect: () => setDeleting(row) },
          ] }) }),
        ] }, row.id)) }),
      ] });
  return jsxs("section", { className: "flex flex-col gap-4", children: [
    jsx("h1", { className: "text-2xl font-semibold", children: "Patterns" }),
    jsx("p", { children: jsx(Badge, { tone: "success", children: "Published" }) }),
    body,
    jsx(Sheet, { open: editing !== null, onOpenChange: (open) => { if (!open) setEditing(null); },
      title: editing === null ? "" : "Edit " + editing.name, description: "The person's details.",
      footer: jsx(Button, { onClick: () => setEditing(null), children: "Save" }),
      children: jsxs("div", { className: "flex flex-col gap-2", children: [jsx(Label, { htmlFor: "pattern-name", children: "Name" }), jsx(Input, { id: "pattern-name", defaultValue: editing === null ? "" : editing.name })] }) }),
    jsx(ConfirmDialog, { open: deleting !== null, onOpenChange: (open) => { if (!open) setDeleting(null); },
      title: deleting === null ? "" : "Delete " + deleting.name + "?", description: "This cannot be undone.", confirmLabel: "Delete",
      onConfirm: () => new Promise((resolve) => setTimeout(resolve, 50)).then(() => { setRows((all) => all.filter((r) => r.id !== deleting.id)); setDeleting(null); }) }),
  ] });
}
`,
);
// Two plugins that write the same tag in the head (ADR 0048): activating the
// second asks whether to replace the first or keep both.
for (const [folder, name, label] of [
  ["og-one", "@e2e/og-one", "Previews One"],
  ["og-two", "@e2e/og-two", "Previews Two"],
] as const) {
  const dir = join(site, "plugins", folder);
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name, version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name,
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label },
      permissions: { "render:head": true },
      head: { meta: ["og:title"] },
    }),
  );
  writeFileSync(
    join(dir, "dist", "index.js"),
    `export default { head: () => [{ kind: "meta", property: "og:title", content: ${JSON.stringify(label)} }] };\n`,
  );
}
writeFileSync(
  join(site, "cms.config.ts"),
  `export default ${JSON.stringify({
    plugins: {
      packages: [
        "./plugins/notes",
        "./plugins/callout",
        "./plugins/reports",
        "./plugins/og-one",
        "./plugins/og-two",
      ],
    },
  })};\n`,
);

// The site without users: made once, here; the tests' workers inherit the variable.
process.env[FRESH_SITE.dirVariable] ??= mkdtempSync(join(tmpdir(), "cms-e2e-fresh-"));
const fresh = process.env[FRESH_SITE.dirVariable] ?? "";
// Where the setup project saves the signed-in sessions.
process.env[SESSIONS.dirVariable] ??= mkdtempSync(join(tmpdir(), "cms-e2e-sessions-"));

// A locked setting, read-only in the admin (ADR 0025), a singleton that
// moves with the site's language (ADR 0012), and a theme that is not
// installed: a notice for System (ADR 0026).
writeFileSync(
  join(fresh, "cms.config.ts"),
  `export default ${JSON.stringify({
    themes: ["./themes/missing"],
    settings: { "media.pdfDisposition": "inline", "reading.perPage": 5 },
    singletons: [
      {
        slug: "contact",
        label: "Contact",
        fields: [{ name: "email", label: "Email", type: "text" }],
      },
    ],
  })};\n`,
);

// The starter's sample content the installer offers (ADR 0063): one page, in Spanish.
mkdirSync(join(fresh, "content"), { recursive: true });
writeFileSync(
  join(fresh, "content", "content.en.json"),
  JSON.stringify({
    version: 1,
    locale: "en",
    entries: [
      { collection: "pages", slug: "welcome", status: "published", fields: { title: "Welcome" } },
    ],
  }),
);
writeFileSync(
  join(fresh, "content", "content.es.json"),
  JSON.stringify({
    version: 1,
    locale: "es",
    entries: [
      {
        collection: "pages",
        slug: "bienvenida",
        status: "published",
        fields: { title: "Bienvenida" },
      },
    ],
  }),
);

// The phase 2 exit test's own site: SQLite, or Postgres when a database is given.
const exitSite = mkdtempSync(join(tmpdir(), "cms-e2e-exit-"));
const exitDatabase =
  process.env[EXIT_SITE.databaseVariable] ?? `sqlite:${join(exitSite, "cms.db")}`;
const exitOrigin = `http://localhost:${EXIT_SITE.port}`;

// The phase 4 exit test's own site: SQLite, or Postgres when a database is given.
const phase4Site = mkdtempSync(join(tmpdir(), "cms-e2e-phase4-"));
const phase4Database =
  process.env[PHASE4_EXIT_SITE.databaseVariable] ?? `sqlite:${join(phase4Site, "cms.db")}`;
const phase4Origin = `http://localhost:${PHASE4_EXIT_SITE.port}`;

// The menus' own site: the built server with the base theme.
const menusSite = mkdtempSync(join(tmpdir(), "cms-e2e-menus-"));
const menusOrigin = `http://localhost:${MENUS_SITE.port}`;
// Uploads turned off: Plugins and Appearance offer none (ADR 0044).
writeFileSync(
  join(menusSite, "cms.config.ts"),
  `export default ${JSON.stringify({ plugins: { allowUploads: false } })};\n`,
);

// The uploaded themes' own site: activating one changes what its public site renders.
const themesSite = mkdtempSync(join(tmpdir(), "cms-e2e-themes-"));
const themesOrigin = `http://localhost:${THEMES_SITE.port}`;

// The blank starter's site: its folder copied as `create-coreleaf` writes it,
// its cms.config.ts loaded without node_modules (ADR 0061), served built.
const blankSite = mkdtempSync(join(tmpdir(), "cms-e2e-starter-blank-"));
cpSync(resolve("../../starters/blank"), blankSite, { recursive: true });
const blankOrigin = `http://localhost:${STARTER_SITES.blank.port}`;

// The blog starter's site, as create-coreleaf writes it: its pack in content/,
// and no admin yet, so its test installs it with the sample content. Made
// once, by the process that runs the servers: every worker evaluates this file
// again, inherits the variable, and must not copy into the folder in use.
const blogSiteMade = process.env[STARTER_SITES.blog.dirVariable];
const blogSite = blogSiteMade ?? mkdtempSync(join(tmpdir(), "cms-e2e-starter-blog-"));
process.env[STARTER_SITES.blog.dirVariable] = blogSite;
if (blogSiteMade === undefined) {
  cpSync(resolve("../../starters/blog"), blogSite, {
    recursive: true,
    filter: (path) => !/[\\/]starters[\\/]blog[\\/](content|source)$/.test(path),
  });
  cpSync(resolve("../../starters/blog/content/default"), join(blogSite, "content"), {
    recursive: true,
  });
}
const blogOrigin = `http://localhost:${STARTER_SITES.blog.port}`;

// The landing site: deactivating posts leaves `/` without an index (ADR 0046).
const landingSite = mkdtempSync(join(tmpdir(), "cms-e2e-landing-"));
const landingOrigin = `http://localhost:${LANDING_SITE.port}`;

// The forms plugin's public side: the built server with the base theme, a site for each language.
const formsSites = Object.values(FORMS_SITES).map(({ port }) => ({
  port,
  dir: mkdtempSync(join(tmpdir(), "cms-e2e-forms-")),
  origin: `http://localhost:${port}`,
}));

// A footer that shows a singleton's rich text, where a form can go (ADR 0036, amended).
const footerSite = mkdtempSync(join(tmpdir(), "cms-e2e-footer-"));
const footerOrigin = `http://localhost:${FOOTER_FORM_SITE.port}`;
const footerTheme: Record<string, string> = {
  "package.json": JSON.stringify({ name: "theme-footer", version: "1.0.0" }),
  // "Plain" pages (editor-reads.spec.ts): the footer and the latest posts, never the page's text.
  "theme.json": JSON.stringify({
    engines: { cms: ">=0.1.0" },
    namedTemplates: { pages: { plain: { label: "Plain" } } },
  }),
  "templates/pages/plain.liquid":
    '{% data %}{ "footer": { "singleton": "footer" }, "latest": { "entries": "posts", "limit": 3 } }{% enddata %}<h1>{{ page.title }}</h1>{{ footer.fields.note }}{% for post in latest %}<p>{{ post.title }}</p>{% endfor %}',
  "layout.liquid": [
    '{% data %}{ "footer": { "singleton": "footer" } }{% enddata %}',
    '<!DOCTYPE html><html lang="{{ site.locale }}"><head><title>{{ page.title }}</title></head>',
    "<body><main>{{ content }}</main><footer>{{ footer.fields.note }}</footer></body></html>",
  ].join(""),
  "templates/index.liquid": "<h1>{{ page.title }}</h1>{{ page.body }}",
};
for (const [path, text] of Object.entries(footerTheme)) {
  mkdirSync(join(footerSite, "theme", path, ".."), { recursive: true });
  writeFileSync(join(footerSite, "theme", path), text);
}
writeFileSync(
  join(footerSite, "cms.config.ts"),
  `export default ${JSON.stringify({
    themes: ["./theme"],
    settings: { "theme.active": "theme-footer" },
    singletons: [
      {
        slug: "footer",
        label: "Footer",
        fields: [{ name: "note", label: "Note", type: "richText" }],
      },
    ],
  })};\n`,
);

// The public site's own site, from source with the fixture theme.
const publicSite = mkdtempSync(join(tmpdir(), "cms-e2e-public-"));
const publicOrigin = `http://localhost:${PUBLIC_SITE.port}`;

// The base theme's own site, from source with content on every level.
const baseThemeSite = mkdtempSync(join(tmpdir(), "cms-e2e-base-theme-"));
const baseThemeOrigin = `http://localhost:${BASE_THEME_SITE.port}`;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  forbidOnly: CI !== undefined,
  retries: 0,
  reporter: CI !== undefined ? [["github"], ["list"]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/, use: { ...devices["Desktop Chrome"] } },
    {
      name: "chromium",
      testIgnore: [
        /install\.spec\.ts/,
        /settings\.spec\.ts/,
        /exit\.spec\.ts/,
        /public\.spec\.ts/,
        /menus\.spec\.ts/,
        /uploads-closed\.spec\.ts/,
        /theme-versions\.spec\.ts/,
        /landing\.spec\.ts/,
        /starters\.spec\.ts/,
        /forms-site\.spec\.ts/,
        /(footer-form|editor-reads)\.spec\.ts/,
        /base-theme\.spec\.ts/,
        /sections\.spec\.ts/,
        /members\.spec\.ts/,
        /map\.spec\.ts/,
        /screens\.spec\.ts/,
      ],
      use: { ...devices["Desktop Chrome"] },
      dependencies: ["setup"],
    },
    // Screenshots of the admin's screens (the redesign's R-0 and R-7): only when
    // CMS_E2E_SCREENS names a folder to write them to.
    ...(process.env["CMS_E2E_SCREENS"] === undefined
      ? []
      : [
          {
            name: "screens",
            testMatch: /screens\.spec\.ts/,
            use: { ...devices["Desktop Chrome"] },
            dependencies: ["setup"],
          },
        ]),
    // The site without users: installed first, then its settings change its content.
    { name: "install", testMatch: /install\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
    {
      name: "settings",
      testMatch: /settings\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
      dependencies: ["install"],
    },
    // The exit test, on its own site; it signs in by itself.
    {
      name: "exit",
      // Not `phase4-exit.spec.ts`: that one has a project and a site of its own.
      testMatch: /(^|[\\/])exit\.spec\.ts$/,
      use: { ...devices["Desktop Chrome"], baseURL: exitOrigin },
    },
    // The phase 4 exit test: an uploaded plugin's whole life, on its own site.
    {
      name: "phase4-exit",
      testMatch: /phase4-exit\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: phase4Origin },
    },
    // Menus, built by an editor, on their own site.
    {
      name: "menus",
      testMatch: /(menus|uploads-closed)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: menusOrigin },
    },
    {
      name: "starters",
      testMatch: /starters\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: blankOrigin },
    },
    {
      name: "landing",
      testMatch: /landing\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: landingOrigin },
    },
    {
      name: "forms-site",
      testMatch: /forms-site\.spec\.ts/,
      // Each language's tests choose their site.
      use: { ...devices["Desktop Chrome"], baseURL: formsSites[0]?.origin },
    },
    {
      name: "footer-form",
      testMatch: /(footer-form|editor-reads)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: footerOrigin },
    },
    {
      name: "themes",
      testMatch: /theme-versions\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: themesOrigin },
    },
    // The base theme's accessibility, and the sections plugin's blocks on it, on their own site.
    {
      name: "base-theme",
      testMatch: /(base-theme|sections|members|map)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: baseThemeOrigin },
    },
    // The public site and its CSP, on its own site.
    {
      name: "public",
      testMatch: /public\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: publicOrigin },
    },
  ],
  webServer: [
    {
      command: "node ../server/dist/main.js",
      url: `http://localhost:${PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: String(PORT),
        CMS_BASE_URL: `http://localhost:${PORT}`,
        CMS_AUTH_SECRET: "an-end-to-end-secret-with-at-least-32-chars",
        CMS_ADMIN_EMAIL: ADMIN.email,
        CMS_ADMIN_PASSWORD: ADMIN.password,
        CMS_DATABASE_URL: `sqlite:${join(site, "cms.db")}`,
        // Uploaded plugins and themes land here (ADR 0044), never in the repository.
        CMS_DATA_DIR: join(site, "data"),
        CMS_UPLOADS_DIR: join(site, "uploads"),
        CMS_CONFIG_DIR: join(site, "config"),
        CMS_SITE_DIR: site,
        CMS_CONFIG_FILE: join(site, "cms.config.ts"),
      },
    },
    {
      // From source: the site registers a secret setting (see the script).
      command: "node --conditions=development ../server/src/e2e-site.ts",
      url: `http://localhost:${FRESH_SITE.port}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: String(FRESH_SITE.port),
        CMS_BASE_URL: `http://localhost:${FRESH_SITE.port}`,
        CMS_AUTH_SECRET: "an-end-to-end-secret-with-at-least-32-chars",
        CMS_DATA_DIR: fresh,
        CMS_CONFIG_DIR: join(fresh, "config"),
        CMS_SITE_DIR: fresh,
        CMS_CONFIG_FILE: join(fresh, "cms.config.ts"),
      },
    },
    {
      command: "node ../server/dist/main.js",
      url: `${exitOrigin}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: String(EXIT_SITE.port),
        CMS_BASE_URL: exitOrigin,
        CMS_AUTH_SECRET: "an-end-to-end-secret-with-at-least-32-chars",
        CMS_ADMIN_EMAIL: ADMIN.email,
        CMS_ADMIN_PASSWORD: ADMIN.password,
        CMS_DATABASE_URL: exitDatabase,
        CMS_DATA_DIR: exitSite,
        CMS_UPLOADS_DIR: join(exitSite, "uploads"),
        CMS_CONFIG_DIR: join(exitSite, "config"),
      },
    },
    {
      command: "node ../server/dist/main.js",
      url: `${phase4Origin}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: String(PHASE4_EXIT_SITE.port),
        CMS_BASE_URL: phase4Origin,
        CMS_AUTH_SECRET: "an-end-to-end-secret-with-at-least-32-chars",
        CMS_ADMIN_EMAIL: ADMIN.email,
        CMS_ADMIN_PASSWORD: ADMIN.password,
        CMS_DATABASE_URL: phase4Database,
        CMS_DATA_DIR: phase4Site,
        CMS_UPLOADS_DIR: join(phase4Site, "uploads"),
        CMS_CONFIG_DIR: join(phase4Site, "config"),
      },
    },
    {
      command: "node ../server/dist/main.js",
      url: `${menusOrigin}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: String(MENUS_SITE.port),
        CMS_BASE_URL: menusOrigin,
        CMS_AUTH_SECRET: "an-end-to-end-secret-with-at-least-32-chars",
        CMS_ADMIN_EMAIL: ADMIN.email,
        CMS_ADMIN_PASSWORD: ADMIN.password,
        CMS_DATA_DIR: menusSite,
        CMS_UPLOADS_DIR: join(menusSite, "uploads"),
        CMS_CONFIG_DIR: join(menusSite, "config"),
        CMS_SITE_DIR: menusSite,
        CMS_CONFIG_FILE: join(menusSite, "cms.config.ts"),
      },
    },
    {
      command: "node ../server/dist/main.js",
      url: `${themesOrigin}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: String(THEMES_SITE.port),
        CMS_BASE_URL: themesOrigin,
        CMS_AUTH_SECRET: "an-end-to-end-secret-with-at-least-32-chars",
        CMS_ADMIN_EMAIL: ADMIN.email,
        CMS_ADMIN_PASSWORD: ADMIN.password,
        CMS_DATA_DIR: themesSite,
        CMS_UPLOADS_DIR: join(themesSite, "uploads"),
        CMS_CONFIG_DIR: join(themesSite, "config"),
      },
    },
    {
      command: "node ../server/dist/main.js",
      url: `${landingOrigin}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: String(LANDING_SITE.port),
        CMS_BASE_URL: landingOrigin,
        CMS_AUTH_SECRET: "an-end-to-end-secret-with-at-least-32-chars",
        CMS_ADMIN_EMAIL: ADMIN.email,
        CMS_ADMIN_PASSWORD: ADMIN.password,
        CMS_DATA_DIR: landingSite,
        CMS_UPLOADS_DIR: join(landingSite, "uploads"),
        CMS_CONFIG_DIR: join(landingSite, "config"),
      },
    },
    {
      command: "node ../server/dist/main.js",
      url: `${footerOrigin}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: String(FOOTER_FORM_SITE.port),
        CMS_BASE_URL: footerOrigin,
        CMS_AUTH_SECRET: "an-end-to-end-secret-with-at-least-32-chars",
        CMS_ADMIN_EMAIL: ADMIN.email,
        CMS_ADMIN_PASSWORD: ADMIN.password,
        CMS_DATA_DIR: footerSite,
        CMS_UPLOADS_DIR: join(footerSite, "uploads"),
        CMS_CONFIG_DIR: join(footerSite, "config"),
        CMS_SITE_DIR: footerSite,
        CMS_CONFIG_FILE: join(footerSite, "cms.config.ts"),
      },
    },
    ...formsSites.map(({ port, dir, origin }) => ({
      command: "node ../server/dist/main.js",
      url: `${origin}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: String(port),
        CMS_BASE_URL: origin,
        CMS_AUTH_SECRET: "an-end-to-end-secret-with-at-least-32-chars",
        CMS_ADMIN_EMAIL: ADMIN.email,
        CMS_ADMIN_PASSWORD: ADMIN.password,
        CMS_DATA_DIR: dir,
        CMS_UPLOADS_DIR: join(dir, "uploads"),
        CMS_CONFIG_DIR: join(dir, "config"),
      },
    })),
    {
      command: "node --conditions=development ../server/src/e2e-public-site.ts",
      url: `${publicOrigin}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: String(PUBLIC_SITE.port),
        CMS_BASE_URL: publicOrigin,
        CMS_AUTH_SECRET: "an-end-to-end-secret-with-at-least-32-chars",
        CMS_ADMIN_EMAIL: ADMIN.email,
        CMS_ADMIN_PASSWORD: ADMIN.password,
        CMS_DATA_DIR: publicSite,
        CMS_CONFIG_DIR: join(publicSite, "config"),
        CMS_SITE_DIR: publicSite,
        CMS_CONFIG_FILE: join(publicSite, "cms.config.ts"),
      },
    },
    {
      command: "node --conditions=development ../server/src/e2e-base-theme-site.ts",
      url: `${baseThemeOrigin}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: String(BASE_THEME_SITE.port),
        CMS_BASE_URL: baseThemeOrigin,
        CMS_AUTH_SECRET: "an-end-to-end-secret-with-at-least-32-chars",
        CMS_ADMIN_EMAIL: ADMIN.email,
        CMS_ADMIN_PASSWORD: ADMIN.password,
        CMS_DATA_DIR: baseThemeSite,
        CMS_UPLOADS_DIR: join(baseThemeSite, "uploads"),
        CMS_CONFIG_DIR: join(baseThemeSite, "config"),
        CMS_SITE_DIR: baseThemeSite,
        CMS_CONFIG_FILE: join(baseThemeSite, "cms.config.ts"),
      },
    },
    {
      command: "node ../server/dist/main.js",
      url: `${blankOrigin}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: String(STARTER_SITES.blank.port),
        CMS_BASE_URL: blankOrigin,
        CMS_AUTH_SECRET: "an-end-to-end-secret-with-at-least-32-chars",
        CMS_ADMIN_EMAIL: ADMIN.email,
        CMS_ADMIN_PASSWORD: ADMIN.password,
        CMS_SITE_DIR: blankSite,
      },
    },
    {
      // Its log holds the installer's link, which the test reads.
      command: `node ../server/dist/main.js > "${join(blogSite, "server.log")}" 2>&1`,
      url: `${blogOrigin}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: String(STARTER_SITES.blog.port),
        CMS_BASE_URL: blogOrigin,
        CMS_AUTH_SECRET: "an-end-to-end-secret-with-at-least-32-chars",
        CMS_SITE_DIR: blogSite,
      },
    },
  ],
});
