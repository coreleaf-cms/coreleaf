import semver from "semver";
import { z } from "zod";
import { BlockNameSchema, BlockSchema, PluginNamespaceSchema } from "./block.ts";
import { isBuiltInCapability, PluginCapabilitySchema } from "./capability.ts";
import { CollectionSchema, CollectionSlugSchema } from "./collection.ts";
import { CSP_DIRECTIVES, cspScope, cspSource, type PluginCsp, PluginCspSchema } from "./csp.ts";
import { HeadDeclarationSchema } from "./head.ts";
import { PERMISSIONS, type Permission } from "./permissions.ts";
import { adminModulePaths, PluginAdminSchema } from "./plugin-admin.ts";
import {
  checkPluginSettings,
  PluginSettingNameSchema,
  pluginSettingsShape,
} from "./plugin-settings.ts";
import { LocaleTagSchema } from "./settings.ts";
import { SingletonSchema } from "./singleton.ts";
import { TaxonomySchema } from "./taxonomy.ts";
import {
  FontIdSchema,
  MenuLocationNameSchema,
  PackageNameSchema,
  PackagePathSchema,
  TemplateNameSchema,
  THEME_ASSET_TYPES,
  ThemeFontSchema,
  ThemeLabelSchema,
  ThemeNameSchema,
  ThemeTokenLabelsSchema,
  ThemeTokensSchema,
  themeAssetExtension,
} from "./theme.ts";
import { checkThemeSettings, themeSettingsShape } from "./theme-settings.ts";

/**
 * Plugin and theme manifests. A manifest declares what an extension is, which
 * CMS versions it supports and which permissions it needs. Anything not
 * declared here is denied at runtime.
 */

export { PERMISSIONS, type Permission, PermissionSchema } from "./permissions.ts";

/** A host an outgoing request may reach: a lowercase DNS name with a dot, no port, no wildcard. */
export const PluginHostSchema = z
  .string()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/,
    "Use a host name such as api.example.com: lowercase, without a scheme, port or wildcard",
  );

const listOf = <T extends z.ZodType>(item: T, what: string) =>
  z
    .array(item)
    .min(1, `List at least one ${what}`)
    .max(64)
    .refine((list) => new Set(list).size === list.length, { message: `A ${what} is listed twice` });

const granted = z.literal(true);
const collections = z.strictObject({ collections: listOf(CollectionSlugSchema, "collection") });

/**
 * What a plugin may do (ADR 0034): scoped permissions take their scope
 * (`content:*` their collections, `http:fetch` its hosts); the others are `true`.
 */
export const PluginPermissionsSchema = z.strictObject({
  /** Read the content of the collections it lists. */
  "content:read": collections.optional(),
  /** Create, edit and trash content of the collections it lists. */
  "content:write": collections.optional(),
  /** Its own content types (ADR 0044): exactly the slugs its manifest declares. */
  "content:define": z.strictObject({ slugs: listOf(CollectionSlugSchema, "slug") }).optional(),
  /** Read the media library. */
  "media:read": granted.optional(),
  /** Change alt text and delete media. */
  "media:write": granted.optional(),
  /** Keep data in its own tables (ADR 0035). */
  tables: granted.optional(),
  /** Keep its own settings and secrets (ADR 0039). */
  settings: granted.optional(),
  /** Add API routes of its own, under its name (ADR 0038). */
  "api:routes": granted.optional(),
  /** Receive public form submissions (ADR 0040). */
  "forms:public": granted.optional(),
  /** Receive webhooks from other services. */
  "webhooks:incoming": granted.optional(),
  /** Make requests to other servers: the hosts it lists, or the host of one of its settings (ADR 0034). */
  "http:fetch": z
    .strictObject({
      hosts: z.union([
        listOf(PluginHostSchema, "host"),
        z.strictObject({ setting: PluginSettingNameSchema }),
      ]),
    })
    .optional(),
  /** Run scheduled jobs. */
  jobs: granted.optional(),
  /** Send mail from the site's address to any address (ADR 0059). */
  "mail:send": granted.optional(),
  /** Add tags to the head of public pages (ADR 0048). */
  "render:head": granted.optional(),
  /**
   * Let visitors' browsers load images or data from origins its settings give,
   * by directive, on the pages that show its blocks (ADR 0049).
   */
  "render:csp": PluginCspSchema.optional(),
  /** Redirect paths of the public site. */
  redirects: granted.optional(),
  /** Add screens and panels to the admin, which run with the user's session (ADR 0037). */
  "admin:ui": granted.optional(),
  /** Vary cached pages by visitor (ADR 0028). */
  "cache:visitor": granted.optional(),
} satisfies Record<Permission, z.ZodType>);

export type PluginPermissionsInput = z.input<typeof PluginPermissionsSchema>;
export type PluginPermissions = z.output<typeof PluginPermissionsSchema>;

/**
 * A permission's scope as a list, for the admin and for approvals: the
 * collections of `content:*`, the slugs of `content:define`, the hosts of
 * `http:fetch`, the `directive setting` pairs of `render:csp`; empty for the others.
 */
export function permissionScope(
  permissions: PluginPermissions,
  permission: Permission,
): readonly string[] {
  const scope = permissions[permission];
  if (typeof scope !== "object") return [];
  if ("collections" in scope) return scope.collections;
  if ("slugs" in scope) return scope.slugs;
  if ("hosts" in scope) {
    return Array.isArray(scope.hosts) ? scope.hosts : [`setting ${scope.hosts.setting}`];
  }
  return cspScope(scope);
}

/** The permissions a manifest declares, in the vocabulary's order. */
export function declaredPermissions(permissions: PluginPermissions): Permission[] {
  return PERMISSIONS.filter((permission) => permissions[permission] !== undefined);
}

export { PackageNameSchema } from "./theme.ts";

/** Exact semver version (`1.2.3`, `1.0.0-beta.1`). No `v` prefix. */
export const SemverSchema = z
  .string()
  .refine((value) => semver.valid(value) === value, { message: "Invalid semver version" });

