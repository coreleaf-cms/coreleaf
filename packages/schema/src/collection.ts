import { z } from "zod";
import { type ContentDocument, DocumentSchema } from "./document.ts";
import { isReservedPath, RESERVED_PATH_PREFIXES, type ValidationMode } from "./entry.ts";
import { ALT_REQUIRED, imagesWithoutAlt } from "./images.ts";
import { type Issues, pushDuplicateColumns } from "./internal/columns.ts";
import { isSafeHref } from "./link.ts";
import { MAX_COLUMN_NAME_LENGTH, MAX_SLUG_LENGTH, toSnakeCase } from "./naming.ts";

/**
 * Collection: what `defineCollection` accepts. Describes the fields of a
 * content type, its public URL and the capabilities it supports.
 */

/** Slug of a collection, singleton or taxonomy. */
export const CollectionSlugSchema = z
  .string()
  .max(MAX_SLUG_LENGTH)
  .regex(
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/,
    "Invalid slug: use lowercase letters, digits and hyphens",
  );

/**
 * Columns of the `entries` table (in camelCase), plus `entryId`, the key of
 * every collection table; no field may share these names.
 */
export const RESERVED_FIELD_NAMES = [
  "id",
  "entryId",
  "collection",
  "slug",
  "status",
  "author",
  "locale",
  "parent",
  "position",
  "createdAt",
  "updatedAt",
  "publishedAt",
  "deletedAt",
] as const;

/** camelCase in code; snake_case column of at most 30 characters in the database. */
export const FieldNameSchema = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9]*$/, "Invalid field name: use camelCase")
  .refine((name) => toSnakeCase(name).length <= MAX_COLUMN_NAME_LENGTH, {
    message: `Field name too long: at most ${MAX_COLUMN_NAME_LENGTH} characters in snake_case`,
  })
  .refine((name) => !(RESERVED_FIELD_NAMES as readonly string[]).includes(name), {
    message: "Reserved field name",
  });

/**
 * UI hints for the admin (ADR 0003): where a field is shown and how it is
 * edited. Optional and additive; they never change the data, the columns or
 * the validation.
 */
export const FieldAdminSchema = z.strictObject({
  /** The entry form's main column (default) or its sidebar. Top-level fields only. */
  placement: z.enum(["main", "sidebar"]).optional(),
});

/** A `text` field can also be edited on several lines. */
export const TextFieldAdminSchema = z.strictObject({
  ...FieldAdminSchema.shape,
  /** A `<textarea>` instead of a one-line input. */
  multiline: z.boolean().optional(),
});

export type FieldPlacement = "main" | "sidebar";

const fieldBase = {
  name: FieldNameSchema,
  label: z.string().min(1),
  description: z.string().optional(),
  required: z.boolean().default(false),
  /** Public listing filters, on supported top-level fields only. */
  filterable: z.boolean().optional(),
  /**
   * `false`: an internal field (ADR 0043), left out of the public API,
   * template queries, `fields()`, the sitemap and the feed; editors still see
   * it. Top-level fields only. Missing means public.
   */
  public: z.boolean().optional(),
  /**
   * The previous name of a field defined in code. The registry renames the
   * column instead of dropping it; once applied, it can be removed (ADR 0016).
   */
  renamedFrom: FieldNameSchema.optional(),
  admin: FieldAdminSchema.optional(),
};

const ReferenceIdSchema = z.string().min(1);

export const TextFieldSchema = z
  .strictObject({
    ...fieldBase,
    type: z.literal("text"),
    admin: TextFieldAdminSchema.optional(),
    default: z.string().optional(),
    minLength: z.int().nonnegative().optional(),
    maxLength: z.int().positive().optional(),
  })
  .refine(
    (f) => f.minLength === undefined || f.maxLength === undefined || f.minLength <= f.maxLength,
    {
      message: "minLength cannot be greater than maxLength",
      path: ["minLength"],
    },
  );

/** The longest `url` value. */
export const MAX_URL_LENGTH = 2048;
/** The longest `email` value (RFC 5321). */
export const MAX_EMAIL_LENGTH = 254;
/** The longest address of a `location`. */
export const MAX_ADDRESS_LENGTH = 500;

