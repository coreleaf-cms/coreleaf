import { z } from "zod";
import { SOCIAL_NETWORKS } from "./settings.ts";

// What a Liquid template sees (ADR 0058): plain objects, never methods of the
// core, every key in snake_case. This is a public contract: themes are written
// against it, `cms check` checks their variables against it, and the theme
// handbook's reference is generated from it. The descriptions are the docs.

/** HTML the core rendered itself, which a template prints as it is (`SafeHtml`). */
export interface SafeHtmlValue {
  readonly html: string;
}

const isSafeHtml = (value: unknown): value is SafeHtmlValue =>
  typeof value === "object" && value !== null && typeof Reflect.get(value, "html") === "string";

/** A value a template prints without escaping: only the core makes one. */
export const SafeHtmlSchema = z
  .custom<SafeHtmlValue>(isSafeHtml)
  .describe("HTML the core rendered: printed as it is, never escaped");

export const ThemeImageVariantSchema = z.strictObject({
  width: z.int().positive().describe("Its width, in pixels"),
  height: z.int().positive().describe("Its height, in pixels"),
  url: z.string().describe("Its file's URL"),
});

export const ThemeImageSchema = z
  .strictObject({
    url: z.string().describe("The original file's URL"),
    src: z
      .string()
      .describe("What `src` should be: the largest variant up to 1,280 px, or the original"),
    srcset: z
      .string()
      .nullable()
      .describe("The variants for `srcset`; `nil` without variants (`image_tag` writes both)"),
    width: z.int().positive().nullable().describe("The original's width; `nil` when unknown"),
    height: z.int().positive().nullable().describe("The original's height; `nil` when unknown"),
    alt: z.string().describe("Its alternative text; empty when decorative or not given"),
    mime: z.string().describe("Its type, such as `image/jpeg` or `application/pdf`"),
    variants: z
      .array(ThemeImageVariantSchema)
      .describe(
        "Its variants of fixed widths, narrowest first; empty for a file that is not an image",
      ),
  })
  .describe("A file of the media library: an image or a document");

export const ThemeTermSchema = z
  .strictObject({
    name: z.string().describe("The term's name"),
    slug: z.string().describe("The term's slug"),
    url: z.string().nullable().describe("Its page's path; `nil` when its taxonomy has no pages"),
  })
  .describe("A term of a taxonomy");

export const ThemeAuthorSchema = z
  .strictObject({ name: z.string().describe("The author's display name, never the email") })
  .describe("Who wrote an entry");

/** What every entry a template sees has, in a listing, a query or a relation. */
const entrySummaryShape = {
  id: z.string().describe("The entry's id"),
  collection: z.string().describe("Its collection's slug"),
  slug: z.string().describe("Its slug"),
  title: z.string().describe("Its title field's value, or its slug without one"),
  url: z.string().nullable().describe("Its page's path; `nil` when its collection has no pages"),
  locale: z.string().describe("Its locale"),
  published_at: z
    .string()
    .nullable()
    .describe("When it was published, as an ISO 8601 date in UTC; `| date` shows it"),
  updated_at: z.string().describe("When it last changed, as an ISO 8601 date in UTC"),
  author: ThemeAuthorSchema.nullable().describe("Who wrote it; `nil` when unknown"),
  summary: z
    .string()
    .nullable()
    .describe("Its summary field, or the start of its text; `nil` without either"),
  summary_source: z
    .enum(["field", "text"])
    .nullable()
    .describe(
      "Where `summary` comes from: `field` when its editor wrote it, `text` when taken from its text",
    ),
  image: ThemeImageSchema.nullable().describe("Its featured image; `nil` without one"),
  fields: z
    .record(z.string(), z.unknown())
    .describe(
      "The fields its query names in `fields`, by name, valued as a page's (rich text is never one); empty otherwise",
    ),
  terms: z
    .record(z.string(), z.array(ThemeTermSchema))
    .describe(
      "Its terms by taxonomy slug, in its order: `post.terms.tags`. In a listing, an `entries` query, `page.previous` and `page.next`; empty in a relation",
    ),
};