/**
 * Whether `version` is in `range`, prereleases included: the CMS and its
 * extensions are 0.x and may be prereleases.
 */
export function versionSatisfies(version: string, range: string): boolean {
  return semver.satisfies(version, range, { includePrerelease: true });
}

/** Semver range (`^1.2.0`, `>=1.0.0 <2.0.0`, `1.x || 2.x`). */
export const SemverRangeSchema = z
  .string()
  .trim()
  .min(1, "Semver range cannot be empty")
  .refine((value) => semver.validRange(value) !== null, { message: "Invalid semver range" });

/**
 * The permissions of `declared` that `approved` does not grant (ADR 0034):
 * a permission absent before, or a scope that grows (a collection, a slug or
 * a host added). Nothing approved yet (`null`) means every declared permission.
 */
export function unapprovedPermissions(
  approved: PluginPermissions | null,
  declared: PluginPermissions,
): Permission[] {
  return declaredPermissions(declared).filter((permission) => {
    if (approved?.[permission] === undefined) return true;
    const granted = new Set(permissionScope(approved, permission));
    return permissionScope(declared, permission).some((item) => !granted.has(item));
  });
}

/** A file the core may serve (ADR 0029); its kind and MIME type come from its extension. */
export const ThemeAssetSchema = z
  .strictObject({
    path: PackagePathSchema,
    /** For block styles and island scripts: what uses the file. Without it, a style is global. */
    uses: z
      .strictObject({
        blocks: z
          .array(z.string().regex(/^[a-z][a-zA-Z0-9]*$/))
          .max(64)
          .default([]),
        islands: z.array(ThemeNameSchema).max(64).default([]),
      })
      .optional(),
  })
  .superRefine((asset, ctx) => {
    const extension = themeAssetExtension(asset.path);
    if (extension === null) {
      ctx.addIssue({
        code: "custom",
        path: ["path"],
        message: `Not a file the CMS serves: use ${Object.keys(THEME_ASSET_TYPES).join(", ")}`,
      });
      return;
    }
    const { kind } = THEME_ASSET_TYPES[extension];
    if (asset.uses !== undefined && kind !== "style" && kind !== "script") {
      ctx.addIssue({
        code: "custom",
        path: ["uses"],
        message: "Only styles and scripts have uses",
      });
    }
    if (kind === "script" && (asset.uses?.blocks.length ?? 0) > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["uses", "blocks"],
        message: "A script runs only as an island: list it under uses.islands",
      });
    }
  });

// ---------------------------------------------------------------------------
// Plugin tables (ADR 0035)
// ---------------------------------------------------------------------------

/** Longest segment a plugin's tables get: `cms_p_<segment>_<table>` (ADR 0035). */
export const PLUGIN_SEGMENT_MAX_LENGTH = 24;
/** Postgres's limit on identifiers; SQLite has none, the shared contract follows Postgres. */
export const IDENTIFIER_MAX_LENGTH = 63;
const PLUGIN_TABLE_PREFIX = "cms_p_";
/** The longest table name a manifest may declare, so every segment fits. */
export const PLUGIN_TABLE_NAME_MAX_LENGTH =
  IDENTIFIER_MAX_LENGTH - PLUGIN_TABLE_PREFIX.length - PLUGIN_SEGMENT_MAX_LENGTH - 1;

/** The table of a plugin's declared table: `cms_p_<segment>_<table>`. */
export const pluginTableName = (segment: string, table: string): string =>
  `${PLUGIN_TABLE_PREFIX}${segment}_${table}`;

const IDENTIFIER = /^[a-z][a-z0-9_]*$/;
const identifier = (what: string, max: number) =>
  z
    .string()
    .regex(IDENTIFIER, `A ${what} uses lowercase letters, digits and _, starting with a letter`)
    .refine((name) => !name.includes("__"), { message: `A ${what} cannot contain __` })
    .refine((name) => name.length <= max, {
      message: `A ${what} has at most ${max} characters, so its generated name fits in ${IDENTIFIER_MAX_LENGTH}`,
    });

export const PluginTableNameSchema = identifier("table name", PLUGIN_TABLE_NAME_MAX_LENGTH);
export const PluginColumnNameSchema = identifier("column name", IDENTIFIER_MAX_LENGTH);

/** Column types of plugin tables: those of generated tables (ADR 0035). */
export const PLUGIN_COLUMN_TYPES = [
  "text",
  "integer",
  "float",
  "decimal",
  "boolean",
  "timestamp",
  "date",
  "json",
  "uuid",
] as const;

const notNull = z.boolean().default(false);
const DECIMAL_TEXT = /^-?\d+(?:\.(\d+))?$/;

/**
 * A column of a plugin's table. `default` is a constant, stored by the
 * database itself: with it, a `notNull` column can be added to an existing
 * table (its rows get the default). Only scalar types take one.
 */
export const PluginColumnSchema = z
  .discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("text"),
      notNull,
      default: z
        .string()
        .max(1000)
        .refine((text) => !text.includes("\0"), { message: "A default cannot contain NUL" })
        .optional(),
    }),
    z.strictObject({ type: z.literal("integer"), notNull, default: z.int().optional() }),
    z.strictObject({
      type: z.literal("float"),
      notNull,
      default: z
        .number()
        .refine(Number.isFinite, { message: "Expected a finite number" })
        .optional(),
    }),
    z.strictObject({
      type: z.literal("decimal"),
      /** Exact decimal places, as `number` fields (0–6). */
      decimals: z.int().min(0).max(6),
      notNull,
      default: z.string().regex(DECIMAL_TEXT, "Expected a decimal such as 12.50").optional(),
    }),
    z.strictObject({ type: z.literal("boolean"), notNull, default: z.boolean().optional() }),
    z.strictObject({ type: z.enum(["timestamp", "date", "json", "uuid"]), notNull }),
  ])
  .superRefine((column, ctx) => {
    if (column.type !== "decimal" || column.default === undefined) return;
    const places = DECIMAL_TEXT.exec(column.default)?.[1]?.length ?? 0;
    if (places > column.decimals) {
      ctx.addIssue({
        code: "custom",
        path: ["default"],
        message: `The default has more than ${column.decimals} decimal places`,
      });
    }
  });

