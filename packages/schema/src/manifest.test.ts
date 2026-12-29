import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as barrel from "./index.ts";
import {
  declaredPermissions,
  PERMISSIONS,
  type Permission,
  PLUGIN_COLUMN_TYPES,
  PLUGIN_ICONS,
  PLUGIN_TABLE_NAME_MAX_LENGTH,
  type PluginManifestInput,
  PluginManifestSchema,
  permissionScope,
  pluginTableName,
  type ThemeManifestInput,
  ThemeManifestSchema,
  unapprovedPermissions,
} from "./manifest.ts";

const products = {
  slug: "products",
  labels: { singular: "Product", plural: "Products" },
  fields: [{ name: "title", label: "Title", type: "text" }],
};

const plugin = {
  name: "@acme/seo-tools",
  version: "1.4.0",
  engines: { cms: "^0.1.0" },
  entry: "./dist/index.js",
  label: { label: "SEO tools", translations: { es: "Herramientas SEO" } },
  permissions: { "content:read": { collections: ["posts"] }, settings: true },
} satisfies PluginManifestInput;

const theme = {
  name: "theme-aurora",
  version: "2.0.0-beta.1",
  engines: { cms: ">=0.1.0 <1.0.0" },
  tokens: {
    colors: {
      primary: "#3b82f6",
      surface: "oklch(98% 0.01 250)",
      ink: "oklch(0.2 0.02 250 / 80%)",
    },
    spacing: { none: "0", sm: "0.5rem", md: "16px", wide: "100%" },
    typography: { body: { font: "inter", weight: 400 }, mono: { font: "mono" } },
  },
  fonts: {
    inter: {
      kind: "self-hosted",
      label: "Inter",
      family: "Inter",
      faces: [
        { path: "./fonts/inter-400.woff2", weight: 400 },
        { path: "./fonts/inter-700.woff2", weight: 700 },
      ],
      fallback: ["system-ui", "sans-serif"],
    },
    mono: { kind: "system", label: "Monospace", stack: ["ui-monospace", "Menlo", "monospace"] },
  },
  menuLocations: { header: { label: "Header" }, footer: { label: "Footer" } },
  namedTemplates: {
    pages: { contact: { label: "Contact" }, "full-width": { label: "Full width" } },
  },
  assets: [
    { path: "./dist/style.css" },
    { path: "./dist/gallery.css", uses: { blocks: ["image"] } },
    { path: "./fonts/inter-400.woff2" },
    { path: "./fonts/inter-700.woff2" },
    { path: "./images/logo.svg" },
  ],
} satisfies ThemeManifestInput;