export const ThemeEntrySummarySchema = z
  .strictObject(entrySummaryShape)
  .describe("An entry in a listing, a query's results or a relation");

/**
 * The value of each field type in `fields` (ADR 0058). Field names are
 * snake_case: `featuredImage` is `fields.featured_image`.
 */
export const THEME_FIELD_VALUES = {
  text: "a string",
  url: "a string, only an address a link may take (`http(s)`, `mailto:`, a path); `nil` otherwise",
  email: "a string, only one `mailto:` may take; `nil` otherwise",
  richText: "`SafeHtml`, printed as it is",
  number: "a number",
  boolean: "`true` or `false`",
  date: "an ISO 8601 string in UTC (`date` mode: `YYYY-MM-DD`); `| date` shows it",
  select: "an object with `value` and `label`; a list of them when multiple",
  relation: "an entry summary; a list when multiple; `nil` when not published",
  media: "an image (see above); a list when multiple; `nil` when missing",
  term: "a term; a list when multiple",
  location: "an object with `lat`, `lng`, `address` and `map_url` (`nil` when not a safe link)",
  group: "an object of its subfields; a list of them when multiple",
} as const satisfies Readonly<Record<string, string>>;

const fieldRowShape = {
  name: z.string().describe("The field's name, in snake_case"),
  label: z.string().describe("Its label, as the collection names it"),
  type: z.string().describe("Its type: `text`, `number`, `date`, `group`…"),
  multiple: z.boolean().describe("Whether it holds a list"),
  decimals: z
    .int()
    .nullable()
    .describe("A number's decimals, for `| number: row.decimals`; `nil` otherwise"),
  mode: z.enum(["date", "datetime"]).nullable().describe("A date's mode; `nil` for other types"),
  value: z.unknown().describe("Its value, as for `page.fields`"),
  count: z
    .int()
    .nullable()
    .describe(
      "A relation or term inside a group, which is not expanded: how many it holds; `nil` otherwise",
    ),
  empty: z.boolean().describe("Whether it shows nothing: no value, empty text, no items"),
};

export const ThemeFieldRowSchema = z
  .strictObject({
    ...fieldRowShape,
    rows: z
      .array(z.array(z.strictObject(fieldRowShape)))
      .nullable()
      .describe("A group's subfields as rows, one list per item; `nil` for other types"),
  })
  .describe("A field of an entry with its label: for a template that lists them all");

export const ThemeEntrySchema = z
  .strictObject({
    ...entrySummaryShape,
    created_at: z.string().describe("When it was created, as an ISO 8601 date in UTC"),
    body: SafeHtmlSchema.nullable().describe(
      "Its first rich text field, rendered; `nil` without one",
    ),
    fields: z
      .record(z.string(), z.unknown())
      .describe("Its public fields by name, in snake_case; each type's value is listed below"),
    field_list: z
      .array(ThemeFieldRowSchema)
      .describe(
        "Its public fields in their collection's order, with their labels; its title field left out",
      ),
    terms: z
      .record(z.string(), z.array(ThemeTermSchema))
      .describe("Its terms by taxonomy slug, in its order: `page.terms.tags`"),
    previous: ThemeEntrySummarySchema.nullable().describe(
      "The published entry of its collection and locale just before it by date; `nil` on the first, in a hierarchical collection and in a preview",
    ),
    next: ThemeEntrySummarySchema.nullable().describe(
      "The published entry of its collection and locale just after it by date; `nil` on the last, in a hierarchical collection and in a preview",
    ),
    listing_url: z
      .string()
      .nullable()
      .describe(
        "The path of the page that lists its collection: `/` when the front page lists the site's index, the posts page, or the collection's archive; `nil` without one",
      ),
  })
  .describe("The entry of the page");