const columnList = listOf(PluginColumnNameSchema, "column");

export const PluginTableSchema = z
  .strictObject({
    columns: z
      .record(z.string(), PluginColumnSchema)
      .refine((columns) => Object.keys(columns).length > 0, {
        message: "Declare at least one column",
      })
      .refine((columns) => Object.keys(columns).length <= 128, { message: "At most 128 columns" }),
    primaryKey: columnList,
    indexes: z
      .array(z.strictObject({ columns: columnList, unique: z.boolean().default(false) }))
      .max(32)
      .default([]),
    /** Only to the same plugin's tables: core tables are reached through services (ADR 0035). */
    foreignKeys: z
      .array(
        z.strictObject({
          columns: columnList,
          references: z.strictObject({ table: PluginTableNameSchema, columns: columnList }),
          onDelete: z.enum(["cascade", "set null", "restrict"]).default("restrict"),
        }),
      )
      .max(32)
      .default([]),
  })
  .superRefine((table, ctx) => {
    // Names are checked here, not as record keys, so the issue says what is wrong.
    for (const name of Object.keys(table.columns)) {
      const result = PluginColumnNameSchema.safeParse(name);
      for (const issue of result.error?.issues ?? []) {
        ctx.addIssue({ code: "custom", path: ["columns", name], message: issue.message });
      }
    }
    const known = (name: string) => Object.hasOwn(table.columns, name);
    const check = (names: readonly string[], path: (string | number)[]) => {
      names.forEach((name, index) => {
        if (!known(name)) {
          ctx.addIssue({ code: "custom", path: [...path, index], message: `No column "${name}"` });
        }
      });
    };
    check(table.primaryKey, ["primaryKey"]);
    table.indexes.forEach((index, i) => {
      check(index.columns, ["indexes", i, "columns"]);
    });
    table.foreignKeys.forEach((key, i) => {
      check(key.columns, ["foreignKeys", i, "columns"]);
      if (key.columns.length !== key.references.columns.length) {
        ctx.addIssue({
          code: "custom",
          path: ["foreignKeys", i, "references", "columns"],
          message: "Reference as many columns as the key has",
        });
      }
    });
  });

export type PluginTableInput = z.input<typeof PluginTableSchema>;
export type PluginTable = z.output<typeof PluginTableSchema>;

// ---------------------------------------------------------------------------
// Plugin (ADR 0033): `plugin.json`, the static manifest
// ---------------------------------------------------------------------------

/**
 * The names the core's own plugin routes use (Settings → Plugins): a plugin
 * named like one would put its API routes behind them (ADR 0038).
 */
export const PLUGIN_ROUTE_RESERVED_NAMES: readonly string[] = [
  "install",
  "approve",
  "activate",
  "deactivate",
  "uninstall",
  "snapshots",
  "admin",
  "upload",
  "update",
  "rollback",
  "delete-versions",
  "restore-data",
];

/** The values a visitor dimension may take (ADR 0042): never one per user. */
export const VISITOR_DIMENSION_VALUES_MAX = 16;
/** The dimensions one plugin may declare. */
export const VISITOR_DIMENSIONS_MAX = 4;

const VisitorValueSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,31}$/, "Use lowercase letters, digits and hyphens, e.g. pro");

/**
 * A dimension the public pages may vary by (ADR 0042), such as a membership
 * level: its values, few and shared by many visitors, and the anonymous
 * visitor's. Its full name is `<namespace>:<name>`.
 */
export const VisitorDimensionSchema = z
  .strictObject({
    values: z.array(VisitorValueSchema).min(1).max(VISITOR_DIMENSION_VALUES_MAX),
    anonymous: VisitorValueSchema,
  })
  .superRefine((dimension, ctx) => {
    const seen = new Set<string>();
    dimension.values.forEach((value, index) => {
      if (seen.has(value)) {
        ctx.addIssue({ code: "custom", path: ["values", index], message: "Listed twice" });
      }
      seen.add(value);
    });
    if (!seen.has(dimension.anonymous)) {
      ctx.addIssue({
        code: "custom",
        path: ["anonymous"],
        message: `"${dimension.anonymous}" is not one of its values`,
      });
    }
  });
export type VisitorDimension = z.infer<typeof VisitorDimensionSchema>;

/** A dimension's name in `plugin.json` and in `definePlugin({ visitor })`: camelCase. */
export const VisitorDimensionNameSchema = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9]{0,31}$/, "Use camelCase, e.g. level");

/**
 * A plugin's content types (ADR 0044): one slug for one definition across
 * the three kinds, and `content:define` listing exactly those slugs.
 */