describe("PluginManifestSchema", () => {
  it("accepts an editor's $schema and still refuses any other unknown key", () => {
    const withSchema = { ...plugin, $schema: "../node_modules/x/plugin.schema.json" };
    expect(PluginManifestSchema.safeParse(withSchema).error?.issues).toBeUndefined();
    expect(PluginManifestSchema.safeParse({ ...plugin, $schemas: "x" }).success).toBe(false);
    expect(PluginManifestSchema.safeParse({ ...plugin, $schema: 1 }).success).toBe(false);
  });

  it("refuses API routes to a plugin named after the core's routes under /api/plugins (ADR 0038)", () => {
    const named = (name: string) =>
      PluginManifestSchema.safeParse({ ...plugin, name, permissions: { "api:routes": true } }).error
        ?.issues;
    expect(named("install")).toEqual([
      expect.objectContaining({
        path: ["name"],
        message:
          'A plugin named "install" cannot have API routes: the core\'s own plugin routes use that name',
      }),
    ]);
    expect(named("@acme/install")).toBeUndefined();
    expect(
      PluginManifestSchema.safeParse({ ...plugin, name: "install", permissions: {} }).success,
    ).toBe(true);
  });

  it("declares visitor dimensions (ADR 0042): few shared values, the anonymous one among them, with cache:visitor and a namespace", () => {
    const member = {
      ...plugin,
      namespace: "acme-members",
      permissions: { "cache:visitor": true },
      visitor: { level: { values: ["free", "pro"], anonymous: "free" } },
    };
    expect(PluginManifestSchema.safeParse(member).error?.issues).toBeUndefined();
    expect(PluginManifestSchema.parse(plugin).visitor).toEqual({});
    const issues = (changes: Record<string, unknown>) =>
      (PluginManifestSchema.safeParse({ ...member, ...changes }).error?.issues ?? []).map(
        (issue) => `${issue.path.join(".")}: ${issue.message}`,
      );
    expect(issues({ permissions: {} })).toEqual([
      "permissions.cache:visitor: A plugin that declares visitor dimensions needs the cache:visitor permission",
    ]);
    const { namespace: _, ...unnamed } = member;
    expect(
      (PluginManifestSchema.safeParse(unnamed).error?.issues ?? []).map((issue) => issue.message),
    ).toEqual([
      "A plugin with visitor dimensions declares its namespace: they are named <namespace>:<name>",
    ]);
    expect(issues({ visitor: { level: { values: ["free"], anonymous: "pro" } } })).toEqual([
      'visitor.level.anonymous: "pro" is not one of its values',
    ]);
    expect(issues({ visitor: { level: { values: ["free", "free"], anonymous: "free" } } })).toEqual(
      ["visitor.level.values.1: Listed twice"],
    );
    // Never one value per user: at most 16.
    const many = Array.from({ length: 17 }, (_, i) => `v${i}`);
    expect(issues({ visitor: { level: { values: many, anonymous: "v0" } } })).toHaveLength(1);
    expect(issues({ visitor: { level: { values: ["Pro"], anonymous: "Pro" } } })).toHaveLength(2);
    expect(issues({ visitor: { "my-level": { values: ["a"], anonymous: "a" } } })).toEqual([
      "visitor.my-level: Use camelCase, e.g. level",
    ]);
    const five = Object.fromEntries(
      ["a", "b", "c", "d", "e"].map((name) => [name, { values: ["x"], anonymous: "x" }]),
    );
    expect(issues({ visitor: five })).toEqual([
      "visitor: A plugin declares at most 4 visitor dimensions",
    ]);
  });

  it("declares admin code (ADR 0037): pages, slots and block editors, with admin:ui", () => {
    const withAdmin = {
      ...plugin,
      namespace: "acme-seo",
      permissions: { "admin:ui": true },
      blocks: { hero: { label: { label: "Hero" }, attrs: [] } },
      admin: {
        pages: [
          {
            name: "reports",
            label: { label: "Reports", translations: { es: "Informes" } },
            capability: "settings:manage",
            module: "./admin/reports.js",
          },
        ],
        slots: [
          { slot: "entry.sidebar", module: "./admin/score.js", collections: ["posts"] },
          { slot: "dashboard", module: "./admin/widget.mjs" },
        ],
        blockEditors: { hero: "./admin/hero.js" },
        files: ["./admin/chunk-1.js"],
      },
    };
    expect(PluginManifestSchema.safeParse(withAdmin).error?.issues).toBeUndefined();
    const issues = (admin: Record<string, unknown>, changes: Record<string, unknown> = {}) =>
      (
        PluginManifestSchema.safeParse({
          ...withAdmin,
          ...changes,
          admin: { ...withAdmin.admin, ...admin },
        }).error?.issues ?? []
      ).map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    expect(issues({}, { permissions: {} })).toEqual([
      "permissions.admin:ui: A plugin with admin code needs the admin:ui permission",
    ]);
    expect(issues({ blockEditors: { gallery: "./admin/gallery.js" } })).toEqual([
      'admin.blockEditors.gallery: No block "gallery" in this plugin',
    ]);
    expect(
      issues({ slots: [{ slot: "dashboard", module: "./admin/w.js", collections: ["posts"] }] }),
    ).toEqual(["admin.slots.0.collections: Only an entry.sidebar slot shows for some collections"]);
    expect(issues({ pages: [...withAdmin.admin.pages, ...withAdmin.admin.pages] })).toEqual([
      "admin.pages.1.name: Listed twice",
    ]);
    expect(issues({ files: ["./admin/style.css"] })).toEqual([
      "admin.files.0: An admin module is a .js or .mjs file",
    ]);
    expect(issues({ files: ["../outside.js"] })).toHaveLength(1);
    expect(
      issues({}, { assets: [{ path: "./admin/reports.js", uses: { islands: ["acme-seo-x"] } }] }),
    ).toEqual([
      "admin: ./admin/reports.js is listed in assets too: admin modules are never public pages' files",
    ]);
  });

  it("accepts a valid manifest, with no permissions and no tables by default", () => {
    expect(PluginManifestSchema.safeParse(plugin).error?.issues).toBeUndefined();
    const { permissions: _, ...rest } = plugin;
    expect(PluginManifestSchema.parse(rest)).toMatchObject({ permissions: {}, tables: {} });
  });

  it("accepts every permission of the vocabulary, scoped where it takes a scope", () => {
    const permissions = {
      "content:read": { collections: ["posts", "pages"] },
      "content:write": { collections: ["submissions"] },
      "content:define": { slugs: ["products"] },
      "media:read": true,
      "media:write": true,
      tables: true,
      settings: true,
      "api:routes": true,
      "forms:public": true,
      "webhooks:incoming": true,
      "http:fetch": { hosts: ["api.stripe.com", "hooks.example.org"] },
      jobs: true,
      "mail:send": true,
      "render:head": true,
      "render:csp": { "img-src": ["tileUrl"] },
      redirects: true,
      "admin:ui": true,
      "cache:visitor": true,
    } satisfies Record<Permission, unknown>;
    const parsed = PluginManifestSchema.parse({
      ...plugin,
      permissions,
      collections: [products],
      head: { meta: ["twitter:*"] },
      namespace: "acme-seo",
      blocks: { map: { label: { label: "Map" }, csp: { "img-src": ["tileUrl"] } } },
      settings: [{ name: "tileUrl", label: "Tiles", type: "text", default: "" }],
    });
    expect(declaredPermissions(parsed.permissions)).toEqual([...PERMISSIONS]);
  });

  it("declares what render:head writes, and needs the permission for it (ADR 0048)", () => {
    const issues = (manifest: Record<string, unknown>) =>
      PluginManifestSchema.safeParse({ ...plugin, ...manifest }).error?.issues.map((i) => ({
        path: i.path,
        message: i.message,
      }));
    expect(issues({ permissions: { "render:head": true } })).toEqual([
      {
        path: ["head"],
        message:
          "A plugin with render:head declares what it writes in the head: head: { meta, jsonLd, links }",
      },
    ]);
    expect(issues({ head: { jsonLd: true } })).toEqual([
      {
        path: ["permissions", "render:head"],
        message:
          "A plugin that declares what it writes in the head needs the render:head permission",
      },
    ]);
    expect(issues({ permissions: { "render:head": true }, head: {} })?.[0]?.message).toBe(
      "Declare what it writes in the head: meta keys, jsonLd or links",
    );
    expect(
      issues({ permissions: { "render:head": true }, head: { meta: ["og:**"] } })?.[0]?.message,
    ).toBe("Use a name such as description, or a family such as og:*");
  });

  describe("a URL pattern that follows a setting (ADR 0047)", () => {
    const permalink = {
      name: "permalink",
      label: "Permalink",
      type: "text",
      default: "/shop/:slug",
    };
    const bound = (settings: unknown[], routing: unknown = { pattern: { setting: "permalink" } }) =>
      PluginManifestSchema.safeParse({
        ...plugin,
        permissions: { "content:define": { slugs: ["products"] }, settings: true },
        collections: [{ ...products, routing }],
        settings,
      });

    it("starts as the setting's default, bound to the setting", () => {
      expect(bound([permalink]).data?.collections[0]?.routing).toEqual({
        pattern: "/shop/:slug",
        setting: "permalink",
      });
    });

    it.each([
      ["a setting it does not declare", [], /declare it in settings as a text setting/],
      [
        "a setting that is not text",
        [{ name: "permalink", label: "Permalink", type: "number", default: 1 }],
        /a text setting with a default pattern/,
      ],
      [
        "a setting without a default",
        [{ name: "permalink", label: "Permalink", type: "text" }],
        /a text setting with a default pattern/,
      ],
      [
        "a default that is not a pattern",
        [{ ...permalink, default: "/shop" }],
        /must include :slug, :id or :path/,
      ],
    ])("is refused for %s", (_label, settings, message) => {
      const result = bound(settings);
      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.message).join("\n")).toMatch(message);
      expect(result.error?.issues[0]?.path.slice(0, 4)).toEqual([
        "collections",
        0,
        "routing",
        "pattern",
      ]);
    });

    it("refuses a written pattern that is not the setting's default", () => {
      const result = bound([permalink], { pattern: "/store/:slug", setting: "permalink" });
      expect(result.error?.issues.map((issue) => issue.message)).toEqual([
        'A pattern that follows the setting "permalink" starts as its default: write { "setting": "permalink" }',
      ]);
    });
  });

  describe("content types (ADR 0044)", () => {
    const brands = { slug: "brands", labels: { singular: "Brand", plural: "Brands" } };
    const shop = {
      slug: "shop",
      label: "Shop",
      fields: [{ name: "phone", label: "Phone", type: "text" }],
    };

    it("declares collections, taxonomies and singletons with the contracts of cms.config.ts", () => {
      const parsed = PluginManifestSchema.parse({
        ...plugin,
        permissions: { "content:define": { slugs: ["products", "brands", "shop"] } },
        collections: [products],
        taxonomies: [brands],
        singletons: [shop],
      });
      expect(parsed.collections.map((c) => c.slug)).toEqual(["products"]);
      expect(parsed.taxonomies.map((t) => t.slug)).toEqual(["brands"]);
      expect(parsed.singletons.map((s) => s.slug)).toEqual(["shop"]);
    });

    it.each([
      ["without content:define", {}, /needs the content:define permission, listing them: products/],
      [
        "with a slug it does not declare",
        { "content:define": { slugs: ["products", "orders"] } },
        /not declared: orders/,
      ],
      ["missing one it declares", { "content:define": { slugs: ["brands"] } }, /missing: products/],
    ])("refuses content types %s", (_label, permissions, message) => {
      const result = PluginManifestSchema.safeParse({
        ...plugin,
        permissions,
        collections: [products],
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.message).join("\n")).toMatch(message);
    });

    it("refuses content:define without content types, a slug declared twice, and what only code has", () => {
      for (const manifest of [
        { permissions: { "content:define": { slugs: ["products"] } } },
        {
          permissions: { "content:define": { slugs: ["products"] } },
          collections: [products],
          taxonomies: [{ ...brands, slug: "products" }],
        },
        {
          permissions: { "content:define": { slugs: ["products"] } },
          collections: [{ ...products, hooks: { beforeSave: "code" } }],
        },
      ]) {
        expect(PluginManifestSchema.safeParse({ ...plugin, ...manifest }).success).toBe(false);
      }
    });
  });

  it.each([
    ["http:fetch without hosts", { "http:fetch": {} }],
    ["http:fetch with an empty list", { "http:fetch": { hosts: [] } }],
    ["http:fetch as true", { "http:fetch": true }],
    ["a host with a scheme", { "http:fetch": { hosts: ["https://api.example.com"] } }],
    ["a host with a port", { "http:fetch": { hosts: ["api.example.com:8443"] } }],
    ["a wildcard host", { "http:fetch": { hosts: ["*.example.com"] } }],
    ["a host without a dot", { "http:fetch": { hosts: ["localhost"] } }],
    ["an uppercase host", { "http:fetch": { hosts: ["API.example.com"] } }],
    ["a host listed twice", { "http:fetch": { hosts: ["a.example.com", "a.example.com"] } }],
    ["content without collections", { "content:read": {} }],
    ["content with an empty list", { "content:write": { collections: [] } }],
    ["content as true", { "content:read": true }],
    ["an unscoped permission as false", { jobs: false }],
    ["an unknown permission", { "db:write": true }],
    ["a wildcard", { "*": true }],
    ["the list form", ["content:read"]],
  ])("refuses permissions: %s", (_label, permissions) => {
    expect(PluginManifestSchema.safeParse({ ...plugin, permissions }).success).toBe(false);
  });

  it.each(["*", "1.x || 2.x", ">=0.1.0 <1.0.0", "~1.2.3", "0.1.0"])(
    "accepts engines.cms range %s",
    (range) => {
      expect(PluginManifestSchema.safeParse({ ...plugin, engines: { cms: range } }).success).toBe(
        true,
      );
    },
  );

  it.each([
    ["uppercase name", { ...plugin, name: "SeoTools" }],
    ["name with spaces", { ...plugin, name: "seo tools" }],
    ["malformed scope", { ...plugin, name: "@acme" }],
    ["missing name", { ...plugin, name: undefined }],
    ["non-semver version", { ...plugin, version: "1.4" }],
    ["version with v prefix", { ...plugin, version: "v1.4.0" }],
    ["invalid range", { ...plugin, engines: { cms: "latest" } }],
    ["blank range", { ...plugin, engines: { cms: "   " } }],
    ["missing engines", { ...plugin, engines: undefined }],
    ["unknown engine key", { ...plugin, engines: { cms: "*", node: ">=24" } }],
    ["absolute entry", { ...plugin, entry: "/etc/passwd" }],
    ["entry escaping the package", { ...plugin, entry: "./dist/../../x.js" }],
    ["entry that is not a module", { ...plugin, entry: "./dist/index.ts" }],
    ["missing label", { ...plugin, label: undefined }],
    ["unknown property", { ...plugin, trusted: true }],
  ])("rejects: %s", (_label, input) => {
    expect(PluginManifestSchema.safeParse(input).success).toBe(false);
  });

  describe("tables", () => {
    const submissions = {
      columns: {
        id: { type: "uuid", notNull: true },
        form: { type: "text", notNull: true },
        entry: { type: "uuid" },
        total: { type: "decimal", decimals: 2 },
        created_at: { type: "timestamp", notNull: true },
      },
      primaryKey: ["id"],
      indexes: [{ columns: ["form", "created_at"] }],
    };
    const answers = {
      columns: { submission: { type: "uuid", notNull: true }, value: { type: "json" } },
      primaryKey: ["submission"],
      foreignKeys: [
        {
          columns: ["submission"],
          references: { table: "submissions", columns: ["id"] },
          onDelete: "cascade",
        },
      ],
    };
    const withTables = (tables: unknown, permissions: unknown = { tables: true }) => ({
      ...plugin,
      permissions,
      tables,
    });
    const issues = (input: unknown) =>
      PluginManifestSchema.safeParse(input).error?.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      }));

    it("accepts tables with every column type, indexes and keys to its own tables", () => {
      const parsed = PluginManifestSchema.parse(withTables({ submissions, answers }));
      expect(parsed.tables["submissions"]?.indexes).toEqual([
        { columns: ["form", "created_at"], unique: false },
      ]);
      expect(parsed.tables["answers"]?.columns["value"]).toEqual({ type: "json", notNull: false });
      for (const type of PLUGIN_COLUMN_TYPES.filter((t) => t !== "decimal")) {
        const table = { columns: { a: { type } }, primaryKey: ["a"] };
        expect(PluginManifestSchema.safeParse(withTables({ t: table })).success, type).toBe(true);
      }
    });

    it("needs the tables permission to declare tables", () => {
      expect(issues(withTables({ submissions }, {}))).toEqual([
        {
          path: "permissions.tables",
          message: "A plugin that declares tables needs the tables permission",
        },
      ]);
    });

    it("names what a key, an index or a foreign key points to that does not exist", () => {
      expect(
        issues(
          withTables({
            submissions: { ...submissions, primaryKey: ["uuid"], indexes: [{ columns: ["nope"] }] },
            answers: {
              ...answers,
              foreignKeys: [
                { columns: ["submission"], references: { table: "orders", columns: ["id"] } },
                {
                  columns: ["submission", "value"],
                  references: { table: "submissions", columns: ["missing"] },
                },
              ],
            },
          }),
        ),
      ).toEqual([
        { path: "tables.submissions.primaryKey.0", message: 'No column "uuid"' },
        { path: "tables.submissions.indexes.0.columns.0", message: 'No column "nope"' },
        {
          path: "tables.answers.foreignKeys.1.references.columns",
          message: "Reference as many columns as the key has",
        },
        {
          path: "tables.answers.foreignKeys.0.references.table",
          message: 'No table "orders" in this plugin',
        },
        {
          path: "tables.answers.foreignKeys.1.references.columns.0",
          message: 'No column "missing" in "submissions"',
        },
      ]);
    });

    it("refuses a table name whose generated name could pass Postgres's 63 characters", () => {
      const long = "a".repeat(PLUGIN_TABLE_NAME_MAX_LENGTH + 1);
      expect(
        pluginTableName("x".repeat(24), "a".repeat(PLUGIN_TABLE_NAME_MAX_LENGTH)),
      ).toHaveLength(63);
      expect(issues(withTables({ [long]: submissions }))).toEqual([
        {
          path: `tables.${long}`,
          message: `A table name has at most ${PLUGIN_TABLE_NAME_MAX_LENGTH} characters, so its generated name fits in 63`,
        },
      ]);
    });

    it.each([
      ["an uppercase table", { Submissions: submissions }],
      ["a table with __", { form__answers: submissions }],
      [
        "a default on a json column",
        {
          t: {
            columns: { id: { type: "uuid" }, j: { type: "json", default: {} } },
            primaryKey: ["id"],
          },
        },
      ],
      [
        "a default of the wrong type",
        { t: { columns: { id: { type: "integer", default: "1" } }, primaryKey: ["id"] } },
      ],
      [
        "a decimal default with too many places",
        {
          t: {
            columns: { id: { type: "decimal", decimals: 1, default: "1.25" } },
            primaryKey: ["id"],
          },
        },
      ],
      ["a column with __", { t: { columns: { a__b: { type: "uuid" } }, primaryKey: ["a__b"] } }],
      ["no columns", { t: { columns: {}, primaryKey: ["id"] } }],
      ["no primary key", { t: { columns: { id: { type: "uuid" } }, primaryKey: [] } }],
      [
        "an unknown column type",
        { t: { columns: { id: { type: "serial" } }, primaryKey: ["id"] } },
      ],
      [
        "a decimal without decimals",
        { t: { columns: { id: { type: "decimal" } }, primaryKey: ["id"] } },
      ],
      [
        "too many decimals",
        { t: { columns: { id: { type: "decimal", decimals: 7 } }, primaryKey: ["id"] } },
      ],
      [
        "raw SQL",
        { t: { columns: { id: { type: "uuid" } }, primaryKey: ["id"], sql: "create table x()" } },
      ],
      [
        "a column listed twice in an index",
        {
          t: {
            columns: { id: { type: "uuid" } },
            primaryKey: ["id"],
            indexes: [{ columns: ["id", "id"] }],
          },
        },
      ],
    ])("rejects tables: %s", (_label, tables) => {
      expect(PluginManifestSchema.safeParse(withTables(tables)).success).toBe(false);
    });
  });
});

