# @coreleaf/plugin-kit

Authoring API for sites and plugins.

- `defineCollection`, `defineSingleton`, `defineTaxonomy` and `defineConfig` validate a definition with its `@coreleaf/schema` contract and return it as written, so its literal types are kept.
- `DraftEntryValues<typeof collection>` (alias `EntryValues`) infers the values of an entry from the definition, every field optional; `PublishedEntryValues` makes `required` fields present.

```ts
import { defineCollection, type DraftEntryValues } from "@coreleaf/plugin-kit";

export const events = defineCollection({
  slug: "events",
  labels: { singular: "Event", plural: "Events" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "date", label: "Date", type: "date", mode: "date" },
  ],
});

type EventValues = DraftEntryValues<typeof events>; // { title?: string; date?: string }
```

## Plugins

A plugin is an ES module package with a static `plugin.json` and a module whose default export is `definePlugin({...})` ([ADR 0033](../../docs/adr/0033-plugin-package-manifest-and-lifecycle.md)). The site reads `plugin.json` without running anything; the module is imported only when the plugin is activated. `definePlugin` is strict: a misspelt hook is an error.

```ts
import { definePlugin } from "@coreleaf/plugin-kit";

export default definePlugin({
  async activate(context) {
    context.logger.info("activated");
  },
});
```

The context grants only what `plugin.json` asks for and the administrator approved (`tables`, `content`, `media`, …); anything else throws `PluginPermissionError` naming the permission ([ADR 0034](../../docs/adr/0034-plugin-permissions-and-scoped-context.md)).

## Settings and secrets

A plugin declares its settings and secrets in `plugin.json`, with the field vocabulary, and asks for the `settings` permission ([ADR 0039](../../docs/adr/0039-plugin-settings-and-secrets.md)). The admin shows their form under **Plugins → Settings**, `cms.config.ts` can lock them, and the config export carries them; a secret is never shown or exported.

```json
{
  "permissions": { "settings": true },
  "settings": [
    { "name": "sender", "label": "Sender", "type": "email", "default": "site@example.com" },
    { "name": "retries", "label": "Retries", "type": "number", "integer": true, "min": 0 }
  ],
  "secrets": [{ "name": "apiKey", "label": "API key", "env": "ACME_MAILER_KEY" }],
  "settingLabels": { "sender": { "es": "Remitente" } }
}
```

Settings take `text`, `url`, `email`, `number`, `boolean` and `select`. They are stored as `plugin.<package name>.<name>`: in `cms.config.ts`, `settings: { "plugin.@acme/mailer.sender": "news@example.com" }` locks one.

```ts
export default definePlugin({
  async activate(context) {
    const sender = context.settings.get("sender"); // synchronous: a snapshot the core refreshes
    await context.settings.set({ retries: 3 }); // checked as the admin checks it
    const key = await context.settings.secret("apiKey"); // throws when it has no value
  },
});
```

A secret's `env` is the variable the admin suggests: it is read once the secret points to it (`{ "$env": "ACME_MAILER_KEY" }`), or the value is stored encrypted. A missing secret never stops the site. Uninstalling with "delete its data" deletes the stored settings too.

## Content types

### Summary and image

Each entry has a summary and an image ([ADR 0046](../../docs/adr/0046-definition-roles-instead-of-slugs.md)), which the feed, templates (`entry.preview`, and each item of a listing) and plugins' heads use. A collection names its fields with `fieldRoles: { summary: "blurb", image: "photo" }` (a top-level public `text` and `media` field). Without it, a field named `excerpt` (`SUMMARY_FIELD`, text) and one named `featuredImage` (`IMAGE_FIELD`, media) play those roles. Without a summary field, the summary is the plain text of the first public rich text field, cut at a word to 500 characters (`summarySource: "derived"`).

### Declared in plugin.json

A plugin declares its own collections, taxonomies and singletons in `plugin.json`, with the contracts of `cms.config.ts`, and lists their slugs in the `content:define` permission ([ADR 0044](../../docs/adr/0044-installing-updating-and-rolling-back-plugins-and-themes.md)). Their slugs are reserved at install; they are created at activation; while the plugin is not running, their content is kept and editable but not served. Reading and writing its own entries still needs `content:read` and `content:write` with those slugs.