function checkDefinitions(
  manifest: {
    collections: readonly { slug: string }[];
    taxonomies: readonly { slug: string }[];
    singletons: readonly { slug: string }[];
    permissions: { "content:define"?: { slugs: readonly string[] } | undefined };
  },
  ctx: z.RefinementCtx,
): void {
  const declared = new Set<string>();
  for (const kind of ["collections", "taxonomies", "singletons"] as const) {
    manifest[kind].forEach((definition, index) => {
      if (declared.has(definition.slug)) {
        ctx.addIssue({
          code: "custom",
          path: [kind, index, "slug"],
          message: `"${definition.slug}" is declared twice`,
        });
      }
      declared.add(definition.slug);
    });
  }
  const scope = manifest.permissions["content:define"]?.slugs;
  if (declared.size === 0 && scope === undefined) return;
  if (scope === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["permissions", "content:define"],
      message: `A plugin that declares content types needs the content:define permission, listing them: ${[...declared].join(", ")}`,
    });
    return;
  }
  const listed = new Set(scope);
  const missing = [...declared].filter((slug) => !listed.has(slug));
  const extra = scope.filter((slug) => !declared.has(slug));
  if (missing.length > 0 || extra.length > 0) {
    ctx.addIssue({
      code: "custom",
      path: ["permissions", "content:define", "slugs"],
      message: `content:define lists exactly the content types the plugin declares${missing.length > 0 ? `; missing: ${missing.join(", ")}` : ""}${extra.length > 0 ? `; not declared: ${extra.join(", ")}` : ""}`,
    });
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * `routing: { pattern: { setting: "permalink" } }` of `plugin.json`
 * (ADR 0047): the pattern becomes the setting's default, bound to the setting
 * (`routing.setting`). A setting that is not there leaves `/:slug`, and the
 * manifest's check says why.
 */
function bindRoutePatterns(input: unknown): unknown {
  if (!isRecord(input) || !Array.isArray(input["collections"])) return input;
  const settings: unknown[] = Array.isArray(input["settings"]) ? input["settings"] : [];
  return {
    ...input,
    collections: input["collections"].map((collection: unknown) => {
      if (!isRecord(collection) || !isRecord(collection["routing"])) return collection;
      const routing = collection["routing"];
      const pattern = routing["pattern"];
      if (!isRecord(pattern) || Object.keys(pattern).length !== 1) return collection;
      const name = pattern["setting"];
      if (typeof name !== "string") return collection;
      const setting = settings.find((one) => isRecord(one) && one["name"] === name);
      const fallback = isRecord(setting) ? setting["default"] : undefined;
      return {
        ...collection,
        routing: {
          ...routing,
          pattern: typeof fallback === "string" ? fallback : "/:slug",
          setting: name,
        },
      };
    }),
  };
}

/** A collection whose URL pattern follows a setting needs a text setting with a default. */
function checkBoundPatterns(
  manifest: {
    collections: readonly {
      routing?: false | { pattern: string; setting?: string | undefined } | undefined;
    }[];
    settings: readonly { name: string; type: string; default?: unknown }[];
  },
  ctx: z.RefinementCtx,
): void {
  manifest.collections.forEach((collection, index) => {
    const routing = collection.routing;
    if (routing === undefined || routing === false || routing.setting === undefined) return;
    const setting = manifest.settings.find((one) => one.name === routing.setting);
    const path = ["collections", index, "routing", "pattern"];
    if (setting === undefined || setting.type !== "text" || typeof setting.default !== "string") {
      ctx.addIssue({
        code: "custom",
        path,
        message: `The URL pattern follows the setting "${routing.setting}": declare it in settings as a text setting with a default pattern`,
      });
    } else if (setting.default !== routing.pattern) {
      ctx.addIssue({
        code: "custom",
        path,
        message: `A pattern that follows the setting "${routing.setting}" starts as its default: write { "setting": "${routing.setting}" }`,
      });
    }
  });
}

/**
 * `render:csp` (ADR 0049): its scope is exactly what the blocks declare, and
 * each setting named is a text or url setting whose default, if any, is an
 * address the policy can take.
 */
/** A capability a plugin declares (ADR 0009): its name and its label for the admin. */
export const PluginCapabilityDeclarationSchema = z.strictObject({
  name: PluginCapabilitySchema,
  label: ThemeLabelSchema,
});
export type PluginCapabilityDeclaration = z.infer<typeof PluginCapabilityDeclarationSchema>;

/**
 * A plugin's capabilities are in its own domain, its namespace, each once;
 * its admin pages need a built-in capability or one of its own.
 */
function checkCapabilities(
  manifest: {
    namespace?: string | undefined;
    capabilities: readonly PluginCapabilityDeclaration[];
    admin?: { pages: readonly { capability: string }[] } | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  const names = new Set<string>();
  manifest.capabilities.forEach((capability, index) => {
    const domain = capability.name.split(":")[0];
    if (manifest.namespace === undefined || domain !== manifest.namespace) {
      ctx.addIssue({
        code: "custom",
        path: ["capabilities", index, "name"],
        message:
          manifest.namespace === undefined
            ? "A plugin's capabilities are in its namespace's domain: declare a namespace"
            : `A plugin's capabilities are in its namespace's domain: use ${manifest.namespace}:<action>`,
      });
    }
    if (names.has(capability.name)) {
      ctx.addIssue({
        code: "custom",
        path: ["capabilities", index, "name"],
        message: `"${capability.name}" is declared twice`,
      });
    }
    names.add(capability.name);
  });
  manifest.admin?.pages.forEach((page, index) => {
    if (isBuiltInCapability(page.capability) || names.has(page.capability)) return;
    ctx.addIssue({
      code: "custom",
      path: ["admin", "pages", index, "capability"],
      message: `"${page.capability}" is not a capability of the core nor one the plugin declares in capabilities`,
    });
  });
}

/**
 * `http:fetch` may take its one host from a setting (ADR 0034): a text or url
 * setting whose values are `https:` addresses on a plain host (`cspSource`),
 * its default included; an empty value reaches nothing.
 */
function checkFetchHostSetting(
  manifest: {
    settings: readonly { name: string; type: string; default?: unknown }[];
    permissions: { "http:fetch"?: { hosts: readonly string[] | { setting: string } } | undefined };
  },
  ctx: z.RefinementCtx,
): void {
  const hosts = manifest.permissions["http:fetch"]?.hosts;
  if (hosts === undefined || Array.isArray(hosts)) return;
  const { setting } = hosts as { setting: string };
  const field = manifest.settings.find((one) => one.name === setting);
  if (field === undefined || (field.type !== "text" && field.type !== "url")) {
    ctx.addIssue({
      code: "custom",
      path: ["permissions", "http:fetch", "hosts", "setting"],
      message: `The host comes from the setting "${setting}": declare it in settings as a text or url setting`,
    });
    return;
  }
  const source = cspSource(field.default);
  if (!source.ok) {
    ctx.addIssue({
      code: "custom",
      path: ["settings", manifest.settings.indexOf(field), "default"],
      message: source.message,
    });
  }
}

function checkBlockCsp(
  manifest: {
    blocks: Readonly<Record<string, { csp?: PluginCsp | undefined }>>;
    settings: readonly { name: string; type: string; default?: unknown }[];
    permissions: { "render:csp"?: PluginCsp | undefined };
  },
  ctx: z.RefinementCtx,
): void {
  const declared = new Set<string>();
  for (const [name, block] of Object.entries(manifest.blocks)) {
    if (block.csp === undefined) continue;
    for (const directive of CSP_DIRECTIVES) {
      (block.csp[directive] ?? []).forEach((setting, index) => {
        declared.add(`${directive} ${setting}`);
        const path = ["blocks", name, "csp", directive, index];
        const field = manifest.settings.find((one) => one.name === setting);
        if (field === undefined || (field.type !== "text" && field.type !== "url")) {
          ctx.addIssue({
            code: "custom",
            path,
            message: `The origins come from the setting "${setting}": declare it in settings as a text or url setting`,
          });
          return;
        }
        const source = cspSource(field.default);
        if (!source.ok) {
          ctx.addIssue({
            code: "custom",
            path: ["settings", manifest.settings.indexOf(field), "default"],
            message: source.message,
          });
        }
      });
    }
  }
  const scope = manifest.permissions["render:csp"];
  if (scope === undefined) {
    if (declared.size > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["permissions", "render:csp"],
        message: `A plugin whose blocks widen the page's policy needs the render:csp permission, listing them: ${[...declared].join(", ")}`,
      });
    }
    return;
  }
  const listed = cspScope(scope);
  const missing = [...declared].filter((item) => !listed.includes(item));
  const extra = listed.filter((item) => !declared.has(item));
  if (missing.length > 0 || extra.length > 0) {
    ctx.addIssue({
      code: "custom",
      path: ["permissions", "render:csp"],
      message: `render:csp lists exactly what the blocks declare in csp${missing.length > 0 ? `; missing: ${missing.join(", ")}` : ""}${extra.length > 0 ? `; not declared by a block: ${extra.join(", ")}` : ""}`,
    });
  }
}