describe("unapprovedPermissions", () => {
  const permissions = (input: unknown) =>
    PluginManifestSchema.parse({ ...plugin, permissions: input }).permissions;

  it("lists every declared permission when nothing was approved", () => {
    expect(unapprovedPermissions(null, permissions({ jobs: true, tables: true }))).toEqual([
      "tables",
      "jobs",
    ]);
  });

  it("lists a new permission and a scope that grows, not one that shrinks", () => {
    const approved = permissions({
      "content:read": { collections: ["posts", "pages"] },
      "http:fetch": { hosts: ["api.example.com"] },
      jobs: true,
    });
    expect(
      unapprovedPermissions(
        approved,
        permissions({
          "content:read": { collections: ["posts"] },
          "http:fetch": { hosts: ["api.example.com", "hooks.example.com"] },
          jobs: true,
          tables: true,
        }),
      ),
    ).toEqual(["tables", "http:fetch"]);
    expect(unapprovedPermissions(approved, permissions({ jobs: true }))).toEqual([]);
  });

  it("lists content:define when it declares a new content type", () => {
    const declaring = (...slugs: string[]) =>
      PluginManifestSchema.parse({
        ...plugin,
        permissions: { "content:define": { slugs } },
        collections: slugs.map((slug) => ({ ...products, slug })),
      }).permissions;
    expect(unapprovedPermissions(declaring("products"), declaring("products"))).toEqual([]);
    expect(unapprovedPermissions(declaring("products"), declaring("products", "orders"))).toEqual([
      "content:define",
    ]);
  });
});