/**
 * A link: an `http:` or `https:` URL, `mailto:`, `tel:`, a path of the site
 * or a fragment, as `isSafeHref` allows. Checked, never rewritten.
 */
export const UrlFieldSchema = z.strictObject({
  ...fieldBase,
  type: z.literal("url"),
  default: z.string().optional(),
});

/** An email address, trimmed. */
export const EmailFieldSchema = z.strictObject({
  ...fieldBase,
  type: z.literal("email"),
  default: z.string().optional(),
});

/**
 * A place: `lat` and `lng` in degrees, always together, and an optional
 * address. Stored in three columns; `lat` and `lng` can be indexed (task 10).
 */
export const LocationFieldSchema = z.strictObject({
  ...fieldBase,
  type: z.literal("location"),
});

export const RichTextFieldSchema = z.strictObject({
  ...fieldBase,
  type: z.literal("richText"),
});

/** Highest number of decimal places a `number` field can store exactly. */
export const MAX_DECIMALS = 6;
/** Total digits of an exact decimal (`NUMERIC(18, decimals)` on Postgres). */
export const DECIMAL_PRECISION = 18;

export const NumberFieldSchema = z
  .strictObject({
    ...fieldBase,
    type: z.literal("number"),
    integer: z.boolean().default(false),
    /**
     * Exact decimal places (0–6). With `decimals > 0` the value is exact and
     * travels as a string (`"199.90"`), never as a JS number. Omitted: a
     * floating-point number (or an integer with `integer: true`).
     */
    decimals: z.int().min(0).max(MAX_DECIMALS).optional(),
    /** A number, or a decimal string when `decimals > 0`. */
    default: z.union([z.number(), z.string()]).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .refine((f) => f.min === undefined || f.max === undefined || f.min <= f.max, {
    message: "min cannot be greater than max",
    path: ["min"],
  })
  .refine((f) => !(f.integer && f.decimals !== undefined && f.decimals > 0), {
    message: "An integer field cannot have decimals",
    path: ["decimals"],
  });

export const BooleanFieldSchema = z.strictObject({
  ...fieldBase,
  type: z.literal("boolean"),
  default: z.boolean().optional(),
});

export const DateFieldSchema = z.strictObject({
  ...fieldBase,
  type: z.literal("date"),
  /** `date`: `YYYY-MM-DD`. `datetime`: ISO 8601 with a timezone offset. */
  mode: z.enum(["date", "datetime"]).default("datetime"),
  default: z.string().optional(),
});

export const SelectOptionSchema = z.strictObject({
  value: z.string().min(1),
  label: z.string().min(1),
});

export const SelectFieldSchema = z
  .strictObject({
    ...fieldBase,
    type: z.literal("select"),
    options: z.array(SelectOptionSchema).min(1),
    multiple: z.boolean().default(false),
    /** An option value, or a list of them when `multiple`. */
    default: z.union([z.string(), z.array(z.string())]).optional(),
  })
  .refine((f) => new Set(f.options.map((o) => o.value)).size === f.options.length, {
    message: "Option values must be unique",
    path: ["options"],
  });

export const RelationFieldSchema = z.strictObject({
  ...fieldBase,
  type: z.literal("relation"),
  /** Slug of the target collection. */
  to: CollectionSlugSchema,
  multiple: z.boolean().default(false),
});

export const MediaFieldSchema = z.strictObject({
  ...fieldBase,
  type: z.literal("media"),
  multiple: z.boolean().default(false),
  /** Accepted MIME types, e.g. `image/*` or `application/pdf`. Empty: any. */
  accept: z
    .array(z.string().regex(/^[a-z]+\/(?:\*|[a-z0-9.+-]+)$/, "Invalid MIME type"))
    .default([]),
});

/**
 * A term of a taxonomy as a property of a piece of data (e.g. the size of a
 * product variant). Classifying the whole entry uses `supports.taxonomies`.
 */
export const TermFieldSchema = z.strictObject({
  ...fieldBase,
  type: z.literal("term"),
  /** Slug of the taxonomy the term must belong to. */
  taxonomy: CollectionSlugSchema,
  multiple: z.boolean().default(false),
});

/**
 * Columns of the child table of a multiple `group` (`locale` is its key in
 * singletons); subfields cannot take these names.
 */
export const RESERVED_SUBFIELD_NAMES = ["id", "entryId", "locale", "position"] as const;

/**
 * Subfield types that reference other rows. Inside a group they hold a single
 * value: a list of references per item would need nested join tables.
 */
const REFERENCE_SUBFIELD_TYPES: readonly string[] = ["relation", "media", "term"];

/** Field types allowed inside a `group` (one level: no `richText`, no `group`). */
export const SubfieldSchema = z
  .discriminatedUnion("type", [
    TextFieldSchema,
    NumberFieldSchema,
    BooleanFieldSchema,
    DateFieldSchema,
    SelectFieldSchema,
    RelationFieldSchema,
    MediaFieldSchema,
    TermFieldSchema,
    UrlFieldSchema,
    EmailFieldSchema,
    LocationFieldSchema,
  ])
  .refine((f) => !(RESERVED_SUBFIELD_NAMES as readonly string[]).includes(f.name), {
    message: "Reserved subfield name",
    path: ["name"],
  })
  .refine((f) => f.admin?.placement === undefined, {
    message: "admin.placement only applies to top-level fields: a subfield goes with its group",
    path: ["admin", "placement"],
  })
  .refine((f) => !(REFERENCE_SUBFIELD_TYPES.includes(f.type) && "multiple" in f && f.multiple), {
    message:
      "relation, media and term subfields cannot be multiple; model repeatable data with its own references as a separate collection with a relation to the parent entry",
    path: ["multiple"],
  })
  .check((ctx) => {
    checkDefault(ctx.value, ctx.issues);
    if (ctx.value.filterable === true)
      ctx.issues.push({
        code: "custom",
        message: "Subfields cannot be filterable",
        input: ctx.value,
        path: ["filterable"],
      });
    if (ctx.value.public !== undefined)
      ctx.issues.push({
        code: "custom",
        message: "public only applies to top-level fields: a subfield goes with its group",
        input: ctx.value,
        path: ["public"],
      });
  });

export const GroupFieldSchema = z
  .strictObject({
    ...fieldBase,
    type: z.literal("group"),
    fields: z.array(SubfieldSchema).min(1),
    /** Multiple: a list of items, stored in a child table. */
    multiple: z.boolean().default(false),
    /** Minimum and maximum number of items (multiple groups only). */
    min: z.int().nonnegative().optional(),
    max: z.int().positive().optional(),
  })
  .check((ctx) => {
    const f = ctx.value;
    if (!f.multiple && (f.min !== undefined || f.max !== undefined)) {
      ctx.issues.push({
        code: "custom",
        message: "min and max only apply to multiple groups",
        input: f,
        path: [f.min !== undefined ? "min" : "max"],
      });
    }
    if (f.min !== undefined && f.max !== undefined && f.min > f.max) {
      ctx.issues.push({
        code: "custom",
        message: "min cannot be greater than max",
        input: f,
        path: ["min"],
      });
    }
    pushDuplicateColumns(f.fields, ["fields"], ctx.issues);
  });

export const FieldSchema = z
  .discriminatedUnion("type", [
    TextFieldSchema,
    RichTextFieldSchema,
    NumberFieldSchema,
    BooleanFieldSchema,
    DateFieldSchema,
    SelectFieldSchema,
    RelationFieldSchema,
    MediaFieldSchema,
    TermFieldSchema,
    UrlFieldSchema,
    EmailFieldSchema,
    LocationFieldSchema,
    GroupFieldSchema,
  ])
  .check((ctx) => {
    checkDefault(ctx.value, ctx.issues);
    if (
      ctx.value.filterable === true &&
      !["select", "number", "boolean", "term", "date", "location"].includes(ctx.value.type)
    )
      ctx.issues.push({
        code: "custom",
        message: "This field type cannot be filterable",
        input: ctx.value,
        path: ["filterable"],
      });
    if (ctx.value.filterable === true && ctx.value.public === false)
      ctx.issues.push({
        code: "custom",
        message: "An internal field cannot be filterable: public filters would reveal its values",
        input: ctx.value,
        path: ["filterable"],
      });
  });

/** Where the entry form shows a field: its main column unless it says otherwise. */
export function fieldPlacement(field: Pick<Field, "admin">): FieldPlacement {
  return field.admin?.placement ?? "main";
}

/** Whether a field is edited on several lines (`text` with `admin.multiline`). */
export function isMultiline(field: Field | Subfield): boolean {
  return field.type === "text" && field.admin?.multiline === true;
}

export const FIELD_TYPES = [
  "text",
  "richText",
  "number",
  "boolean",
  "date",
  "select",
  "relation",
  "media",
  "term",
  "url",
  "email",
  "location",
  "group",
] as const satisfies readonly FieldInput["type"][];

/** A field's `default` must satisfy the field's own value rules. */
function checkDefault(field: Field | Subfield, issues: Issues): void {
  if (!("default" in field) || field.default === undefined) return;
  const result = fieldValueSchema(field, defaultRules(DocumentSchema), "publish").safeParse(
    field.default,
  );
  if (!result.success) {
    issues.push({
      code: "custom",
      message: `Invalid default: ${result.error.issues[0]?.message ?? "does not match the field"}`,
      input: field.default,
      path: ["default"],
    });
  }
}

/**
 * Route params of phase 1 (ADR 0016): the entry's `id` and `slug`, the
 * `year`, `month` and `day` of `publishedAt`, and `path`, the slugs of the
 * entry's ancestors and its own (hierarchical collections only).
 */
export const ROUTE_ENTRY_PARAMS = ["id", "slug", "year", "month", "day", "path"] as const;
export type RouteParam = (typeof ROUTE_ENTRY_PARAMS)[number];

const ROUTE_SEGMENT = /^(?:[a-z0-9._~-]+|:[a-zA-Z][a-zA-Z0-9]*)$/;

export const RoutingSchema = z.strictObject({
  /** URL pattern, e.g. `/blog/:year/:slug`. Must include `:slug`, `:id` or `:path`. */
  pattern: z
    .string()
    .startsWith("/", "The pattern must start with /")
    .refine((p) => routeSegments(p).every((s) => ROUTE_SEGMENT.test(s)), {
      message: "Invalid segment: use lowercase text or :param",
    })
    .refine(
      (p) =>
        routeParams(p).every((param) => (ROUTE_ENTRY_PARAMS as readonly string[]).includes(param)),
      {
        message: `Unknown route param; use ${ROUTE_ENTRY_PARAMS.map((p) => `:${p}`).join(", ")}`,
      },
    )
    .refine(
      (p) => {
        const params = routeParams(p);
        return params.includes("slug") || params.includes("id") || params.includes("path");
      },
      { message: "The pattern must include :slug, :id or :path to identify the entry" },
    )
    .refine(
      (p) => {
        const params = routeParams(p);
        return new Set(params).size === params.length;
      },
      { message: "A param can appear only once" },
    )
    .refine(
      (p) => {
        const params = routeParams(p);
        return !(params.includes("path") && params.includes("slug"));
      },
      { message: ":path already ends with the slug; do not combine it with :slug" },
    )
    .refine((p) => !isReservedPath(p), {
      message: `The pattern cannot start with a reserved prefix (${RESERVED_PATH_PREFIXES.map((r) => `/${r}`).join(", ")})`,
    }),
  /**
   * Only for a plugin's collection (ADR 0047): the plugin's text setting
   * the pattern follows. `pattern` is then the setting's default, and the
   * core moves the URLs when the setting changes. `plugin.json` writes it
   * `routing: { pattern: { setting: "permalink" } }`.
   */
  setting: z
    .string()
    .max(40)
    .regex(/^[a-z][A-Za-z0-9]*$/, "Use camelCase, e.g. permalink")
    .optional(),
});

/** A URL pattern of entries, checked as `routing.pattern` is. */
export const RoutePatternSchema = RoutingSchema.shape.pattern;

export const SupportsSchema = z.strictObject({
  revisions: z.boolean().default(true),
  drafts: z.boolean().default(true),
  /** Entries have a `parent` (same collection) and a sibling `position`, like pages. */
  hierarchical: z.boolean().default(false),
  /**
   * Entries have a manual order, their `position`, set by moving them in the
   * admin (`entries.move`), without a parent. A hierarchical collection
   * already orders siblings this way. Entries never moved come last, by
   * creation date.
   */
  sortable: z.boolean().default(false),
  /** Slugs of the associated taxonomies. */
  taxonomies: z.array(CollectionSlugSchema).default([]),
});

export const CollectionSchema = z
  .strictObject({
    slug: CollectionSlugSchema,
    labels: z.strictObject({
      singular: z.string().min(1),
      plural: z.string().min(1),
    }),
    fields: z.array(FieldSchema),
    /**
     * The `text` field entry slugs are generated from. Default: the first
     * required `text` field; without one, slugs are generated from the id.
     */
    slugSource: FieldNameSchema.optional(),
    /**
     * The public URL of the entries. Default: `/<collection slug>/:slug`
     * (`routePatternOf`); `false`: no public URL (ADR 0016).
     */
    routing: z.union([RoutingSchema, z.literal(false)]).optional(),
    /**
     * A public listing of the entries at `/<collection slug>` (ADR 0027).
     * Not for the site's index: its listing is the Reading posts page.
     */
    archive: z.boolean().default(false),
    supports: SupportsSchema.prefault({}),
    /**
     * A role (ADR 0046): its entries may be chosen as the front page and as
     * the posts page in Reading.
     */
    frontPage: z.boolean().optional(),
    /**
     * A role (ADR 0046): the site's index, what the front page and the posts
     * page list and `/feed.xml` serves. At most one served collection has it.
     */
    index: z.boolean().optional(),
    /**
     * The hierarchy its entries render with (ADR 0046): `page` (`page`,
     * `index`) or `single` (`single-<slug>`, `single`, `index`), the default.
     * Not a role: no uniqueness, no effect on Reading.
     */
    templates: z.enum(["page", "single"]).optional(),
    /**
     * Field roles (ADR 0046): which top-level public field is the entries'
     * summary (a `text` field) and which their image (a `media` field).
     * Without one, a field named `excerpt` or `featuredImage` of that type
     * plays it (`SUMMARY_FIELD`, `IMAGE_FIELD`).
     */
    fieldRoles: z
      .strictObject({
        summary: FieldNameSchema.optional(),
        image: FieldNameSchema.optional(),
      })
      .optional(),
  })
  .check((ctx) => {
    const { archive, fields, routing, slug, slugSource, supports } = ctx.value;
    for (const role of ["summary", "image"] as const) {
      const name = ctx.value.fieldRoles?.[role];
      if (name === undefined) continue;
      const type = role === "summary" ? "text" : "media";
      const field = fields.find((f) => f.name === name);
      const message =
        field === undefined
          ? `The ${role} is a top-level field of the collection: "${name}" is not one`
          : field.type !== type
            ? `The ${role} is a ${type} field: "${name}" is ${field.type}`
            : field.public === false
              ? `The ${role} is shown on the site: "${name}" is internal`
              : null;
      if (message !== null) {
        ctx.issues.push({ code: "custom", message, input: name, path: ["fieldRoles", role] });
      }
    }
    if (archive) {
      const refusal = archiveRefusal(slug, routing, ctx.value.index === true);
      if (refusal !== null) {
        ctx.issues.push({ code: "custom", message: refusal, input: archive, path: ["archive"] });
      }
    }
    pushDuplicateColumns(fields, ["fields"], ctx.issues);
    // The slug source is the entry's title and search text: it is always public.
    const titleField = slugSource ?? fields.find((f) => f.type === "text" && f.required)?.name;
    const titleIndex = fields.findIndex((f) => f.name === titleField);
    if (fields[titleIndex]?.public === false) {
      ctx.issues.push({
        code: "custom",
        message:
          "The field entry slugs come from is their title and search text: it cannot be internal",
        input: false,
        path: ["fields", titleIndex, "public"],
      });
    }
    if (
      slugSource !== undefined &&
      !fields.some((f) => f.name === slugSource && f.type === "text")
    ) {
      ctx.issues.push({
        code: "custom",
        message: `slugSource must name a text field of the collection: "${slugSource}"`,
        input: slugSource,
        path: ["slugSource"],
      });
    }
    if (
      routing !== undefined &&
      routing !== false &&
      routeParams(routing.pattern).includes("path") &&
      !supports.hierarchical
    ) {
      ctx.issues.push({
        code: "custom",
        message: ":path needs a hierarchical collection (supports.hierarchical)",
        input: routing.pattern,
        path: ["routing", "pattern"],
      });
    }
  });

export type SubfieldInput = z.input<typeof SubfieldSchema>;
export type Subfield = z.output<typeof SubfieldSchema>;
export type FieldInput = z.input<typeof FieldSchema>;
export type Field = z.output<typeof FieldSchema>;
export type FieldType = Field["type"];
export type CollectionInput = z.input<typeof CollectionSchema>;
export type Collection = z.output<typeof CollectionSchema>;

/** The field that is the entries' summary when the collection declares none (ADR 0046). */
export const SUMMARY_FIELD = "excerpt";
/** The field that is the entries' image when the collection declares none (ADR 0046). */
export const IMAGE_FIELD = "featuredImage";

/**
 * The fields that are a collection's summary and image (ADR 0046): the ones
 * `fieldRoles` names, else `excerpt` (text) and `featuredImage` (media) when
 * they exist with that type. An internal field is never one.
 */
export function fieldRolesOf(collection: Pick<Collection, "fields" | "fieldRoles">): {
  summary: Field | null;
  image: Field | null;
} {
  const find = (name: string | undefined, fallback: string, type: FieldType): Field | null => {
    const field = collection.fields.find((f) => f.name === (name ?? fallback));
    return field !== undefined && field.type === type && field.public !== false ? field : null;
  };
  return {
    summary: find(collection.fieldRoles?.summary, SUMMARY_FIELD, "text"),
    image: find(collection.fieldRoles?.image, IMAGE_FIELD, "media"),
  };
}

/** The default URL pattern of a collection, like a WordPress custom post type. */
export function defaultRoutePattern(slug: string): string {
  return `/${slug}/:slug`;
}

/** The URL pattern of a collection's entries, or `null` without public URLs. */
export function routePatternOf(collection: Pick<Collection, "slug" | "routing">): string | null {
  if (collection.routing === false) return null;
  return collection.routing?.pattern ?? defaultRoutePattern(collection.slug);
}

function archiveRefusal(
  slug: string,
  routing: Collection["routing"],
  index: boolean,
): string | null {
  if (index) {
    return `"${slug}" is the site's index: its listing is the posts page of the Reading settings, not an archive`;
  }
  if (routing === false) return "An archive lists entries with a public URL: it needs routing";
  if (isReservedPath(`/${slug}`)) {
    return `The archive would be at /${slug}, a reserved prefix (${RESERVED_PATH_PREFIXES.map((r) => `/${r}`).join(", ")})`;
  }
  return null;
}

/** The path of a collection's archive, or `null` without one (ADR 0027). */
export function archivePathOf(collection: Pick<Collection, "slug" | "archive">): string | null {
  return collection.archive ? `/${collection.slug}` : null;
}

/** The `:param` names of a pattern, in order. */
export function routeParamsOf(pattern: string): string[] {
  return routeParams(pattern);
}

function routeSegments(pattern: string): string[] {
  return pattern.split("/").filter((s) => s.length > 0);
}

function routeParams(pattern: string): string[] {
  return routeSegments(pattern)
    .filter((s) => s.startsWith(":"))
    .map((s) => s.slice(1));
}

// ---------------------------------------------------------------------------
// Entry input schema
// ---------------------------------------------------------------------------

export interface EntrySchemaOptions {
  /**
   * Schema for `richText` fields. Defaults to structural validation only
   * (`DocumentSchema`); pass `registry.documentSchema` to validate types.
   */
  document?: z.ZodType<ContentDocument>;
  /**
   * Schema for `richText` fields at publish: pass `registry.publishDocumentSchema`.
   * Default: `document` with the alternative text of images required.
   */
  publishDocument?: z.ZodType<ContentDocument>;
  /**
   * `publish` (default) enforces `required` and group `min`; `draft` skips
   * them and keeps every other rule (ADR 0007).
   */
  mode?: ValidationMode;
}

function multipleOf<T extends z.ZodType>(item: T) {
  return z.array(item).refine((values) => new Set(values).size === values.length, {
    message: "Duplicate values",
    params: { code: "duplicate" },
  });
}

/** Exact decimal as a string, with at most `decimals` fractional digits. */
function decimalSchema(decimals: number, min: number | undefined, max: number | undefined) {
  const intDigits = DECIMAL_PRECISION - decimals;
  const pattern = new RegExp(`^-?\\d{1,${intDigits}}(?:\\.\\d{1,${decimals}})?$`);
  const scale = 10n ** BigInt(decimals);
  const scaled = (value: string): bigint => {
    const negative = value.startsWith("-");
    const [whole = "0", fraction = ""] = value.replace("-", "").split(".");
    const units = BigInt(whole) * scale + BigInt(fraction.padEnd(decimals, "0") || "0");
    return negative ? -units : units;
  };
  const bound = (n: number): bigint => scaled(n.toFixed(decimals));
  return z
    .string()
    .refine((v) => pattern.test(v), {
      message: `Expected a decimal string with up to ${decimals} decimal places`,
      params: { code: "decimal", decimals },
      abort: true,
    })
    .refine((v) => min === undefined || scaled(v) >= bound(min), {
      message: `Must be at least ${min}`,
      params: { code: "too_small", minimum: min, origin: "number", inclusive: true },
    })
    .refine((v) => max === undefined || scaled(v) <= bound(max), {
      message: `Must be at most ${max}`,
      params: { code: "too_big", maximum: max, origin: "number", inclusive: true },
    });
}

function withCount<T extends z.ZodType>(
  schema: z.ZodArray<T>,
  min: number | undefined,
  max: number | undefined,
) {
  let out = schema;
  if (min !== undefined) out = out.min(min);
  if (max !== undefined) out = out.max(max);
  return out;
}

/**
 * The value of a `location`. Latitude and longitude come together: one
 * missing, or an address without them, is an issue of the field itself.
 */
export const LocationValueSchema = z
  .strictObject({
    // Optional: `withoutNulls` drops an empty coordinate; the check below names the field.
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
    address: z.string().trim().max(MAX_ADDRESS_LENGTH).nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.lat == null || value.lng == null) {
      ctx.addIssue({
        code: "custom",
        message: "Give both the latitude and the longitude",
        path: [],
        params: { code: "location_incomplete" },
      });
    }
  })
  .transform((value) => ({
    lat: value.lat as number,
    lng: value.lng as number,
    address: value.address === undefined || value.address === "" ? null : value.address,
  }));
export type LocationValue = z.output<typeof LocationValueSchema>;

/** The schemas of `richText` values: as a draft, and at publish. */
export interface DocumentRules {
  readonly draft: z.ZodType<ContentDocument>;
  readonly publish: z.ZodType<ContentDocument>;
}

/** Structural validation, and at publish the alternative text of images (ADR 0022). */
export function documentRules(options: EntrySchemaOptions): DocumentRules {
  const document = options.document ?? DocumentSchema;
  return options.publishDocument === undefined
    ? defaultRules(document)
    : { draft: document, publish: options.publishDocument };
}

function defaultRules(document: z.ZodType<ContentDocument>): DocumentRules {
  return {
    draft: document,
    publish: document.superRefine((value, ctx) => {
      for (const path of imagesWithoutAlt(value)) {
        ctx.addIssue({
          code: "custom",
          message: ALT_REQUIRED,
          path,
          params: { code: "alt_required" },
        });
      }
    }),
  };
}

/** The Zod schema of a field's value. Internal: blocks build their attrs with it (ADR 0036). */
export function fieldValueSchema(
  field: Field | Subfield,
  document: DocumentRules,
  mode: ValidationMode,
): z.ZodType {
  switch (field.type) {
    case "text": {
      let schema = z.string();
      if (field.minLength !== undefined) schema = schema.min(field.minLength);
      if (field.maxLength !== undefined) schema = schema.max(field.maxLength);
      return schema;
    }
    case "richText":
      // Publishing also needs what each node type asks of it, such as alt text.
      return mode === "publish" ? document.publish : document.draft;
    case "number": {
      if (field.decimals !== undefined && field.decimals > 0) {
        return decimalSchema(field.decimals, field.min, field.max);
      }
      let schema = field.integer || field.decimals === 0 ? z.int() : z.number();
      if (field.min !== undefined) schema = schema.min(field.min);
      if (field.max !== undefined) schema = schema.max(field.max);
      return schema;
    }
    case "boolean":
      return z.boolean();
    case "url":
      return z
        .string()
        .max(MAX_URL_LENGTH)
        .refine(isSafeHref, {
          message: "Use an http or https URL, mailto:, tel:, or a path of the site",
          params: { code: "url_invalid" },
        });
    case "email":
      return z.string().trim().pipe(z.email().max(MAX_EMAIL_LENGTH));
    case "location":
      return LocationValueSchema;
    case "date":
      return field.mode === "date" ? z.iso.date() : z.iso.datetime({ offset: true });
    case "select": {
      const [first, ...rest] = field.options.map((o) => o.value);
      if (first === undefined) throw new Error(`Field "${field.name}" has no options`);
      const value = z.enum([first, ...rest]);
      return field.multiple ? multipleOf(value) : value;
    }
    case "relation":
    case "media":
    case "term":
      return field.multiple ? multipleOf(ReferenceIdSchema) : ReferenceIdSchema;
    case "group": {
      const item = fieldsToObject(field.fields, document, mode);
      const min = mode === "publish" ? field.min : undefined;
      return field.multiple ? withCount(z.array(item), min, field.max) : item;
    }
  }
}

/**
 * Turns a collection into the Zod schema that validates its entries' input
 * data (its own fields only, not the `entries` columns). The collection is
 * validated first, so both input and output shapes are accepted.
 */
export function collectionToEntrySchema(
  collection: CollectionInput,
  options: EntrySchemaOptions = {},
): z.ZodObject<Record<string, z.ZodType>> {
  const parsed = CollectionSchema.parse(collection);
  return fieldsToObject(parsed.fields, documentRules(options), options.mode ?? "publish");
}

/**
 * Builds the strict object schema for a list of fields. Shared by entries,
 * singletons and group items.
 */
export function fieldsToObject(
  fields: readonly (Field | Subfield)[],
  document: DocumentRules,
  mode: ValidationMode,
): z.ZodObject<Record<string, z.ZodType>> {
  const shape: Record<string, z.ZodType> = {};
  for (const field of fields) {
    const schema = fieldValueSchema(field, document, mode);
    shape[field.name] = field.required && mode === "publish" ? schema : schema.optional();
  }
  return z.strictObject(shape);
}

/**
 * Whether a collection's entries have a manual order, their `position`: a
 * sortable collection, or a hierarchical one among siblings.
 */
export function hasManualOrder(collection: Pick<Collection, "supports">): boolean {
  return collection.supports.sortable || collection.supports.hierarchical;
}

/** The field entry slugs come from: `slugSource`, else the first required `text` field (ADR 0012). */
export function resolveSlugSource(collection: Collection): string | null {
  if (collection.slugSource !== undefined) return collection.slugSource;
  return collection.fields.find((f) => f.type === "text" && f.required)?.name ?? null;
}

/** Whether a field is shown to the public (ADR 0043): only `public: false` hides it. */
export const isPublicField = (field: Pick<Field, "public">): boolean => field.public !== false;

/** Values without those of internal fields (ADR 0043): what the public may see. */
export function withoutInternal<V extends Record<string, unknown>>(
  fields: readonly Pick<Field, "name" | "public">[],
  values: V,
): V {
  const internal = fields.filter((field) => !isPublicField(field)).map((field) => field.name);
  if (internal.length === 0) return values;
  const kept = { ...values };
  for (const name of internal) delete kept[name];
  return kept;
}