export type ThemeImage = z.infer<typeof ThemeImageSchema>;
export type ThemeFieldRow = z.infer<typeof ThemeFieldRowSchema>;
export type ThemeListingFilter = z.infer<typeof ThemeListingFilterSchema>;
export type ThemeTerm = z.infer<typeof ThemeTermSchema>;
export type ThemeEntrySummary = z.infer<typeof ThemeEntrySummarySchema>;
export type ThemeEntry = z.infer<typeof ThemeEntrySchema>;

export interface ThemeMenuItem {
  readonly label: string;
  readonly url: string;
  readonly current: boolean;
  readonly children: readonly ThemeMenuItem[];
}

export const ThemeMenuItemSchema: z.ZodType<ThemeMenuItem> = z
  .strictObject({
    label: z.string().describe("Its label"),
    url: z.string().describe("Where it leads"),
    current: z.boolean().describe("Whether it leads to the page being shown"),
    get children() {
      return z.array(ThemeMenuItemSchema).describe("Its items, nested");
    },
  })
  .describe("An item of a menu");

export const ThemeSocialLinkSchema = z
  .strictObject({
    network: z
      .enum(SOCIAL_NETWORKS)
      .describe(
        "`instagram`, `facebook`, `linkedin`, `x`, `youtube`, `tiktok`, `whatsapp` or `other`",
      ),
    url: z.string().describe("Its `https:` address"),
    label: z.string().nullable().describe("Its name for `other`; `nil` for a known network"),
  })
  .describe("A social link of the site");

export type ThemeSocialLink = z.infer<typeof ThemeSocialLinkSchema>;

export const ThemeSiteSchema = z
  .strictObject({
    name: z.string().describe("The site's name"),
    tagline: z.string().nullable().describe("Its tagline; `nil` when empty"),
    url: z.string().describe("Its address, without a trailing slash"),
    locale: z.string().describe("Its locale, a BCP 47 tag"),
    time_zone: z.string().describe("Its time zone, in which `| date` shows dates"),
    logo: ThemeImageSchema.nullable().describe(
      "Its logo, from Settings › General; `nil` without one, or when its file is gone",
    ),
    social: z
      .array(ThemeSocialLinkSchema)
      .describe("Its social links, from Settings › Social links, in their order; empty when none"),
  })
  .describe("The site");

export const ThemeRequestSchema = z
  .strictObject({ path: z.string().describe("The page's path, without its query") })
  .describe("The page being shown");

export const ThemeListingFilterSchema = z
  .strictObject({
    name: z.string().describe("The field's name, in snake_case"),
    label: z.string().describe("Its label"),
    type: z
      .enum(["number", "date", "boolean", "select", "term", "location"])
      .describe("Which controls it takes"),
    mode: z.enum(["date", "datetime"]).nullable().describe("A date's mode; `nil` otherwise"),
    param: z
      .string()
      .describe(
        "The query parameter: `param` for a boolean, select or term; `param.min` and `param.max` for a number or date; `param.bbox` for a location",
      ),
    value: z.string().describe("A boolean's or a free term's current value; empty when none"),
    min: z.string().describe("A number's or date's current minimum; empty when none"),
    max: z.string().describe("A number's or date's current maximum; empty when none"),
    bbox: z.string().describe("A location's current bounds; empty when none"),
    options: z
      .array(
        z.strictObject({
          value: z.string().describe("What the checkbox sends"),
          label: z.string().describe("What it shows"),
          checked: z.boolean().describe("Whether the listing filters by it"),
        }),
      )
      .describe("A select's or term's choices; empty for the others"),
  })
  .describe("A filter of a listing");