describe("a plugin's own capabilities (ADR 0009)", () => {
  const forms = (capabilities: unknown[], extra: Record<string, unknown> = {}) => ({
    ...plugin,
    namespace: "forms",
    capabilities,
    ...extra,
  });
  const manage = {
    name: "forms:manage",
    label: { label: "Manage forms", translations: { es: "Gestionar formularios" } },
  };
  const issuesOf = (input: unknown) =>
    (PluginManifestSchema.safeParse(input).error?.issues ?? []).map((issue) => issue.message);

  it("are in its namespace's domain, with a translated label, and its admin pages may need them", () => {
    const parsed = PluginManifestSchema.parse(
      forms([manage], {
        permissions: { "admin:ui": true },
        admin: {
          pages: [
            {
              name: "forms",
              label: { label: "Forms" },
              capability: "forms:manage",
              module: "./admin/forms.js",
            },
            {
              name: "help",
              label: { label: "Help" },
              capability: "content:edit",
              module: "./admin/help.js",
            },
          ],
        },
      }),
    );
    expect(parsed.capabilities).toEqual([manage]);
    expect(PluginManifestSchema.parse(plugin).capabilities).toEqual([]);
  });

  it.each([
    ["another domain", forms([{ ...manage, name: "crm:manage" }]), "use forms:<action>"],
    ["no namespace", { ...plugin, capabilities: [manage] }, "declare a namespace"],
    ["a built-in domain", forms([{ ...manage, name: "content:manage" }]), "built-in domain"],
    ["a name twice", forms([manage, manage]), '"forms:manage" is declared twice'],
    [
      "an admin page that needs a capability nobody declares",
      forms([], {
        permissions: { "admin:ui": true },
        admin: {
          pages: [
            {
              name: "forms",
              label: { label: "Forms" },
              capability: "forms:manage",
              module: "./admin/forms.js",
            },
          ],
        },
      }),
      "not a capability of the core nor one the plugin declares",
    ],
  ])("refuses %s", (_label, input, message) => {
    expect(issuesOf(input).join("\n")).toContain(message);
  });
});