/**
 * The icons a plugin may name in `plugin.json` (`icon`): lucide's, by its
 * name, from this closed list, so a plugin brings no image of its own and the
 * admin draws them all alike. A name outside it, or none, shows `plug`. A name
 * a newer CMS adds is not an error for an older one: `cms check` warns.
 */
export const PLUGIN_ICONS = [
  "plug",
  "puzzle",
  "list",
  "list-checks",
  "form-input",
  "map-pin",
  "map",
  "file-text",
  "newspaper",
  "layout-template",
  "layout-grid",
  "search",
  "mail",
  "message-square",
  "megaphone",
  "share-2",
  "calendar",
  "clock",
  "image",
  "images",
  "video",
  "music",
  "shopping-cart",
  "credit-card",
  "users",
  "user",
  "shield",
  "lock",
  "bell",
  "chart-bar",
  "globe",
  "link",
  "code",
  "database",
  "cloud",
  "zap",
  "settings",
  "star",
  "heart",
  "tag",
  "bookmark",
  "book-open",
] as const;

export type PluginIcon = (typeof PLUGIN_ICONS)[number];

/** An icon's name: any kebab-case name is accepted, so a newer one does not break an older CMS. */
export const PluginIconNameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,39}$/, "An icon is a lowercase kebab-case name, as lucide's");