export const ThemeListingSchema = z
  .strictObject({
    label: z
      .string()
      .nullable()
      .describe("What it lists: an archive's collection, a term's taxonomy; `nil` for the posts"),
    items: z.array(ThemeEntrySummarySchema).describe("This page's entries"),
    page: z.int().positive().describe("This page's number, from 1"),
    pages: z.int().nonnegative().describe("How many pages there are"),
    total: z.int().nonnegative().describe("How many entries there are"),
    previous_url: z.string().nullable().describe("The previous page's path; `nil` on the first"),
    next_url: z.string().nullable().describe("The next page's path; `nil` on the last"),
    pagination: z
      .array(
        z
          .strictObject({
            number: z.int().positive().describe("The page's number"),
            url: z.string().describe("Its path, with the listing's filters"),
            current: z.boolean().describe("Whether it is this page"),
          })
          .nullable(),
      )
      .describe(
        "The pages to link: the first, the last and two around this one; `nil` for a gap. Empty with one page",
      ),
    filters: z
      .array(ThemeListingFilterSchema)
      .describe("Its filterable fields, for a plain form that submits to `request.path`"),
    reset_url: z.string().describe("Its path without filters"),
  })
  .describe("The posts' index, an archive or a term's page");

export const ThemeTermPageSchema = z
  .strictObject({
    name: z.string().describe("The term's name"),
    slug: z.string().describe("Its slug"),
    url: z.string().nullable().describe("Its page's path"),
    taxonomy: z.string().describe("Its taxonomy's slug"),
    description: z.string().nullable().describe("Its description; `nil` without one"),
  })
  .describe("The term of a term's page");

/** What every page's template sees, besides its queries' results (ADR 0058). */
export const ThemeDataSchema = z
  .strictObject({
    site: ThemeSiteSchema,
    request: ThemeRequestSchema,
    page: ThemeEntrySchema.nullable().describe("The page's entry; `nil` on a listing"),
    post: ThemeEntrySchema.nullable().describe(
      "The same entry when it is a post (its collection is the posts' index); `nil` otherwise",
    ),
    listing: ThemeListingSchema.nullable().describe("`nil` on an entry's page"),
    term: ThemeTermPageSchema.nullable().describe("`nil` but on a term's page"),
    menus: z
      .record(z.string(), z.array(ThemeMenuItemSchema))
      .describe("The theme's menu locations, by name: `menus.header`; empty when none is set"),
    settings: z
      .record(z.string(), z.unknown())
      .describe("The theme's settings, by name, as `theme.json` declares them"),
  })
  .describe("A template's data");

export type ThemeData = z.infer<typeof ThemeDataSchema>;

/**
 * What `templates/500.liquid` sees, and nothing more: when a page failed for
 * its own data, its error page cannot depend on that data. No page, no
 * listing, no menus, no settings, no query results and no layout around it.
 */
export const ThemeErrorDataSchema = z
  .strictObject({
    site: z
      .strictObject({
        name: ThemeSiteSchema.shape.name,
        tagline: ThemeSiteSchema.shape.tagline,
        url: ThemeSiteSchema.shape.url,
        locale: ThemeSiteSchema.shape.locale,
        time_zone: ThemeSiteSchema.shape.time_zone,
      })
      .describe("The site: its name, tagline, address, locale and time zone only"),
    error: z
      .strictObject({ status: z.int().min(400).max(599).describe("The HTTP status, such as 500") })
      .describe("What went wrong"),
  })
  .describe("The data of `templates/500.liquid`");

export type ThemeErrorData = z.infer<typeof ThemeErrorDataSchema>;

/** The variables `templates/500.liquid` reads, as a template writes them: `site.name`… */
export const THEME_ERROR_VARIABLES: readonly string[] = Object.entries(
  ThemeErrorDataSchema.shape,
).flatMap(([head, schema]) => Object.keys(schema.shape).map((name) => `${head}.${name}`));

/**
 * What a theme's `parts/blocks/<type>.liquid` sees: the node it renders in
 * place of the core (ADR 0058).
 */
export const ThemeNodeSchema = z
  .strictObject({
    type: z.string().describe("The node's type, such as `heading` or `acme/callout`"),
    attrs: z
      .record(z.string(), z.unknown())
      .describe("Its attributes, in snake_case; each core node's are listed below"),
    content: SafeHtmlSchema.describe("Its children, already rendered"),
  })
  .describe("A node of rich text");