describe("http:fetch with the host of a setting (ADR 0034)", () => {
  const forms = (settings: unknown[], hosts: unknown = { setting: "webhookUrl" }) => ({
    ...plugin,
    permissions: { settings: true, "http:fetch": { hosts } },
    settings,
  });

  it("names a text or url setting, whose default is empty or an https: address", () => {
    const parsed = PluginManifestSchema.parse(
      forms([{ name: "webhookUrl", label: "Webhook", type: "url" }]),
    );
    expect(parsed.permissions["http:fetch"]).toEqual({ hosts: { setting: "webhookUrl" } });
    expect(permissionScope(parsed.permissions, "http:fetch")).toEqual(["setting webhookUrl"]);
    expect(
      PluginManifestSchema.safeParse(
        forms([{ name: "webhookUrl", label: "Webhook", type: "text", default: "" }]),
      ).success,
    ).toBe(true);
  });

  it.each([
    ["no such setting", [], "declare it in settings as a text or url setting"],
    [
      "a setting of another type",
      [{ name: "webhookUrl", label: "Webhook", type: "boolean" }],
      "declare it in settings as a text or url setting",
    ],
    [
      "a default over http:",
      [
        {
          name: "webhookUrl",
          label: "Webhook",
          type: "url",
          default: "http://hooks.example.com/x",
        },
      ],
      "https:",
    ],
  ])("refuses %s", (_label, settings, message) => {
    const issues = PluginManifestSchema.safeParse(forms(settings)).error?.issues ?? [];
    expect(issues.map((issue) => issue.message).join("\n")).toContain(message);
  });

  it("refuses a setting named both ways or by an invalid name", () => {
    const setting = [{ name: "webhookUrl", label: "Webhook", type: "url" }];
    expect(
      PluginManifestSchema.safeParse(forms(setting, { setting: "webhookUrl", extra: 1 })).success,
    ).toBe(false);
    expect(PluginManifestSchema.safeParse(forms(setting, { setting: "Webhook-URL" })).success).toBe(
      false,
    );
  });
});