A collection may declare roles the core reads instead of slugs ([ADR 0046](../../docs/adr/0046-definition-roles-instead-of-slugs.md)): `"frontPage": true` (Reading may choose its entries as the front page), `"index": true` (the site's index: the posts page and `/feed.xml`; at most one served, so a second plugin with it is refused at activation) and `"templates": "page"` (rendered with the `page` templates instead of `single`).

Its URL pattern can follow one of its settings, so the site's administrator chooses it ([ADR 0047](../../docs/adr/0047-url-patterns-that-follow-a-setting.md)):

```json
{
  "permissions": { "content:define": { "slugs": ["products"] }, "settings": true },
  "settings": [
    { "name": "permalink", "label": "Permalink", "type": "text", "default": "/shop/:slug" }
  ],
  "collections": [
    {
      "slug": "products",
      "labels": { "singular": "Product", "plural": "Products" },
      "fields": [{ "name": "title", "label": "Title", "type": "text", "required": true }],
      "routing": { "pattern": { "setting": "permalink" } }
    }
  ]
}
```

The setting must be a text setting whose default is a pattern. The core owns the change: a value that is not a pattern is refused on the setting, the admin says how many published entries change address and saves only once that is confirmed, and their old addresses redirect to the new ones. A new version of the plugin never moves the URLs back to the default.

## API routes

A plugin with the `api:routes` permission serves routes under `/api/plugins/<package name>` ([ADR 0038](../../docs/adr/0038-plugin-extension-points.md)). Each is declared with `pluginRoute`: Zod checks its params, query and JSON body before the handler runs, and its answer after (only what the schema declares is sent).

```ts
import { definePlugin, json, pluginRoute } from "@coreleaf/plugin-kit";
import { z } from "zod";

export default definePlugin({
  routes: [
    pluginRoute({
      method: "POST",
      path: "/notes/:id", // POST /api/plugins/@acme/notes/notes/:id
      summary: "Adds text to a note",
      access: { capability: "content:edit" }, // or "public", or "session"
      params: z.object({ id: z.uuid() }),
      body: z.object({ text: z.string().max(500) }),
      response: json(z.object({ id: z.uuid(), length: z.number() }), 201),
      async handler({ params, body, user }, context) {
        context.logger.info("note", { by: user?.id });
        return { id: params.id, length: body.text.length };
      },
    }),
  ],
});
```

The core's session, origin check, body limit and access check apply. The handler gets the user as `{ id, role }` (or `null`) and the plugin's context, never the request itself. A route answers 404 while its plugin is deactivated.

## Outgoing requests

A plugin with `http:fetch` calls the hosts its `plugin.json` lists ([ADR 0040](../../docs/adr/0040-network-safety-for-plugins.md)):

```json
"permissions": { "http:fetch": { "hosts": ["api.example.com"] } }
```

```ts
const response = await context.http.fetch("https://api.example.com/v1/orders", {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
  body: JSON.stringify(order),
  timeoutMs: 5000, // 10 s by default, at most 30 s
});
if (!response.ok) throw new Error(`The API answered ${response.status}`);
```

Only `http:` and `https:`, only the listed hosts, and only public addresses: the host is resolved and every address checked, and so is each redirect. The whole request has a deadline and its answer a size limit (5 MB by default, `maxBytes` up to 20 MB). It never retries: throw from a job and let the core retry it.

## Incoming webhooks

A plugin with `webhooks:incoming` receives webhooks at `POST /api/plugins/<package name>/webhooks/<path>`, without a session:

```ts
import { definePlugin, pluginWebhook } from "@coreleaf/plugin-kit";

export default definePlugin({
  webhooks: [
    pluginWebhook({
      path: "/stripe",
      summary: "Stripe events",
      maxBytes: 64 * 1024, // 256 KB by default, at most 1 MB
      rateLimit: { max: 120, windowMs: 60_000 }, // per source; 60 a minute by default
      replay: { timestamp: "x-timestamp", id: "x-event-id" }, // refused if old or seen
      async handler(request, context) {
        const signature = request.headers["x-signature"] ?? "";
        if (!request.verifyHmac({ secret: context.settings.secret("signingSecret"), signature })) {
          return { status: 401 };
        }
        const event = request.json() as { type: string };
        await context.jobs.enqueue("handleEvent", event, { key: request.headers["x-event-id"] });
        return { status: 204 };
      },
    }),
  ],
});
```

- Check the signature on the **raw body** (`request.rawBody`, which `verifyHmac` uses unless you pass `payload`) before trusting the body.
- Answer fast: queue the work as a job and return.
- A 2xx or 4xx answer is yours; a throw is a 500. The rate limits and seen ids are counted per process.

## The head of public pages

A plugin with `render:head` adds meta tags, links and JSON-LD to public pages ([ADR 0038](../../docs/adr/0038-plugin-extension-points.md)). It describes them as data; the core checks, serializes and escapes them.

```ts
import { definePlugin } from "@coreleaf/plugin-kit";

export default definePlugin({
  head(page, context) {
    return [
      { kind: "meta", name: "twitter:card", content: "summary_large_image" },
      { kind: "link", rel: "alternate", href: `/es${page.path}`, hreflang: "es" },
      {
        kind: "jsonLd",
        data: { "@context": "https://schema.org", "@type": "WebPage", url: page.url },
      },
    ];
  },
});
```

- `page` gives the path, the canonical URL, the locale, the route's `kind`, and the entry's or term's id and slug.
- It gives what the page shows too, resolved by the core, with no `content:read` needed ([ADR 0048](../../docs/adr/0048-seo-by-shape.md)): `page.site` (its name and tagline), `page.label` (the page's own label, as its `<title>` starts; `null` on the front page), `page.termDescription`, and `page.shown` for an entry:
  - `roles`: whether its collection is the site's `index` or may be the `frontPage` (ADR 0046);
  - `preview`: its `summary` (with `summarySource`, `"field"` or `"derived"`) and its `image` (the media item, with every variant);
  - `seo`: its SEO group, when its collection has a public top-level group `seo` with the text fields `title` and `description` (and optionally the media field `image`); `null` otherwise.
- That is data, not a policy: shorten the summary with `shorten(text, 160)`, pick an image's variant, and decide what to use when the SEO group is empty. The bundled [`seo` plugin](../../plugins/seo/README.md) is an example, and the one your SEO plugin replaces.
- Declare in `plugin.json` what it writes, next to the permission: `"head": { "meta": ["og:*", "twitter:card"], "jsonLd": true, "links": ["alternate"] }` (`og:*` is every `og:` key). The page leaves out, with a warning, anything it writes outside that ([ADR 0048](../../docs/adr/0048-seo-by-shape.md)).
- Two active plugins may declare the same keys: activating the second shows the admin what both write and offers to deactivate the other in the same step. If both stay active, the one activated last wins those keys, and System says so with both names.
- No scripts that run, no stylesheets, no `http-equiv`, and not the core's own `description`, `robots` or `viewport`. Links take a closed list of relations; hrefs are http(s) URLs or paths.
- It runs when a page renders, a second at most; a cached page keeps what it added. If it throws or gives something out of the contract, the page renders without it and the server logs a warning.

## Redirect rules

A plugin with `redirects` keeps redirect rules; the core stores them and applies them to paths that no page, archive, term or slug history holds, while the plugin runs ([ADR 0038](../../docs/adr/0038-plugin-extension-points.md)).

```ts
export default definePlugin({
  routes: [
    pluginRoute({
      method: "POST",
      path: "/rules",
      summary: "Adds a redirect rule",
      access: { capability: "settings:manage" },
      body: z.object({ source: z.string(), destination: z.string() }),
      response: json(z.object({ id: z.string() }), 201),
      async handler({ body }, context) {
        const rule = await context.redirects.add({ ...body, match: "exact", status: 301 });
        return { id: rule.id };
      },
    }),
  ],
});
```

- `source` is a path such as `/old-page`; with `match: "prefix"` it also takes the paths under it and keeps the rest (`/blog/a` by `/blog → /news` goes to `/news/a`).
- `destination` is a path of the site or an http(s) URL. The request's query string is never added to it.
- Saving refuses, with a field error and a code: `/`, paths under `/api`, `/admin`, `/assets` and `/media`, a path a published page holds (`redirect_live_path`), a source another rule has (`redirect_taken`), and a rule that loops (`redirect_cycle`). A plugin keeps at most 10 000 rules (`redirect_limit`).
- `list()` marks `shadowed` a rule whose path a page published later took: the page wins.

## Public forms

A plugin with `forms:public` receives forms from visitors at `POST /api/forms/<package name>/<name>` ([ADR 0040](../../docs/adr/0040-network-safety-for-plugins.md)):

```ts
import { definePlugin, pluginForm } from "@coreleaf/plugin-kit";
import { z } from "zod";

export default definePlugin({
  forms: [
    pluginForm({
      name: "contact",
      summary: "The contact form",
      fields: z.object({ email: z.email(), message: z.string().min(1).max(2000) }),
      rateLimit: { max: 3, windowMs: 60_000 }, // per address; 5 a minute by default
      async handler({ fields, user }, context) {
        await context.tables.insert("messages", { id: crypto.randomUUID(), ...fields });
        return { redirect: "/thanks" }; // where a plain form goes; { body } answers a script
      },
    }),
  ],
});
```

Render the form with `<HoneypotField />` inside it, and post it from the site:

```tsx
<form method="post" action="/api/forms/@acme/contact/contact">
  <HoneypotField />
  {/* your fields */}
</form>;
```

- A plain form is sent on with a 303 to your `redirect`, or back to its page; a request with `Accept: application/json` gets your `body` (or a 204). It works without JavaScript.
- The core refuses a form that does not come from the site (`Origin`, or `Sec-Fetch-Site: same-origin`), limits submissions per address and size, checks the fields with your schema (issues located in the body), and drops quietly what the honeypot or an antispam hook catches. There is no CSRF token: cached pages are shared by visitors.
- **Antispam:** a plugin with `forms:public` may give `antispam(submission, context)`, run before every public form's handler; `true` drops the submission. If it throws or takes more than 2 seconds, the submission goes through.

## Scheduled jobs

A plugin with the `jobs` permission runs work in the background ([ADR 0041](../../docs/adr/0041-scheduled-jobs.md)): one-off jobs it queues, and recurring ones the core queues.

```ts
import { definePlugin } from "@coreleaf/plugin-kit";

export default definePlugin({
  jobs: {
    // One-off: queued by the plugin, with a JSON payload of at most 64 KB.
    sendConfirmation: {
      maxAttempts: 3, // 1 to 10, 5 by default
      async run(payload, context, signal) {
        // Idempotent: after a crash, a job may run again.
      },
    },
    // Recurring: every hour, counted from the end of the last run (at least a minute).
    cleanUp: { every: 60 * 60 * 1000, run: async (_payload, context) => {} },
  },
});

// Anywhere the plugin has its context, such as a route's handler:
// await context.jobs.enqueue("sendConfirmation", { order }, { key: `order-${order}` });
```

- **At least once.** A job may run twice (a crash after it ran, before it was recorded), so its `run` must be idempotent. A `key` keeps one job per name and key while it is queued.
- **Retries.** A throw fails the attempt; it is tried again 30 seconds later, then after twice as long each time, up to an hour. After its last attempt the job is dead: System lists it with its error and a "Retry" button.
- **Timeout.** An attempt has 60 seconds. Then it counts as failed and `signal` aborts, but the core cannot stop your code: pass `signal` to `fetch` and check it between steps, and split long work into several jobs.
- **Deactivated plugins** keep their jobs queued; they run once the plugin is active again. Uninstalling with "delete its data" deletes them.

## Blocks

Blocks are nodes of the rich text that editors insert from the editor's `/` menu or its Insert menu ([ADR 0036](../../docs/adr/0036-blocks-and-sections.md)). `plugin.json` declares them; the module only renders them.

- `namespace` (kebab-case, by convention from the package: `@acme/forms` → `acme-forms`) names their types in documents, `<namespace>/<block>`. It is fixed for the package: an update cannot change it.
- Each block has a translated `label`, a `description`, its `attrs` in the field vocabulary (`text`, `url`, `number`, `boolean`, `select`, `media`, `group`, `multiple` included) and `attrLabels` translating them. The server builds their schema: a draft is checked as it is saved, and publishing asks for required attrs, a group's `min` and every image's alternative text (or `""`, decorative). A `url` is checked as any link is.
- The module gives a Preact `render` for each block, by its name in `plugin.json`; activation is refused when they do not match. Render with `h` from `preact`: text goes through its escaping.
- While the plugin is deactivated, its blocks stay in the documents, render nothing on the site and are locked in the editor; the dialog of the deactivation and **Settings → System** say how many entries use them.

```json
{
  "namespace": "acme-notes",
  "blocks": {
    "note": {
      "label": { "label": "Note", "translations": { "es": "Nota" } },
      "attrs": [{ "name": "text", "label": "Text", "type": "text", "required": true }],
      "attrLabels": { "text": { "es": "Texto" } }
    }
  },
  "assets": [{ "path": "./styles.css", "uses": { "blocks": ["note"] } }]
}
```

```ts
import { definePlugin } from "@coreleaf/plugin-kit";
import { h } from "preact";

export default definePlugin({
  blocks: {
    note: {
      render: ({ node }) => h("aside", { class: "acme-note" }, String(node.attrs?.["text"] ?? "")),
    },
  },
});
```

### Loading what a block shows

A block gets only its attrs, and its render is synchronous. To show what the plugin keeps (a table, a setting), give it a `load`: it runs before the page renders, beside the template's queries, and its result reaches `render` as `data`.

```ts
export default definePlugin({
  blocks: {
    note: {
      async load(attrs, ctx) {
        const [row] = await ctx.context.tables.select("notes", { key: String(attrs.key) });
        ctx.tag(`note:${attrs.key}`); // dropped by context.pages.invalidate("note:…")
        return { text: row?.text ?? "" };
      },
      render: ({ data }) => <p>{(data as { text: string }).text}</p>,
      fallback: () => <p>Not available right now.</p>,
    },
  },
});
```

- A second at most. If it throws or takes longer, the block shows `fallback` (nothing by default) and the page is not cached.
- Call `ctx.private()` when what it loaded is for this visitor only: the page is never cached.
- Restricted content belongs in the plugin's tables, never in the block's attrs: the attrs reach the public API, the feed and search.

### Pages that vary by visitor

A plugin can make public pages vary by something about the visitor, such as a membership level (ADR 0042). Declare the dimension in `plugin.json`, with the `cache:visitor` permission and a `namespace`:

```json
"visitor": { "level": { "values": ["free", "pro"], "anonymous": "free" } }
```

and compute it in the module:

```ts
export default definePlugin({
  visitor: {
    async level(user, context) {
      const [row] = await context.tables.select("levels", { user_id: user.id });
      return row?.level === "pro" ? "pro" : "free";
    },
  },
});
```

- The value is kept a minute per user: a changed level shows when that minute ends. A throw, a timeout (a second) or a value not in `values` gives the anonymous value.
- A block's `load` reads it with `ctx.visitor("<namespace>:level")`, a template with `visitor(...)`. The page is cached once per value.
- At most 16 values: a dimension is never one value per user. For something personal, call `ctx.private()`.
- The cache's variation is not access control: keep restricted content in your tables, never in a block's attrs.

### Admin pages

A plugin adds screens to the admin as precompiled ES modules of its package, declared in `plugin.json` with the `admin:ui` permission:

```json
"permissions": { "admin:ui": true },
"admin": {
  "pages": [
    {
      "name": "reports",
      "label": { "label": "Reports", "translations": { "es": "Informes" } },
      "capability": "settings:manage",
      "module": "./admin/reports.js"
    }
  ],
  "files": ["./admin/chunk-a1b2.js"]
}
```

- The page is at `/admin/plugins/<package name>/<name>`, linked in the sidebar for users with its capability.
- Its module's default export is a React component. It receives `plugin`, `page`, `locale` and `api`, a client for the plugin's own routes.
- **Not a sandbox.** The module runs in the admin's origin with the administrator's cookie. `api` is a convenience, not a limit: the code can call any API the administrator can. Install only plugins from sources you trust.
- Import only `react`, `react/jsx-runtime`, `react-dom` and `@coreleaf/admin-ui` by name: the admin's import map gives its own copy of each. Every other module must be a relative file listed in `admin` (`pages`, `slots`, `blockEditors` or `files`). Use `@coreleaf/admin-ui`'s components and `registerMessages` for your texts; never Tailwind.
- Build them with those names external, for example with Vite:

```ts
export default defineConfig({
  build: {
    lib: { entry: { reports: "src/admin/reports.tsx" }, formats: ["es"] },
    outDir: "admin",
    rollupOptions: {
      external: ["react", "react/jsx-runtime", "react-dom", "@coreleaf/admin-ui"],
    },
  },
});
```

- **Slots**: `"slots": [{ "slot": "entry.sidebar", "module": "./admin/entry.js", "collections": ["posts"] }]`. `entry.sidebar` receives `collection` and `entry` (the REST API's `EntryResponse`, or null before it is saved), read-only; `dashboard` and `plugin.settings` receive the common props. Each is a panel of its own, loaded when shown.
- **Block editors**: `"blockEditors": { "<block>": "./admin/<block>-editor.js" }`. The component receives `block`, `attrs`, `onChange(attrs)` and `issues` (messages by attr name). The attrs are checked as the generated form checks them, so an editor cannot skip a rule. If it fails, the admin shows the generated form.
- The props' types are in `@coreleaf/admin-ui`: `PluginPageProps`, `PluginEntrySidebarProps`, `PluginPanelProps`, `PluginBlockEditorProps`.
- `cms check` and the install refuse an import outside those names, and a module that bundles its own copy of React or ReactDOM, with the file, line and column. That second check is a safety net, not a guarantee.

### Styles and islands

- Every file in `assets` says what uses it: a stylesheet names its blocks (`uses.blocks`) and is linked only on pages that use one of them, before the theme's styles, so a theme can restyle it. A plugin has no global styles.
- A script is an island (`uses.islands`), named after the namespace: `acme-notes-counter`. A block's render renders it with `defineIsland`, as a theme does (see the guide for theme authors in `themes/base/README.md`); the core adds it to the page's import map and its CSP hash, only on pages that use it.
- An island's file imports only `preact`, `preact/hooks`, `preact/jsx-runtime` and relative files listed as scripts. Check it before you ship, without a site:

```sh
pnpm --filter coreleaf cli check path/to/your-plugin          # or: cli plugin check …
pnpm --filter coreleaf cli check path/to/your-plugin --json   # for CI and agents
```

The bundled `sections` plugin (`plugins/sections`) is a complete example.

## Uploading a package as a zip

An administrator can upload a theme or a plugin as a zip from the admin (ADR 0044). Before any of its code runs, the zip is refused if it holds anything but regular files and folders, names with a backslash, `..` or a case clash, more than 2 000 entries, more than 50 MB extracted or 20 MB in one file, or a file that inflates like a zip bomb; then the package gets the same check as `cms check --upload`.

An uploaded package has no `node_modules`. Its server code imports by name only what the server shares with it, the core's own copies:

- `@coreleaf/plugin-kit`, `preact`, `preact/hooks`, `preact/jsx-runtime` and `zod`;
- Node's modules (`node:fs`, …);
- its own files, relatively, with their extension.

Bundle everything else into your build, and mark those names as external. Check the result with:

```sh
pnpm cli check --upload ./my-plugin
```

A folder without `node_modules` is checked that way even without `--upload`.

The zip holds the package's folder, or its files at the top: `package.json`, `plugin.json` (or `theme.json`) and what they name. Upload it in **Plugins** or **Appearance**; that needs the `plugins:install` capability (administrators) and `plugins.allowUploads` in `cms.config.ts`, on by default. Uploading only checks and keeps it: nothing of it runs until it is installed and activated. A version never changes: uploading the same zip again changes nothing, and other files need a new version. A package that `cms.config.ts` declares is the deployment's: it cannot be uploaded, and when `cms.config.ts` later declares a package that was uploaded, the site uses the one of `cms.config.ts`.

To update an uploaded plugin, upload the zip of its new version and choose **Update to x.y.z** in Plugins: no restart is needed. The dialog lists the permissions the new version adds; confirming approves them. The new module is imported and checked first; then the current version stops (`deactivate`), the tables change (copied first), and the new version starts (`activate`). If the new version fails, the copy is restored and the current version runs again. Restart the server when convenient afterwards: Node keeps the previous module in memory until then, and System says so.

**Roll back to x.y.z** in Plugins returns to the version the last update came from. If the update changed the plugin's tables, the copy taken before it comes back, and the dialog first counts the records created since that would be lost; otherwise only the previous version's files are used. The site's content is never touched. The version in use and the two previous ones are kept; **Delete previous versions** removes the others.

Uninstalling a plugin with **Delete its data** keeps a copy of its tables. If you install it again while that copy is kept, the admin offers to restore its data, after counting the rows per table that come back; only its tables were copied, so its settings, queued jobs and redirect rules do not return. **Restore its data** stays on the plugin until its tables change again or the copy is deleted in System.

Uploaded themes have versions too: see the theme guide in `themes/base/README.md`.