const PluginManifestObjectSchema = z
  .strictObject({
    /**
     * An editor's JSON Schema for this file (the docs publish one): ignored by
     * the CMS, any address or path.
     */
    $schema: z.string().max(2000).optional(),
    /** The package's `name`: it must be the same. */
    name: PackageNameSchema,
    /** The package's `version`: it must be the same. */
    version: SemverSchema,
    engines: z.strictObject({ cms: SemverRangeSchema }),
    /** The module: `export default definePlugin(...)`. */
    entry: PackagePathSchema.refine((path) => /\.m?js$/.test(path), {
      message: "The entry must be a .js or .mjs module",
    }),
    /** The plugin's name in the admin, with its translations. */
    label: ThemeLabelSchema,
    description: ThemeLabelSchema.optional(),
    /** Its icon in the admin: a name of `PLUGIN_ICONS`; any other shows `plug`. */
    icon: PluginIconNameSchema.optional(),
    permissions: PluginPermissionsSchema.default({}),
    tables: z.record(z.string(), PluginTableSchema).default({}),
    /**
     * The namespace of its blocks' types (`<namespace>/<block>`, ADR 0036):
     * kebab-case, by convention from the package. Fixed for the package.
     */
    namespace: PluginNamespaceSchema.optional(),
    /** Its blocks: rich text nodes with declared attrs (ADR 0036). */
    blocks: z.record(z.string(), BlockSchema).default({}),
    /** Files the core serves: block styles and island scripts, as a theme's (ADR 0029). */
    assets: z.array(ThemeAssetSchema).max(512).default([]),
    /** Its admin code (ADR 0037): pages, slots and block editors; needs `admin:ui`. */
    admin: PluginAdminSchema.optional(),
    /** What it writes in the head of public pages (ADR 0038, 0048); needs `render:head`. */
    head: HeadDeclarationSchema.optional(),
    /** What its public pages may vary by (ADR 0042); needs `cache:visitor`. */
    visitor: z.record(z.string(), VisitorDimensionSchema).default({}),
    /**
     * Its own content types (ADR 0044), with the contracts of `cms.config.ts`,
     * read without running its code; they need `content:define`.
     */
    collections: z.array(CollectionSchema).max(64).default([]),
    taxonomies: z.array(TaxonomySchema).max(64).default([]),
    singletons: z.array(SingletonSchema).max(64).default([]),
    /** Its settings and secrets (ADR 0039), stored as `plugin.<name>.<setting>`. */
    ...pluginSettingsShape,
    /**
     * Its own capabilities (ADR 0009): `<namespace>:<action>`, held by the
     * admin only, and registered only while it runs.
     */
    capabilities: z.array(PluginCapabilityDeclarationSchema).max(16).default([]),
  })
  .superRefine((manifest, ctx) => {
    checkPluginSettings(manifest, ctx);
    checkCapabilities(manifest, ctx);
    checkDefinitions(manifest, ctx);
    checkBoundPatterns(manifest, ctx);
    if (
      manifest.permissions["api:routes"] !== undefined &&
      PLUGIN_ROUTE_RESERVED_NAMES.includes(manifest.name)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["name"],
        message: `A plugin named "${manifest.name}" cannot have API routes: the core's own plugin routes use that name`,
      });
    }
    if (
      manifest.settings.length + manifest.secrets.length > 0 &&
      manifest.permissions.settings === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["permissions", "settings"],
        message: "A plugin that declares settings or secrets needs the settings permission",
      });
    }
    const blocks = Object.keys(manifest.blocks);
    for (const name of blocks) {
      for (const issue of BlockNameSchema.safeParse(name).error?.issues ?? []) {
        ctx.addIssue({ code: "custom", path: ["blocks", name], message: issue.message });
      }
    }
    if (blocks.length > 0 && manifest.namespace === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["namespace"],
        message: "A plugin with blocks declares the namespace of their types, e.g. acme-forms",
      });
    }
    const assets = new Set<string>();
    manifest.assets.forEach((asset, index) => {
      if (assets.has(asset.path)) {
        ctx.addIssue({ code: "custom", path: ["assets", index, "path"], message: "Listed twice" });
      }
      assets.add(asset.path);
      if (asset.uses === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["assets", index, "uses"],
          message: "A plugin's file loads only where a block or island uses it: say which",
        });
      }
      (asset.uses?.islands ?? []).forEach((island, i) => {
        if (manifest.namespace === undefined || !island.startsWith(`${manifest.namespace}-`)) {
          ctx.addIssue({
            code: "custom",
            path: ["assets", index, "uses", "islands", i],
            message: `A plugin's island is named after its namespace: ${manifest.namespace ?? "<namespace>"}-${island}`,
          });
        }
      });
      (asset.uses?.blocks ?? []).forEach((block, i) => {
        if (!blocks.includes(block)) {
          ctx.addIssue({
            code: "custom",
            path: ["assets", index, "uses", "blocks", i],
            message: `No block "${block}" in this plugin`,
          });
        }
      });
    });
    if (manifest.admin !== undefined) {
      if (
        adminModulePaths(manifest.admin).length > 0 &&
        manifest.permissions["admin:ui"] === undefined
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["permissions", "admin:ui"],
          message: "A plugin with admin code needs the admin:ui permission",
        });
      }
      for (const name of Object.keys(manifest.admin.blockEditors)) {
        if (!blocks.includes(name)) {
          ctx.addIssue({
            code: "custom",
            path: ["admin", "blockEditors", name],
            message: `No block "${name}" in this plugin`,
          });
        }
      }
      const listed = new Set(manifest.assets.map((asset) => asset.path));
      adminModulePaths(manifest.admin).forEach((path) => {
        if (listed.has(path)) {
          ctx.addIssue({
            code: "custom",
            path: ["admin"],
            message: `${path} is listed in assets too: admin modules are never public pages' files`,
          });
        }
      });
    }
    const dimensions = Object.keys(manifest.visitor);
    for (const name of dimensions) {
      for (const issue of VisitorDimensionNameSchema.safeParse(name).error?.issues ?? []) {
        ctx.addIssue({ code: "custom", path: ["visitor", name], message: issue.message });
      }
    }
    if (dimensions.length > VISITOR_DIMENSIONS_MAX) {
      ctx.addIssue({
        code: "custom",
        path: ["visitor"],
        message: `A plugin declares at most ${VISITOR_DIMENSIONS_MAX} visitor dimensions`,
      });
    }
    if ((manifest.head === undefined) !== (manifest.permissions["render:head"] === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: manifest.head === undefined ? ["head"] : ["permissions", "render:head"],
        message:
          manifest.head === undefined
            ? "A plugin with render:head declares what it writes in the head: head: { meta, jsonLd, links }"
            : "A plugin that declares what it writes in the head needs the render:head permission",
      });
    }
    checkBlockCsp(manifest, ctx);
    checkFetchHostSetting(manifest, ctx);
    if (dimensions.length > 0 && manifest.permissions["cache:visitor"] === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["permissions", "cache:visitor"],
        message: "A plugin that declares visitor dimensions needs the cache:visitor permission",
      });
    }
    if (dimensions.length > 0 && manifest.namespace === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["namespace"],
        message:
          "A plugin with visitor dimensions declares its namespace: they are named <namespace>:<name>",
      });
    }
    const tables = Object.keys(manifest.tables);
    for (const name of tables) {
      const result = PluginTableNameSchema.safeParse(name);
      for (const issue of result.error?.issues ?? []) {
        ctx.addIssue({ code: "custom", path: ["tables", name], message: issue.message });
      }
    }
    if (tables.length > 0 && manifest.permissions.tables === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["permissions", "tables"],
        message: "A plugin that declares tables needs the tables permission",
      });
    }
    for (const [name, table] of Object.entries(manifest.tables)) {
      table.foreignKeys.forEach((key, index) => {
        const target = manifest.tables[key.references.table];
        const path = ["tables", name, "foreignKeys", index, "references"];
        if (target === undefined) {
          ctx.addIssue({
            code: "custom",
            path: [...path, "table"],
            message: `No table "${key.references.table}" in this plugin`,
          });
          return;
        }
        key.references.columns.forEach((column, i) => {
          if (!Object.hasOwn(target.columns, column)) {
            ctx.addIssue({
              code: "custom",
              path: [...path, "columns", i],
              message: `No column "${column}" in "${key.references.table}"`,
            });
          }
        });
      });
    }
  });