const none = z.strictObject({});

/** The attributes of each core node, as `node.attrs` gives them (ADR 0058). */
export const THEME_NODE_ATTRS = {
  paragraph: none,
  heading: z.strictObject({ level: z.int().min(1).max(6).describe("1 to 6") }),
  bulletList: none,
  orderedList: z.strictObject({
    start: z.int().positive().nullable().describe("The first number; `nil` for 1"),
  }),
  listItem: none,
  blockquote: none,
  codeBlock: z.strictObject({
    language: z.string().nullable().describe("Its language; `nil` without one"),
  }),
  horizontalRule: none,
  hardBreak: none,
  image: z.strictObject({
    image: ThemeImageSchema.nullable().describe("The image; `nil` when its media is missing"),
    alt: z.string().describe("Its own alternative text, or the image's; empty when decorative"),
  }),
  embed: z.strictObject({ url: z.string().describe("The video's URL, YouTube or Vimeo") }),
} as const satisfies Readonly<Record<string, z.ZodType>>;

export type CoreNodeType = keyof typeof THEME_NODE_ATTRS;

/** The node a core type's `parts/blocks/<type>.liquid` sees, with its attributes' schema. */
export function themeNodeSchema(type: CoreNodeType) {
  return z.strictObject({
    type: z.literal(type),
    attrs: THEME_NODE_ATTRS[type],
    content: SafeHtmlSchema.describe("Its children, already rendered"),
  });
}

/** A variable path a template reads; `"*"` stands for an index taken from a variable. */
export type ThemeVariablePath = readonly (string | number)[];

/** What Liquid itself gives every list and string. */
const LIST_PROPERTIES = new Set(["size", "first", "last"]);

/** Where `schema` leads with the rest of `path`: `true` when the model has it. */
function walk(schema: z.ZodType, path: readonly (string | number)[]): boolean {
  const [head, ...rest] = path;
  if (head === undefined) return true;
  if (schema instanceof z.ZodNullable || schema instanceof z.ZodOptional) {
    return walk(schema.unwrap() as z.ZodType, path);
  }
  if (schema instanceof z.ZodDefault) return walk(schema.unwrap() as z.ZodType, path);
  if (schema instanceof z.ZodObject) {
    if (typeof head !== "string" || !Object.hasOwn(schema.shape, head)) return false;
    return walk(schema.shape[head] as z.ZodType, rest);
  }
  if (schema instanceof z.ZodRecord) return walk(schema.valueType as z.ZodType, rest);
  if (schema instanceof z.ZodArray) {
    if (head === "size") return rest.length === 0;
    if (typeof head === "number" || head === "*" || LIST_PROPERTIES.has(head)) {
      return walk(schema.element as z.ZodType, rest);
    }
    return false;
  }
  if (schema instanceof z.ZodString) return head === "size" && rest.length === 0;
  // `unknown` (a field's value, a setting) and `SafeHtml`: what is under them is not known here.
  return !(schema instanceof z.ZodNumber || schema instanceof z.ZodBoolean);
}

/**
 * Whether the data model has `path`. `extra` are the names a template adds
 * (its data block's, the layout's `content`): anything under them passes.
 * `schema` is the model checked: a page's, or `ThemeErrorDataSchema` for `500.liquid`.
 */
export function isKnownVariable(
  path: ThemeVariablePath,
  extra: ReadonlySet<string> = new Set(),
  schema: z.ZodType = ThemeDataSchema,
): boolean {
  const [head] = path;
  if (typeof head === "string" && extra.has(head)) return true;
  return walk(schema, path);
}

/** A path as a template writes it: `page.fields.featured_image`, `listing.items[*]`. */
export function variableName(path: ThemeVariablePath): string {
  return path
    .map((part, index) =>
      typeof part === "number" || part === "*" ? `[${part}]` : index === 0 ? part : `.${part}`,
    )
    .join("");
}