describe("render:csp (ADR 0049)", () => {
  const tileUrl = { name: "tileUrl", label: "Tiles", type: "text", default: "" };
  const manifest = (overrides: Record<string, unknown>) =>
    PluginManifestSchema.safeParse({
      ...plugin,
      namespace: "acme-maps",
      permissions: { settings: true, "render:csp": { "img-src": ["tileUrl"] } },
      blocks: { map: { label: { label: "Map" }, csp: { "img-src": ["tileUrl"] } } },
      settings: [tileUrl],
      ...overrides,
    });
  const issues = (overrides: Record<string, unknown>) =>
    manifest(overrides).error?.issues.map((issue) => ({
      path: issue.path,
      message: issue.message,
    }));

  it("accepts a block whose origins come from a text or url setting, listed by the permission", () => {
    expect(issues({})).toBeUndefined();
    expect(
      issues({
        settings: [{ name: "tileUrl", label: "Tiles", type: "url" }],
      }),
    ).toBeUndefined();
  });

  it("refuses the block's csp without the permission, and a permission no block uses", () => {
    expect(issues({ permissions: { settings: true } })).toEqual([
      {
        path: ["permissions", "render:csp"],
        message:
          "A plugin whose blocks widen the page's policy needs the render:csp permission, listing them: img-src tileUrl",
      },
    ]);
    expect(issues({ blocks: { map: { label: { label: "Map" } } } })).toEqual([
      {
        path: ["permissions", "render:csp"],
        message:
          "render:csp lists exactly what the blocks declare in csp; not declared by a block: img-src tileUrl",
      },
    ]);
    expect(
      issues({
        blocks: {
          map: {
            label: { label: "Map" },
            csp: { "img-src": ["tileUrl"], "connect-src": ["tileUrl"] },
          },
        },
      }),
    ).toEqual([
      {
        path: ["permissions", "render:csp"],
        message:
          "render:csp lists exactly what the blocks declare in csp; missing: connect-src tileUrl",
      },
    ]);
  });

  it("refuses directives outside the vocabulary and an empty declaration", () => {
    expect(
      issues({
        blocks: { map: { label: { label: "Map" }, csp: { "script-src": ["tileUrl"] } } },
      })?.[0]?.path,
    ).toEqual(["blocks", "map", "csp"]);
    expect(issues({ blocks: { map: { label: { label: "Map" }, csp: {} } } })?.[0]?.message).toBe(
      "Name at least one directive: img-src, connect-src",
    );
    expect(
      issues({ permissions: { settings: true, "render:csp": { "frame-src": ["tileUrl"] } } })?.[0]
        ?.path,
    ).toEqual(["permissions", "render:csp"]);
  });

  it("needs the setting, as text or url, and a default the policy can take", () => {
    expect(issues({ settings: [] })).toEqual([
      {
        path: ["blocks", "map", "csp", "img-src", 0],
        message:
          'The origins come from the setting "tileUrl": declare it in settings as a text or url setting',
      },
    ]);
    expect(
      issues({ settings: [{ name: "tileUrl", label: "Tiles", type: "number" }] })?.[0]?.path,
    ).toEqual(["blocks", "map", "csp", "img-src", 0]);
    expect(
      issues({ settings: [{ ...tileUrl, default: "https://*.example.org/{z}/{x}/{y}.png" }] }),
    ).toEqual([
      {
        path: ["settings", 0, "default"],
        message:
          "Use a host name such as tile.example.org: lowercase, without a wildcard, a placeholder or an IP address",
      },
    ]);
  });

  it("asks for approval again when the declaration grows", () => {
    const declaring = (csp: Record<string, string[]>) =>
      PluginManifestSchema.parse({
        ...plugin,
        namespace: "acme-maps",
        permissions: { settings: true, "render:csp": csp },
        blocks: { map: { label: { label: "Map" }, csp } },
        settings: [tileUrl, { ...tileUrl, name: "apiUrl" }],
      }).permissions;
    const before = declaring({ "img-src": ["tileUrl"] });
    expect(unapprovedPermissions(before, declaring({ "img-src": ["tileUrl"] }))).toEqual([]);
    expect(
      unapprovedPermissions(
        before,
        declaring({ "img-src": ["tileUrl"], "connect-src": ["tileUrl"] }),
      ),
    ).toEqual(["render:csp"]);
    expect(unapprovedPermissions(before, declaring({ "img-src": ["tileUrl", "apiUrl"] }))).toEqual([
      "render:csp",
    ]);
  });
});