/** `plugin.json` (ADR 0033), with the URL patterns bound to settings (ADR 0047). */
export const PluginManifestSchema = z.preprocess(bindRoutePatterns, PluginManifestObjectSchema);

export type PluginManifestInput = z.input<typeof PluginManifestObjectSchema>;
export type PluginManifest = z.output<typeof PluginManifestSchema>;

// ---------------------------------------------------------------------------
// Theme (ADR 0026): `theme.json`, the static manifest
// ---------------------------------------------------------------------------

/** A prop of a Liquid theme's island: a name a template passes, in snake_case. */
export const IslandPropNameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, "Use snake_case: lowercase letters, digits and _")
  .max(40);

/** The longest text an island's prop may take. */
export const MAX_ISLAND_TEXT = 10_000;
/** The most items a list prop may take. */
export const MAX_ISLAND_LIST = 200;

const optionalProp = { optional: z.boolean().default(false) };

const IslandScalarPropSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("string"),
    maxLength: z.int().positive().max(MAX_ISLAND_TEXT).default(1000),
    ...optionalProp,
  }),
  z.strictObject({ type: z.literal("number"), ...optionalProp }),
  z.strictObject({ type: z.literal("boolean"), ...optionalProp }),
  z.strictObject({ type: z.literal("url"), ...optionalProp }),
]);

const IslandObjectPropSchema = z.strictObject({
  type: z.literal("object"),
  fields: z
    .record(IslandPropNameSchema, IslandScalarPropSchema)
    .refine((fields) => Object.keys(fields).length <= 32, "At most 32 fields"),
  ...optionalProp,
});

/**
 * What an island's prop takes (ADR 0058): a closed vocabulary, which the
 * core checks on the server before it serializes the props. A list holds
 * scalars or objects of scalars; an object holds scalars.
 */
export const IslandPropSchema = z.discriminatedUnion("type", [
  ...IslandScalarPropSchema.options,
  IslandObjectPropSchema,
  z.strictObject({
    type: z.literal("list"),
    items: z.discriminatedUnion("type", [
      ...IslandScalarPropSchema.options,
      IslandObjectPropSchema,
    ]),
    max: z.int().positive().max(MAX_ISLAND_LIST).default(50),
    ...optionalProp,
  }),
]);

export type IslandProp = z.output<typeof IslandPropSchema>;