describe("ThemeManifestSchema", () => {
  it("accepts an editor's $schema and still refuses any other unknown key", () => {
    const withSchema = { ...theme, $schema: "https://example.org/theme.schema.json" };
    expect(ThemeManifestSchema.safeParse(withSchema).error?.issues).toBeUndefined();
    expect(ThemeManifestSchema.safeParse({ ...theme, schema: "x" }).success).toBe(false);
  });

  it("accepts a valid theme manifest", () => {
    expect(ThemeManifestSchema.safeParse(theme).error?.issues).toBeUndefined();
  });

  it("needs only engines: a Liquid theme has no entry (ADR 0058)", () => {
    const parsed = ThemeManifestSchema.parse({ engines: theme.engines });
    expect(parsed).toEqual({
      engines: theme.engines,
      defaultLocale: "en",
      islands: {},
      tokens: { colors: {}, spacing: {}, typography: {} },
      tokenLabels: { colors: {}, spacing: {}, typography: {} },
      fonts: {},
      menuLocations: {},
      namedTemplates: {},
      assets: [],
      settings: [],
      settingLabels: {},
      settingDescriptions: {},
    });
  });

  describe("a Liquid theme's islands", () => {
    const liquid = {
      engines: theme.engines,
      assets: [{ path: "./islands/menu.js" }],
      islands: {
        menu: {
          script: "./islands/menu.js",
          load: "visible",
          props: {
            label: { type: "string", maxLength: 40 },
            items: {
              type: "list",
              max: 20,
              items: {
                type: "object",
                fields: { label: { type: "string" }, url: { type: "url" } },
              },
            },
          },
        },
      },
    };

    it("declares each island's script, load and props in a closed vocabulary", () => {
      const parsed = ThemeManifestSchema.parse(liquid);
      expect(parsed.islands["menu"]?.props["items"]).toMatchObject({ type: "list", max: 20 });
      expect(parsed.defaultLocale).toBe("en");
    });

    it.each([
      ["a script not among the assets", { script: "./islands/other.js" }, "not among the assets"],
      ["a script that is not .js", { script: "./islands/menu.css" }, "is a .js file"],
      ["a prop in camelCase", { props: { menuItems: { type: "string" } } }, "Invalid key"],
      ["an unknown prop type", { props: { html: { type: "html" } } }, ""],
      ["a list of lists", { props: { x: { type: "list", items: { type: "list" } } } }, ""],
      ["text too long", { props: { x: { type: "string", maxLength: 10_001 } } }, ""],
    ])("refuses %s", (_, change, message) => {
      const result = ThemeManifestSchema.safeParse({
        ...liquid,
        assets: [{ path: "./islands/menu.js" }, { path: "./islands/menu.css" }],
        islands: { menu: { ...liquid.islands.menu, ...change } },
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.message).join(" ")).toContain(message);
    });

    it("refuses an entry: a theme written in code is not supported (ADR 0058)", () => {
      const result = ThemeManifestSchema.safeParse({ ...liquid, entry: "./theme.mjs" });
      expect(result.error?.issues[0]).toMatchObject({
        path: ["entry"],
        message: expect.stringMatching(/^A theme has no entry: its templates are Liquid files/),
      });
    });
  });

  describe("labels for the admin", () => {
    const labelled = {
      ...theme,
      tokens: { colors: { primary: "#112233" }, spacing: {}, typography: {} },
      tokenLabels: { colors: { primary: { label: "Primary", translations: { es: "Primario" } } } },
      menuLocations: {
        header: { label: "Header", translations: { es: "Cabecera", "es-mx": "Encabezado" } },
      },
      namedTemplates: { pages: { wide: { label: "Full width" } } },
      fonts: {
        sans: {
          kind: "system",
          label: "Sans",
          translations: { es: "Sin serifa" },
          stack: ["system-ui"],
        },
      },
    };

    it("one schema for every label: translations by canonical locale, none by default", () => {
      const parsed = ThemeManifestSchema.parse(labelled);
      expect(parsed.menuLocations["header"]).toEqual({
        label: "Header",
        translations: { es: "Cabecera", "es-MX": "Encabezado" },
      });
      expect(parsed.namedTemplates["pages"]?.["wide"]).toEqual({
        label: "Full width",
        translations: {},
      });
      expect(parsed.fonts["sans"]).toMatchObject({
        label: "Sans",
        translations: { es: "Sin serifa" },
      });
      expect(parsed.tokenLabels.colors["primary"]).toEqual({
        label: "Primary",
        translations: { es: "Primario" },
      });
    });

    it.each([
      [
        "an invalid locale",
        {
          ...labelled,
          menuLocations: { header: { label: "Header", translations: { "e s": "Cabecera" } } },
        },
        "menuLocations.header.translations.e s",
        'Invalid locale: "e s"',
      ],
      [
        "a locale written twice",
        {
          ...labelled,
          namedTemplates: {
            pages: {
              wide: { label: "Wide", translations: { "es-MX": "Ancho", "es-mx": "Amplio" } },
            },
          },
        },
        "namedTemplates.pages.wide.translations.es-mx",
        "es-MX is listed twice",
      ],
      [
        "an empty translation",
        {
          ...labelled,
          tokenLabels: { colors: { primary: { label: "Primary", translations: { es: " " } } } },
        },
        "tokenLabels.colors.primary.translations.es",
        "Too small: expected string to have >=1 characters",
      ],
      [
        "a label of an undeclared token",
        { ...labelled, tokenLabels: { spacing: { gap: { label: "Gap" } } } },
        "tokenLabels.spacing.gap",
        'Unknown token "gap": declare it in tokens.spacing',
      ],
    ])("refuses %s, naming the field", (_, input, path, message) => {
      expect(issuesOf(input)).toEqual([{ path, message }]);
    });
  });

  const withTokens = (tokens: Record<string, unknown>) => ({
    ...theme,
    tokens: { ...theme.tokens, ...tokens },
  });
  const issuesOf = (input: unknown) =>
    ThemeManifestSchema.safeParse(input).error?.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));

  it.each([
    ["an invalid version", { ...theme, version: "2" }],
    ["an unknown key", { ...theme, permissions: [] }],
    ["an entry", { ...theme, entry: "./dist/theme.js" }],
    ["an unknown token group", withTokens({ shadows: {} })],
    ["a non-kebab token name", withTokens({ colors: { primaryColor: "#fff" } })],
    ["a typography token as a family", withTokens({ typography: { body: { family: "Inter" } } })],
    ["a weight out of range", withTokens({ typography: { body: { font: "mono", weight: 950 } } })],
    [
      "a weight not a multiple of 100",
      withTokens({ typography: { body: { font: "mono", weight: 450 } } }),
    ],
    // Editors see a named template's label, never its identifier.
    ["a named template without a label", { ...theme, namedTemplates: { pages: { contact: {} } } }],
    [
      "a named template with an empty label",
      { ...theme, namedTemplates: { pages: { contact: { label: "  " } } } },
    ],
    [
      "a named template given as bare text",
      { ...theme, namedTemplates: { pages: { contact: "Contact" } } },
    ],
  ])("refuses %s", (_label, input) => {
    expect(ThemeManifestSchema.safeParse(input).success).toBe(false);
  });

  it.each([
    "./../outside.js",
    "./dist/../../outside.js",
    "../outside.js",
    "/etc/passwd.js",
    "dist/theme.js",
    "./dist\\theme.js",
    "C:/theme.js",
    "./.hidden/theme.js",
    "./dist/%2e%2e/theme.js",
    "./dist//theme.js",
    "./dist/./theme.js",
  ])("refuses the path %s as an asset", (path) => {
    const css = path.replace(/\.js$/, ".css");
    expect(ThemeManifestSchema.safeParse({ ...theme, assets: [{ path: css }] }).success).toBe(
      false,
    );
  });

  it("refuses assets the CMS does not serve, and lists each path once", () => {
    for (const path of [
      "./dist/page.html",
      "./dist/data.json",
      "./dist/font.ttf",
      "./dist/noext",
    ]) {
      expect(issuesOf({ ...theme, assets: [...theme.assets, { path }] })?.[0]?.path).toBe(
        `assets.${theme.assets.length}.path`,
      );
    }
    expect(issuesOf({ ...theme, assets: [...theme.assets, { path: "./dist/style.css" }] })).toEqual(
      [{ path: `assets.${theme.assets.length}.path`, message: "Listed twice" }],
    );
    expect(
      issuesOf({ ...theme, assets: [...theme.assets, { path: "./a.png", uses: { blocks: [] } }] }),
    ).toEqual([
      { path: `assets.${theme.assets.length}.uses`, message: "Only styles and scripts have uses" },
    ]);
    expect(
      issuesOf({
        ...theme,
        assets: [...theme.assets, { path: "./dist/quote.js", uses: { blocks: ["blockquote"] } }],
      }),
    ).toEqual([
      {
        path: `assets.${theme.assets.length}.uses.blocks`,
        message: "A script runs only as an island: list it under uses.islands",
      },
    ]);
  });

  it("checks fonts against the assets and typography against the fonts", () => {
    const inter = theme.fonts.inter;
    expect(
      issuesOf({
        ...theme,
        fonts: { ...theme.fonts, inter: { ...inter, faces: [{ path: "./fonts/missing.woff2" }] } },
      }),
    ).toEqual(
      expect.arrayContaining([
        {
          path: "fonts.inter.faces.0.path",
          message: "./fonts/missing.woff2 is not among the assets",
        },
      ]),
    );
    expect(
      issuesOf({
        ...theme,
        fonts: { ...theme.fonts, inter: { ...inter, faces: [{ path: "./dist/style.css" }] } },
      }),
    ).toEqual(
      expect.arrayContaining([
        { path: "fonts.inter.faces.0.path", message: "A font face is a woff2 or woff file" },
      ]),
    );
    expect(issuesOf(withTokens({ typography: { body: { font: "comic" } } }))).toEqual([
      { path: "tokens.typography.body.font", message: 'Unknown font "comic": declare it in fonts' },
    ]);
    expect(issuesOf(withTokens({ typography: { body: { font: "inter", weight: 900 } } }))).toEqual([
      {
        path: "tokens.typography.body.weight",
        message: 'The font "inter" has no face of weight 900',
      },
    ]);
  });

  it.each([
    ["a remote family", { kind: "system", label: "X", stack: ["Inter"] }],
    [
      "a family with a url",
      { kind: "self-hosted", label: "X", family: "url(x)", faces: [{ path: "./f.woff2" }] },
    ],
    [
      "a family with a quote",
      { kind: "self-hosted", label: "X", family: 'Inter"', faces: [{ path: "./f.woff2" }] },
    ],
    [
      "a family with a semicolon",
      { kind: "self-hosted", label: "X", family: "Inter;", faces: [{ path: "./f.woff2" }] },
    ],
    [
      "a remote face",
      {
        kind: "self-hosted",
        label: "X",
        family: "Inter",
        faces: [{ path: "https://fonts.gstatic.com/x.woff2" }],
      },
    ],
  ])("refuses a font with %s", (_label, font) => {
    expect(ThemeManifestSchema.safeParse({ ...theme, fonts: { x: font } }).success).toBe(false);
  });
});