/** A link an island takes: a path of the site, or an http(s) address. */
function islandUrl(value: string): boolean {
  if (value.startsWith("/")) return !value.startsWith("//") && !value.includes("\\");
  return /^https?:\/\/[^\s"'<>\\/?#]+(?:[/?#][^\s"'<>\\]*)?$/i.test(value);
}

type ScalarProp = Exclude<IslandProp, { type: "object" | "list" }>;

function scalarPropSchema(prop: ScalarProp): z.ZodType {
  switch (prop.type) {
    case "string":
      return z.string().max(prop.maxLength);
    case "number":
      return z.number().finite();
    case "boolean":
      return z.boolean();
    case "url":
      return z
        .string()
        .max(2000)
        .refine(islandUrl, "Not a path of the site nor an http(s) address");
  }
}

function itemSchema(prop: ScalarProp | Extract<IslandProp, { type: "object" }>): z.ZodType {
  if (prop.type !== "object") return scalarPropSchema(prop);
  // The declared fields only: a value of the data model brings more, which the browser never gets.
  return z.object(
    Object.fromEntries(
      Object.entries(prop.fields).map(([name, field]) => [
        name,
        optionalOf(field, scalarPropSchema(field)),
      ]),
    ),
  );
}

/** `nil` is a missing value: an optional prop leaves it out, a required one fails. */
function optionalOf(prop: { optional: boolean }, schema: z.ZodType): z.ZodType {
  return prop.optional
    ? z.preprocess((value) => (value === null ? undefined : value), schema.optional())
    : schema;
}

/** Why an island's prop failed, without its value: the value may be personal or hostile. */
export interface IslandPropProblem {
  /** The prop as the template names it. */
  readonly prop: string;
  readonly reason: string;
}

type IssueShape = {
  readonly code: string;
  readonly path: readonly PropertyKey[];
  readonly message: string;
  readonly expected?: unknown;
  readonly origin?: unknown;
  readonly maximum?: unknown;
};

function reasonOf(issue: IssueShape): string {
  const at = issue.path.slice(1).map(String).join(".");
  const where = at === "" ? "" : ` (at ${at})`;
  switch (issue.code) {
    case "invalid_type":
      return `expected ${String(issue.expected)}${where}`;
    case "too_big":
      return issue.origin === "array"
        ? `more than ${String(issue.maximum)} items${where}`
        : `longer than ${String(issue.maximum)} characters${where}`;
    case "unrecognized_keys":
      return `not a declared prop${where}`;
    case "custom":
      // Our own refinements' messages, which never repeat the value.
      return `${issue.message.toLowerCase()}${where}`;
    default:
      return `not a value it takes${where}`;
  }
}

/**
 * Checks a template's props against an island's schema: the props as the
 * browser gets them, or one problem per prop that failed, with its reason
 * and never its value (ADR 0058, amended).
 */
export function checkIslandProps(
  schema: z.ZodType<Record<string, unknown>>,
  value: unknown,
): { ok: true; props: Record<string, unknown> } | { ok: false; problems: IslandPropProblem[] } {
  const checked = schema.safeParse(value);
  if (checked.success) return { ok: true, props: checked.data };
  const problems = new Map<string, string>();
  for (const issue of checked.error.issues) {
    const keys = issue.code === "unrecognized_keys" ? issue.keys : [String(issue.path[0] ?? "")];
    for (const prop of keys) {
      if (!problems.has(prop)) problems.set(prop, reasonOf(issue as IssueShape));
    }
  }
  return { ok: false, problems: [...problems].map(([prop, reason]) => ({ prop, reason })) };
}

/**
 * The schema of an island's props as a template passes them (ADR 0058),
 * from its declaration in `theme.json`: the core checks them on the server,
 * before it writes them in the page.
 */
export function islandPropsSchema(
  props: Readonly<Record<string, IslandProp>>,
): z.ZodType<Record<string, unknown>> {
  return z.strictObject(
    Object.fromEntries(
      Object.entries(props).map(([name, prop]) => {
        const schema =
          prop.type === "list" ? z.array(itemSchema(prop.items)).max(prop.max) : itemSchema(prop);
        return [name, optionalOf(prop, schema)];
      }),
    ),
  );
}

/** An island of a Liquid theme: its browser script, when it loads, and its props. */
export const ThemeIslandSchema = z.strictObject({
  /** A `.js` file among the assets: an ES module that exports `default function (element, props)`. */
  script: PackagePathSchema,
  /** `now` when the page loads; `visible` when it comes near the screen. */
  load: z.enum(["now", "visible"]).default("now"),
  props: z
    .record(IslandPropNameSchema, IslandPropSchema)
    .refine((props) => Object.keys(props).length <= 32, "At most 32 props")
    .default({}),
});

export type ThemeIsland = z.output<typeof ThemeIslandSchema>;

export const ThemeManifestSchema = z
  .strictObject({
    /**
     * An editor's JSON Schema for this file (the docs publish one): ignored by
     * the CMS, any address or path.
     */
    $schema: z.string().max(2000).optional(),
    /** Optional: the package's `name`; when given, it must be the same. */
    name: PackageNameSchema.optional(),
    /** Optional: the package's `version`; when given, it must be the same. */
    version: SemverSchema.optional(),
    engines: z.strictObject({ cms: SemverRangeSchema }),
    /**
     * Refused: a theme is Liquid files and runs no code on the server (ADR
     * 0058). A theme written in code, with its module, is no longer loaded.
     */
    entry: z
      .never({
        error:
          "A theme has no entry: its templates are Liquid files (ADR 0058); a theme written in code is not supported",
      })
      .optional(),
    /** The locale of the theme's own strings, the fallback of `locales/` (a Liquid theme). */
    defaultLocale: LocaleTagSchema.default("en"),
    /** A Liquid theme's islands, by name (ADR 0058). */
    islands: z.record(ThemeNameSchema, ThemeIslandSchema).default({}),
    tokens: ThemeTokensSchema.default({ colors: {}, spacing: {}, typography: {} }),
    /** The admin's labels of the tokens: only tokens declared above. */
    tokenLabels: ThemeTokenLabelsSchema.default({ colors: {}, spacing: {}, typography: {} }),
    fonts: z.record(FontIdSchema, ThemeFontSchema).default({}),
    menuLocations: z.record(MenuLocationNameSchema, ThemeLabelSchema).default({}),
    /** Per collection slug, the named templates the theme offers. */
    namedTemplates: z
      .record(CollectionSlugSchema, z.record(TemplateNameSchema, ThemeLabelSchema))
      .default({}),
    assets: z.array(ThemeAssetSchema).max(512).default([]),
    /** What a site's admin changes without touching a template (ADR 0058): `settings.<name>`. */
    ...themeSettingsShape,
  })
  .superRefine((manifest, ctx) => {
    checkThemeSettings(manifest, ctx);
    const assets = new Set<string>();
    manifest.assets.forEach((asset, index) => {
      if (assets.has(asset.path)) {
        ctx.addIssue({ code: "custom", path: ["assets", index, "path"], message: "Listed twice" });
      }
      assets.add(asset.path);
    });
    for (const [id, font] of Object.entries(manifest.fonts)) {
      if (font.kind !== "self-hosted") continue;
      font.faces.forEach((face, index) => {
        const extension = themeAssetExtension(face.path);
        const path = ["fonts", id, "faces", index, "path"];
        if (extension === null || THEME_ASSET_TYPES[extension].kind !== "font") {
          ctx.addIssue({ code: "custom", path, message: "A font face is a woff2 or woff file" });
        } else if (!assets.has(face.path)) {
          ctx.addIssue({ code: "custom", path, message: `${face.path} is not among the assets` });
        }
      });
    }
    for (const [name, island] of Object.entries(manifest.islands)) {
      const path = ["islands", name, "script"];
      if (!island.script.endsWith(".js")) {
        ctx.addIssue({ code: "custom", path, message: "An island's script is a .js file" });
      } else if (!assets.has(island.script)) {
        ctx.addIssue({ code: "custom", path, message: `${island.script} is not among the assets` });
      }
    }
    for (const group of ["colors", "spacing", "typography"] as const) {
      for (const name of Object.keys(manifest.tokenLabels[group])) {
        if (!(name in manifest.tokens[group])) {
          ctx.addIssue({
            code: "custom",
            path: ["tokenLabels", group, name],
            message: `Unknown token "${name}": declare it in tokens.${group}`,
          });
        }
      }
    }
    for (const [name, token] of Object.entries(manifest.tokens.typography)) {
      const font = manifest.fonts[token.font];
      const path = ["tokens", "typography", name];
      if (font === undefined) {
        ctx.addIssue({
          code: "custom",
          path: [...path, "font"],
          message: `Unknown font "${token.font}": declare it in fonts`,
        });
      } else if (
        font.kind === "self-hosted" &&
        token.weight !== undefined &&
        !font.faces.some((face) => face.weight === token.weight)
      ) {
        ctx.addIssue({
          code: "custom",
          path: [...path, "weight"],
          message: `The font "${token.font}" has no face of weight ${token.weight}`,
        });
      }
    }
  });

export type ThemeAsset = z.output<typeof ThemeAssetSchema>;
export type ThemeManifestInput = z.input<typeof ThemeManifestSchema>;
export type ThemeManifest = z.output<typeof ThemeManifestSchema>;