describe("the manifests subpath", () => {
  it("is the only way in: the main entry does not load semver", () => {
    expect(Object.keys(barrel).filter((name) => /Manifest|Semver/.test(name))).toEqual([]);
    // The permission vocabulary is on the main entry for clients (ADR 0034),
    // from a module that imports zod alone.
    const source = readFileSync(new URL("./permissions.ts", import.meta.url), "utf8");
    expect([...source.matchAll(/from "([^"]+)"/g)].map((match) => match[1])).toEqual(["zod"]);
    expect(barrel.PERMISSIONS).toBe(PERMISSIONS);
  });
});

describe("a plugin's icon", () => {
  it("is an optional kebab-case name; a name the list does not have still parses", () => {
    expect(PluginManifestSchema.parse(plugin).icon).toBeUndefined();
    expect(PluginManifestSchema.parse({ ...plugin, icon: "map-pin" }).icon).toBe("map-pin");
    expect(PluginManifestSchema.parse({ ...plugin, icon: "rocket" }).icon).toBe("rocket");
    for (const icon of ["Map", "./icon.svg", "<svg>", "", "a".repeat(41)])
      expect(PluginManifestSchema.safeParse({ ...plugin, icon }).success).toBe(false);
  });

  it("names its icons once each, the generic one first", () => {
    expect(PLUGIN_ICONS[0]).toBe("plug");
    expect(new Set(PLUGIN_ICONS).size).toBe(PLUGIN_ICONS.length);
  });
});
