// A Liquid theme (ADR 0058): its files read from its folder, checked and
// compiled into one engine per version. Nothing of it runs on the server:
// its templates are data the engine parses. `cms check` and activation use
// the same reading, so what one refuses the other refuses.
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_ENTRY_ORDER,
  describeQueryLimitIssue,
  type Queries,
  QueryDescriptorSchema,
  queryLimitIssues,
} from "@coreleaf/plugin-kit";
import {
  createThemeEngine,
  readDataBlock,
  THEME_LIMITS,
  THEME_NODE_TYPES,
  type ThemeEngine,
  type ThemeStrings,
  type ThemeTemplates,
} from "@coreleaf/render";
import {
  CollectionSlugSchema,
  FieldNameSchema,
  fromSnakeCase,
  isKnownVariable,
  LocaleTagSchema,
  TemplateNameSchema,
  THEME_ERROR_VARIABLES,
  ThemeErrorDataSchema,
  toSnakeCase,
  variableName,
} from "@coreleaf/schema";
import type { ThemeManifest } from "@coreleaf/schema/manifests";
import { z } from "zod";

/** How much of a theme's Liquid the core reads: past these, the theme is refused. */
export const LIQUID_THEME_LIMITS = {
  /** Files under `templates/`, `parts/` and `locales/`, with `layout.liquid`. */
  files: 512,
  /** One file. */
  fileBytes: 256 * 1024,
  /** All of them. */
  totalBytes: 4 * 1024 * 1024,
  /** How deep `parts/` nests. */
  depth: 4,
} as const;

/** A problem of a theme's files, where `cms check` shows it. */
export interface LiquidThemeProblem {
  /** `templates/single.liquid`, `theme.json namedTemplates`… */
  readonly file: string;
  readonly message: string;
  readonly line: number | null;
  readonly column: number | null;
}

/** A Liquid theme, compiled: what the render pipeline uses. */
/** What a page loads only when its files read it (ADR 0027, amended). */
export interface ThemeReads {
  /** `terms` of an entry other than the page's own: a listing's, a query's, a neighbor's. */
  readonly terms: boolean;
  /** `page.previous` or `page.next`, under any name. */
  readonly neighbors: boolean;
  /** `page.listing_url`, under any name. */
  readonly listingUrl: boolean;
}

/**
 * What a file's variable paths read. A name is a loop's or an assign's as
 * often as the data's, so any `terms` below a root counts, but `page.terms`,
 * which the page's entry always carries; any `previous` or `next` below a
 * root counts. A failed analysis reads everything.
 */
export function readsOf(paths: readonly (readonly (string | number)[])[] | null): ThemeReads {
  if (paths === null) return { terms: true, neighbors: true, listingUrl: true };
  let terms = false;
  let neighbors = false;
  let listingUrl = false;
  for (const path of paths) {
    for (const [i, part] of path.entries()) {
      if (i === 0) continue;
      if (part === "terms" && !(i === 1 && path[0] === "page")) terms = true;
      if (part === "previous" || part === "next") neighbors = true;
      if (part === "listing_url") listingUrl = true;
    }
  }
  return { terms, neighbors, listingUrl };
}

/** The names a page's entry has in its template: `page`, and `post` when it is a post. */
const ENTRY_ROOTS = new Set(["page", "post"]);

/**
 * Whether variable paths show an entry's text, its first rich text field
 * (`body` when it is called that in snake_case, `page.body` always). Only a
 * sure `false`: the entry passed whole (`{% render "card", entry: page %}`,
 * an assign), read by a computed key, its `fields` as a whole, its
 * `field_list` or its `summary` (the start of its text) count as showing
 * it, and so does an analysis that failed.
 */
export function showsText(
  paths: readonly (readonly (string | number)[])[] | null,
  field: string,
): boolean {
  if (paths === null) return true;
  const name = toSnakeCase(field);
  for (const path of paths) {
    const [root, key, sub] = path;
    if (typeof root !== "string" || !ENTRY_ROOTS.has(root)) continue;
    if (key === undefined || key === "*") return true;
    if (key === "body" || key === "field_list" || key === "summary") return true;
    if (key === "fields" && (sub === undefined || sub === "*" || sub === name)) return true;
  }
  return false;
}

/** What a template reads besides the page's entry, for the admin's editor (ADR 0058, amended). */
export interface TemplateReads {
  /** The singletons and collections its data block queries, in its order; never the layout's. */
  readonly singletons: readonly string[];
  readonly collections: readonly string[];
}

/** The singletons and collections a template's data block queries. */
export function templateReads(queries: Queries): TemplateReads {
  const singletons = new Set<string>();
  const collections = new Set<string>();
  for (const query of Object.values(queries)) {
    if (query.kind === "singleton") singletons.add(query.slug);
    if (query.kind === "entries" || query.kind === "entry") collections.add(query.collection);
  }
  return { singletons: [...singletons], collections: [...collections] };
}

export interface CompiledLiquidTheme {
  /** Of every file the engine reads: the same files give the same compiled theme. */
  readonly hash: string;
  readonly engine: ThemeEngine;
  /** What the template hierarchy finds (ADR 0027). */
  readonly templates: ThemeTemplates;
  /** A template's queries, from its data block, by its path (`templates/home`); the layout's at `layout`. */
  queries(path: string): Queries;
  /** Every data block's queries, for the notices of references the site lacks (ADR 0027). */
  readonly allQueries: readonly { template: string; queries: Queries }[];
  /**
   * The menu locations a template and the layout read (`menus.primary`), by
   * the template's path: only those are queried, so a menu's change empties
   * only the pages that show it. `menus` read as a whole, or by a variable
   * key, reads every location.
   */
  menus(path: string): readonly string[];
  /**
   * What a template, the layout and the parts they render read that costs
   * queries only when read (ADR 0027, amended): the terms of listed entries,
   * and the page's previous and next.
   */
  reads(path: string): ThemeReads;
  /** The core nodes the theme renders itself, with `parts/blocks/<type>.liquid`. */
  readonly nodes: readonly string[];
  /** The theme's strings, for `t`. */
  readonly strings: ThemeStrings;
}

export interface LiquidThemeResult {
  /** `null` when there are problems. */
  readonly theme: CompiledLiquidTheme | null;
  /** Errors: the theme is refused. */
  readonly problems: readonly LiquidThemeProblem[];
  /** What may be wrong but a conditional may guard: shown, never refusing. */
  readonly warnings: readonly LiquidThemeProblem[];
}

/** `templates/500.liquid`: the page a failed render answers with, when the theme has one. */
export const ERROR_TEMPLATE = "500";
const ERROR_FILE = `${ERROR_TEMPLATE}.liquid`;
/** A `{% data %}` or an `{% island %}` tag, wherever it is in a file. */
const DATA_TAG = /\{%-?\s*data\s*-?%\}/;
const ISLAND_TAG = /\{%-?\s*island\b/;
/** `a, b and c`. */
const listOf = (items: readonly string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** `templates/404.liquid`: a level of the hierarchy (ADR 0027), the one name that starts with a digit. */
const NOT_FOUND_TEMPLATE = "404";

const problem = (
  file: string,
  message: string,
  line: number | null = null,
  column: number | null = null,
): LiquidThemeProblem => ({ file, message, line, column });

/** The folders and file the core reads, and nothing else of them. */
const LIQUID_FOLDERS = ["templates", "parts", "locales"] as const;

/**
 * Reads a theme's Liquid files and locales from its folder, within
 * `LIQUID_THEME_LIMITS`: no links, nothing hidden, nothing but `.liquid`
 * under `templates/` and `parts/` and `.json` under `locales/`.
 */
export function readLiquidThemeFiles(root: string): {
  files: Map<string, string>;
  problems: LiquidThemeProblem[];
} {
  const files = new Map<string, string>();
  const problems: LiquidThemeProblem[] = [];
  let total = 0;
  const add = (path: string, full: string) => {
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) {
      problems.push(problem(path, "A link: themes hold files, not links"));
      return;
    }
    if (stat.size > LIQUID_THEME_LIMITS.fileBytes) {
      problems.push(problem(path, `Larger than ${LIQUID_THEME_LIMITS.fileBytes / 1024} KiB`));
      return;
    }
    total += stat.size;
    if (files.size >= LIQUID_THEME_LIMITS.files || total > LIQUID_THEME_LIMITS.totalBytes) {
      problems.push(
        problem(path, "The theme's templates, parts and locales are too many or too large"),
      );
      return;
    }
    files.set(path, readFileSync(full, "utf8"));
  };
  const walk = (folder: string, depth: number) => {
    let entries: string[];
    try {
      entries = readdirSync(join(root, folder)).sort();
    } catch {
      return;
    }
    for (const name of entries) {
      const path = `${folder}/${name}`;
      const full = join(root, path);
      if (name.startsWith(".")) {
        problems.push(problem(path, "A hidden file: themes have none"));
        continue;
      }
      const stat = lstatSync(full);
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        if (depth >= LIQUID_THEME_LIMITS.depth) problems.push(problem(path, "Nested too deep"));
        else walk(path, depth + 1);
        continue;
      }
      const extension = folder.startsWith("locales") ? ".json" : ".liquid";
      if (!name.endsWith(extension)) {
        problems.push(problem(path, `Only ${extension} files go in ${folder.split("/")[0]}/`));
        continue;
      }
      add(path, full);
    }
  };
  for (const folder of LIQUID_FOLDERS) walk(folder, 1);
  try {
    add("layout.liquid", join(root, "layout.liquid"));
  } catch {
    // No layout: pages are their templates alone.
  }
  return { files, problems };
}

const DATA_NAME = /^[a-z][a-z0-9_]*$/;
/** What the core gives every template: a data block's names cannot take them. */
const RESERVED_DATA_NAMES = new Set([
  "site",
  "request",
  "page",
  "post",
  "listing",
  "term",
  "menus",
  "settings",
  "content",
  "node",
]);

const ExpandSchema = z
  .array(z.string().regex(DATA_NAME))
  .max(20)
  .optional()
  .describe("Relation fields whose entries come along, by name; not expanded in turn");

/**
 * A filter of an `entries` query in a theme's words (ADR 0027): `any`,
 * `range` and `boolean` on a filterable field, as a listing's filters;
 * `relates` on a relation field, to the entry the page shows or to one by
 * slug or id.
 */
const DataFilterSchema = z.discriminatedUnion("op", [
  z
    .strictObject({
      field: z.string().regex(DATA_NAME),
      op: z.literal("any"),
      values: z.array(z.string().min(1).max(2048)).min(1).max(50),
    })
    .describe(
      "A filterable select or term field holding any of `values`: options' values, terms' slugs",
    ),
  z
    .strictObject({
      field: z.string().regex(DATA_NAME),
      op: z.literal("range"),
      min: z.string().min(1).max(100).optional(),
      max: z.string().min(1).max(100).optional(),
    })
    .describe("A filterable number or date field from `min`, up to `max`, or both"),
  z
    .strictObject({
      field: z.string().regex(DATA_NAME),
      op: z.literal("boolean"),
      value: z.boolean(),
    })
    .describe("A filterable boolean field that is `value`"),
  z
    .strictObject({
      field: z.string().regex(DATA_NAME),
      op: z.literal("relates"),
      to: z.union([
        z.literal("page"),
        z.strictObject({ slug: z.string().min(1) }),
        z.strictObject({ id: z.string().min(1) }),
      ]),
    })
    .describe(
      'A relation field, single or multiple, holding the entry `to` names: `"page"`, the entry the page shows (none on a listing: the query is empty), or `{ "slug": … }` or `{ "id": … }` of its collection',
    ),
]);
type DataFilter = z.infer<typeof DataFilterSchema>;

/** A data block's filters as an `entries` query's `filters` and `related`. */
function queryFilters(filters: readonly DataFilter[]): {
  filters: Record<string, string[]>;
  related: { field: string; to: "page" | { slug: string } | { id: string } }[];
} {
  const params: Record<string, string[]> = {};
  const related: { field: string; to: "page" | { slug: string } | { id: string } }[] = [];
  const seen = new Set<string>();
  for (const filter of filters) {
    const field = fieldName(filter.field);
    if (seen.has(field)) throw new Error(`"${filter.field}" is filtered twice`);
    seen.add(field);
    const key = `filter.${field}`;
    if (filter.op === "relates") related.push({ field, to: filter.to });
    else if (filter.op === "any") params[key] = filter.values;
    else if (filter.op === "boolean") params[key] = [String(filter.value)];
    else {
      if (filter.min === undefined && filter.max === undefined)
        throw new Error(`the range on "${filter.field}" needs min, max or both`);
      if (filter.min !== undefined) params[`${key}.min`] = [filter.min];
      if (filter.max !== undefined) params[`${key}.max`] = [filter.max];
    }
  }
  return { filters: params, related };
}

/**
 * Templates that never show an entry: a query `"to": "page"` there would
 * always be empty, so the theme is refused.
 */
const PAGELESS = /^templates\/(?:404|500|home|archive(?:-[^/]+)?|taxonomy(?:-[^/]+)?)\.liquid$/;

/**
 * One query of a data block, in a theme's words: the kind is the key, its
 * subject the value (`{ "entries": "posts", "limit": 6 }`), every name in
 * snake_case. The core turns it into a query of `q` (ADR 0027).
 */
const DataQuerySchema = z.union([
  z
    .strictObject({
      entries: CollectionSlugSchema.describe("The collection"),
      limit: z.int().positive().optional().describe("How many; 10 by default, 100 at most"),
      order: z
        .strictObject({
          by: z.enum(["published_at", "title", "position"]),
          direction: z.enum(["asc", "desc"]),
        })
        .optional()
        .describe(
          "`by` (`published_at`, `title` or `position`, the manual order of a sortable or hierarchical collection) and `direction`; newest first by default",
        ),
      terms: z
        .record(CollectionSlugSchema, z.array(z.string().min(1)).min(1))
        .optional()
        .describe(
          "Per taxonomy, terms' slugs: an entry with any of them; every taxonomy must match",
        ),
      paginate: z.boolean().optional().describe("Pages by `?page`; one paginated query per page"),
      expand: ExpandSchema,
      fields: z
        .array(z.string().regex(DATA_NAME))
        .max(10)
        .optional()
        .describe(
          "Fields each entry carries as `fields.<name>`, valued as a page's: relations and terms come along; rich text never",
        ),
      filters: z
        .array(DataFilterSchema)
        .max(8)
        .optional()
        .describe("At most 8, each on another field; every one must match: see Filters below"),
    })
    .describe("Published entries of a collection"),
  z
    .strictObject({
      entry: CollectionSlugSchema.describe("The collection"),
      slug: z.string().min(1).describe("The entry's slug"),
      expand: ExpandSchema,
    })
    .describe("A published entry by slug, or `nil`"),
  z
    .strictObject({
      entry: CollectionSlugSchema.describe("The collection"),
      id: z.string().min(1).describe("The entry's id"),
      expand: ExpandSchema,
    })
    .describe("A published entry by id, or `nil`"),
  z
    .strictObject({ singleton: CollectionSlugSchema.describe("The singleton") })
    .describe("A singleton's values, or `nil`"),
  z
    .strictObject({ menu: z.string().min(1).describe("A menu location of the theme") })
    .describe("The menu assigned to the location, or `nil`"),
  z
    .strictObject({ terms: CollectionSlugSchema.describe("The taxonomy") })
    .describe("The terms of a taxonomy"),
]);

/** A data block's query and filter, for the generated reference (ADR 0058). */
export const DATA_BLOCK_SCHEMAS = { query: DataQuerySchema, filter: DataFilterSchema } as const;

/** A field name a template writes in snake_case, as the schema names it. */
function fieldName(name: string): string {
  const field = fromSnakeCase(name);
  if (!FieldNameSchema.safeParse(field).success) throw new Error(`"${name}" is not a field name`);
  return field;
}

/** A data block's JSON, as queries of `q`; or what is wrong with it. */
export function dataBlockQueries(value: unknown): { queries: Queries; problems: string[] } {
  const queries: Record<string, Queries[string]> = {};
  const problems: string[] = [];
  if (typeof value !== "object" || value === null) return { queries, problems };
  for (const [name, json] of Object.entries(value)) {
    if (!DATA_NAME.test(name)) {
      problems.push(`"${name}": a data name is snake_case, as the template reads it`);
      continue;
    }
    if (RESERVED_DATA_NAMES.has(name)) {
      problems.push(`"${name}": the core gives every template that name`);
      continue;
    }
    const parsed = DataQuerySchema.safeParse(json);
    if (!parsed.success) {
      problems.push(
        `"${name}": not a query (entries, entry, singleton, menu or terms): ${parsed.error.issues
          .map((issue) => issue.message)
          .join("; ")}`,
      );
      continue;
    }
    const query = parsed.data;
    try {
      const expand = "expand" in query ? (query.expand ?? []).map(fieldName) : [];
      const descriptor =
        "entries" in query && typeof query.entries === "string"
          ? {
              kind: "entries",
              collection: query.entries,
              ...(query.limit !== undefined && { limit: query.limit }),
              order:
                query.order === undefined
                  ? DEFAULT_ENTRY_ORDER
                  : { by: fromSnakeCase(query.order.by), direction: query.order.direction },
              ...(query.terms !== undefined && { terms: query.terms }),
              ...(query.paginate !== undefined && { paginate: query.paginate }),
              ...(query.filters !== undefined && queryFilters(query.filters)),
              ...(query.fields !== undefined && { fields: query.fields.map(fieldName) }),
              expand,
            }
          : "entry" in query
            ? {
                kind: "entry",
                collection: query.entry,
                ref: "slug" in query ? { slug: query.slug } : { id: query.id },
                expand,
              }
            : "singleton" in query
              ? { kind: "singleton", slug: query.singleton }
              : "menu" in query
                ? { kind: "menu", location: query.menu }
                : { kind: "terms", taxonomy: query.terms };
      const checked = QueryDescriptorSchema.safeParse(descriptor);
      if (!checked.success) {
        problems.push(
          `"${name}": ${checked.error.issues.map((issue) => issue.message).join("; ")}`,
        );
      } else {
        queries[name] = checked.data;
      }
    } catch (error) {
      problems.push(`"${name}": ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { queries, problems };
}

/** The engine's name of a file: a template or the layout by its path, a part by its name. */
function engineName(path: string): string | null {
  if (path === "layout.liquid") return "layout.liquid";
  if (path.startsWith("templates/")) return path;
  if (path.startsWith("parts/")) return path.slice("parts/".length);
  return null;
}

const PART_NAME = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*$/;
/** `{% render "name" %}`, in a tag or a `{% liquid %}` line. */
const RENDER = /(?:\{%-?|^|\n)\s*render\s+(?:(["'])([^"'\n]+)\1|([^\s,%]+))/g;
/** The `raw` filter, which LiquidJS would let through unescaped: refused by name (ADR 0058). */
const RAW_FILTER = /\|\s*raw\b/g;
/** `"key" | t`, a translation key a template uses. */
const TRANSLATED = /(["'])([^"'\n]+)\1\s*\|\s*t\b/g;
/** `"./path" | asset_url`, a file of the theme a template links to. */
const ASSET_LINKED = /(["'])([^"'\n]+)\1\s*\|\s*asset_url\b/g;
/** The options of an `image_tag`, up to the next filter or the end of its output. */
const IMAGE_TAG = /\|\s*image_tag\s*:([^|}%]*)/g;
/** A literal option of a filter: `name: "value"`. */
const literalOption = (options: string, name: string): string | null =>
  new RegExp(`\\b${name}\\s*:\\s*(["'])([^"'\\n]*)\\1`).exec(options)?.[2] ?? null;

const lineOf = (source: string, offset: number) => source.slice(0, offset).split("\n").length;

/** Compiled themes, by hash: a version activated again is not compiled again. */
const compiled = new Map<string, CompiledLiquidTheme>();
const COMPILED_KEPT = 8;

/**
 * Checks and compiles a Liquid theme's files (ADR 0058): what is wrong is a
 * problem and refuses the theme; a variable the data model does not have,
 * or a translation a locale lacks, is a warning.
 */
export function compileLiquidTheme(
  files: ReadonlyMap<string, string>,
  manifest: Pick<ThemeManifest, "defaultLocale" | "islands" | "menuLocations" | "namedTemplates"> &
    Partial<Pick<ThemeManifest, "settings" | "assets">>,
): LiquidThemeResult {
  const problems: LiquidThemeProblem[] = [];
  const warnings: LiquidThemeProblem[] = [];
  const engineFiles: Record<string, string> = {};
  const hierarchy = new Set<string>();
  const named = new Set<string>();
  const parts = new Set<string>();

  // Each file in its place, under a name it may have.
  for (const [path, source] of files) {
    if (path.startsWith("locales/") || path === "layout.liquid") {
      if (path === "layout.liquid") engineFiles[path] = source;
      continue;
    }
    const bare = path.replace(/\.liquid$/, "");
    if (path.startsWith("templates/")) {
      const segments = bare.slice("templates/".length).split("/");
      const [first, second] = segments;
      if (segments.length === 1 && first === ERROR_TEMPLATE) {
        // The theme's own 500 (ADR 0058): never chosen by the hierarchy.
      } else if (
        segments.length === 1 &&
        (first === NOT_FOUND_TEMPLATE || TemplateNameSchema.safeParse(first).success)
      ) {
        hierarchy.add(first ?? "");
      } else if (
        segments.length === 2 &&
        CollectionSlugSchema.safeParse(first).success &&
        TemplateNameSchema.safeParse(second).success
      ) {
        named.add(`${first}/${second}`);
      } else {
        problems.push(
          problem(
            path,
            "Not a template's name: templates/<name>.liquid, or templates/<collection>/<name>.liquid",
          ),
        );
        continue;
      }
    } else {
      const name = bare.slice("parts/".length);
      if (!PART_NAME.test(name) || name.startsWith("templates/") || name === "layout") {
        problems.push(problem(path, "Not a part's name: lowercase letters, digits, - and _"));
        continue;
      }
      if (name.startsWith("blocks/") && !THEME_NODE_TYPES.includes(name.slice("blocks/".length))) {
        problems.push(
          problem(
            path,
            `Not a core node: parts/blocks/ holds ${THEME_NODE_TYPES.join(", ")}; a plugin's block renders itself`,
          ),
        );
        continue;
      }
      parts.add(name);
    }
    const as = engineName(path);
    if (as !== null) engineFiles[as] = source;
  }
  if (!hierarchy.has("index")) {
    problems.push(problem("templates/index.liquid", "Missing: every theme has an index template"));
  }
  const declared = new Set(
    Object.entries(manifest.namedTemplates).flatMap(([collection, templates]) =>
      Object.keys(templates).map((name) => `${collection}/${name}`),
    ),
  );
  for (const name of named) {
    if (!declared.has(name)) {
      problems.push(
        problem(
          `templates/${name}.liquid`,
          "theme.json namedTemplates does not declare it: give it a label there",
        ),
      );
    }
  }
  for (const name of declared) {
    if (!named.has(name)) {
      problems.push(problem("theme.json namedTemplates", `templates/${name}.liquid is missing`));
    }
  }

  const engine = createThemeEngine(engineFiles, THEME_LIMITS, manifest.islands);

  // Every file parses; parts are rendered by a name in quotes, exist, and do not loop.
  const renders = new Map<string, Set<string>>();
  for (const [path, source] of files) {
    const as = engineName(path);
    if (as === null || !(as in engineFiles)) continue;
    const found = engine.problem(as.replace(/\.liquid$/, ""));
    if (found !== null) {
      problems.push(problem(path, found.message, found.line, found.column));
      continue;
    }
    for (const match of source.matchAll(RAW_FILTER)) {
      problems.push(
        problem(
          path,
          'The filter "raw" is not available to themes: values are escaped, and the core marks its own HTML',
          lineOf(source, match.index),
        ),
      );
    }
    const uses = new Set<string>();
    for (const match of source.matchAll(RENDER)) {
      const literal = match[2];
      if (literal === undefined) {
        problems.push(
          problem(
            path,
            `{% render ${match[3] ?? ""} %}: a part is named in quotes, such as {% render "card" %}`,
            lineOf(source, match.index),
          ),
        );
      } else if (!parts.has(literal)) {
        problems.push(
          problem(
            path,
            `{% render "${literal}" %}: parts/${literal}.liquid is missing`,
            lineOf(source, match.index),
          ),
        );
      } else {
        uses.add(literal);
      }
    }
    renders.set(path.startsWith("parts/") ? path.slice(6, -7) : path, uses);
  }
  const cycle = (part: string, trail: readonly string[]): readonly string[] | null => {
    if (trail.includes(part)) return [...trail, part];
    for (const next of renders.get(part) ?? []) {
      const found = cycle(next, [...trail, part]);
      if (found !== null) return found;
    }
    return null;
  };
  const reported = new Set<string>();
  for (const part of parts) {
    const loop = cycle(part, []);
    if (loop === null) continue;
    const key = [...loop].sort().join();
    if (reported.has(key)) continue;
    reported.add(key);
    problems.push(
      problem(`parts/${part}.liquid`, `Parts render each other in a loop: ${loop.join(" → ")}`),
    );
  }

  // Data blocks: only a template's and the layout's, read and checked with q's limits.
  const queries = new Map<string, Queries>();
  for (const [path, source] of files) {
    if (path.startsWith("locales/")) continue;
    const block = readDataBlock(source);
    for (const found of block.problems) problems.push(problem(path, found.message, found.line));
    if (block.value === null) continue;
    if (path.startsWith("parts/")) {
      problems.push(problem(path, "A part has no data block: the template that renders it does"));
      continue;
    }
    const read = dataBlockQueries(block.value);
    for (const message of read.problems) problems.push(problem(path, `Data block: ${message}`));
    if (PAGELESS.test(path))
      for (const [name, query] of Object.entries(read.queries))
        if (query.kind === "entries" && query.related.some((filter) => filter.to === "page"))
          problems.push(
            problem(
              path,
              `Data block: "${name}" relates to "page", but this template never shows an entry`,
            ),
          );
    queries.set(path.replace(/\.liquid$/, ""), read.queries);
  }
  const layoutQueries = queries.get("layout") ?? {};
  for (const [path, template] of queries) {
    if (path === "layout") continue;
    for (const issue of queryLimitIssues(template, layoutQueries)) {
      problems.push(problem(`${path}.liquid`, `Data block: ${describeQueryLimitIssue(issue)}`));
    }
  }

  // Locales: flat strings, the default's file there when a template translates.
  const strings: Record<string, Record<string, string>> = {};
  for (const [path, source] of files) {
    if (!path.startsWith("locales/")) continue;
    const locale = path.slice("locales/".length, -".json".length);
    if (!LocaleTagSchema.safeParse(locale).success) {
      problems.push(problem(path, "Not a locale's file: locales/<BCP 47 tag>.json, such as es-VE"));
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(source);
    } catch (error) {
      problems.push(
        problem(path, `Not JSON: ${error instanceof Error ? error.message : String(error)}`),
      );
      continue;
    }
    const flat = z.record(z.string().min(1).max(200), z.string().max(2000)).safeParse(parsed);
    if (!flat.success) {
      problems.push(problem(path, "A locale's file maps keys to strings, flat"));
      continue;
    }
    strings[locale] = flat.data;
  }
  const used = new Map<string, { path: string; line: number }>();
  for (const [path, source] of files) {
    if (path.startsWith("locales/")) continue;
    for (const match of source.matchAll(TRANSLATED)) {
      const key = match[2];
      if (key !== undefined && !used.has(key))
        used.set(key, { path, line: lineOf(source, match.index) });
    }
  }
  if (used.size > 0 && strings[manifest.defaultLocale] === undefined) {
    warnings.push(
      problem(
        `locales/${manifest.defaultLocale}.json`,
        "Missing: it holds the theme's strings in its default locale (theme.json defaultLocale)",
      ),
    );
  }
  for (const [locale, table] of Object.entries(strings)) {
    for (const [key, where] of used) {
      if (!Object.hasOwn(table, key)) {
        warnings.push(problem(where.path, `"${key}" is not in locales/${locale}.json`, where.line));
      }
    }
  }

  // A file `asset_url` names must be listed in theme.json, by its path there: else nothing comes out.
  const listedAssets = new Set((manifest.assets ?? []).map((asset) => asset.path));
  for (const [path, source] of manifest.assets === undefined ? [] : files) {
    if (path.startsWith("locales/")) continue;
    for (const match of source.matchAll(ASSET_LINKED)) {
      const asset = match[2];
      if (asset === undefined || listedAssets.has(asset)) continue;
      const listed = listedAssets.has(`./${asset}`);
      warnings.push(
        problem(
          path,
          listed
            ? `"${asset}" | asset_url gives nothing: name the file as theme.json "assets" lists it, "./${asset}"`
            : `"${asset}" | asset_url gives nothing: the file is not in theme.json "assets"`,
          lineOf(source, match.index),
        ),
      );
    }
  }

  // `image_tag`'s priority: one of HTML's values, and never "high" on an image loaded lazily.
  for (const [path, source] of files) {
    if (path.startsWith("locales/")) continue;
    for (const match of source.matchAll(IMAGE_TAG)) {
      const options = match[1] ?? "";
      const priority = literalOption(options, "fetchpriority");
      const line = lineOf(source, match.index);
      if (priority !== null && !["high", "low", "auto"].includes(priority)) {
        warnings.push(
          problem(
            path,
            `image_tag's fetchpriority "${priority}" is ignored: write "high", "low" or "auto"`,
            line,
          ),
        );
      }
      if (priority === "high" && literalOption(options, "loading") === "lazy") {
        warnings.push(
          problem(
            path,
            'image_tag asks for fetchpriority "high" and loading "lazy": the browser waits to load an image it should load first. Remove loading: "lazy" from the page\'s main image',
            line,
          ),
        );
      }
    }
  }

  // Variables a template or the layout reads that the data model does not have.
  const declaredSettings = new Set((manifest.settings ?? []).map((setting) => setting.name));
  if (problems.length === 0) {
    for (const [path, source] of files) {
      if (!path.startsWith("templates/") && path !== "layout.liquid") continue;
      const own = path.replace(/\.liquid$/, "");
      // The error page gets the site and the status, no layout and no queries (ADR 0058).
      const error = own === `templates/${ERROR_TEMPLATE}`;
      const extra = new Set(
        error ? [] : [...Object.keys(queries.get(own) ?? {}), ...Object.keys(layoutQueries)],
      );
      if (path === "layout.liquid") extra.add("content");
      if (error && DATA_TAG.test(source)) {
        warnings.push(
          problem(
            path,
            `${ERROR_FILE} runs no queries: its data block is never run, and its results are always empty`,
          ),
        );
      }
      if (error && ISLAND_TAG.test(source)) {
        warnings.push(
          problem(
            path,
            `An island in ${ERROR_FILE} never mounts: the error page loads no island scripts, and shows its HTML as it is`,
          ),
        );
      }
      const seen = new Set<string>();
      for (const variable of engine.variables(engineName(path)?.replace(/\.liquid$/, "") ?? own)) {
        const name = variableName(variable);
        if (seen.has(name)) continue;
        // `settings` holds what theme.json declares, and nothing else (ADR 0058).
        const [head, setting] = variable;
        if (error) {
          if (isKnownVariable(variable, extra, ThemeErrorDataSchema)) continue;
          seen.add(name);
          warnings.push(
            problem(
              path,
              `${name} is not available in ${ERROR_FILE}, which only receives ${listOf(THEME_ERROR_VARIABLES)}`,
            ),
          );
          continue;
        }
        if (head === "settings" && !extra.has("settings") && typeof setting === "string") {
          if (!declaredSettings.has(setting)) {
            seen.add(name);
            warnings.push(
              problem(path, `settings.${setting} is not declared in theme.json "settings"`),
            );
          }
          continue;
        }
        if (isKnownVariable(variable, extra)) continue;
        seen.add(name);
        warnings.push(problem(path, `${name} is not in the theme data (see the reference)`));
      }
    }
  }

  if (problems.length > 0) return { theme: null, problems, warnings };

  const hash = createHash("sha256");
  for (const [path, source] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    hash.update(path).update("\0").update(source).update("\0");
  }
  hash.update(JSON.stringify([manifest.defaultLocale, [...declared].sort(), manifest.islands]));
  const digest = hash.digest("hex");
  const cached = compiled.get(digest);
  if (cached !== undefined) return { theme: cached, problems, warnings };
  const locations = Object.keys(manifest.menuLocations);
  const menusRead = new Map<string, readonly string[]>();
  const menusOf = (path: string): readonly string[] => {
    const known = menusRead.get(path);
    if (known !== undefined) return known;
    const read = new Set<string>();
    for (const file of [path, "layout"]) {
      if (!engine.has(file)) continue;
      for (const variable of engine.variables(file)) {
        if (variable[0] !== "menus") continue;
        const location = variable[1];
        if (typeof location !== "string" || location === "*") {
          for (const each of locations) read.add(each);
        } else if (locations.includes(location)) {
          read.add(location);
        }
      }
    }
    const found = locations.filter((location) => read.has(location));
    menusRead.set(path, found);
    return found;
  };
  const readsByPath = new Map<string, ThemeReads>();
  const readsFor = (path: string): ThemeReads => {
    const known = readsByPath.get(path);
    if (known !== undefined) return known;
    let terms = false;
    let neighbors = false;
    let listingUrl = false;
    for (const file of [path, "layout"]) {
      if (!engine.has(file)) continue;
      const read = readsOf(engine.paths(file));
      terms ||= read.terms;
      neighbors ||= read.neighbors;
      listingUrl ||= read.listingUrl;
    }
    const found = { terms, neighbors, listingUrl };
    readsByPath.set(path, found);
    return found;
  };
  const theme: CompiledLiquidTheme = {
    hash: digest,
    engine,
    templates: {
      hasTemplate: (name) => hierarchy.has(name),
      hasNamedTemplate: (collection, name) => named.has(`${collection}/${name}`),
    },
    queries: (path) => queries.get(path) ?? {},
    allQueries: [...queries].map(([template, found]) => ({ template, queries: found })),
    menus: menusOf,
    reads: readsFor,
    nodes: [...parts]
      .filter((part) => part.startsWith("blocks/"))
      .map((part) => part.slice("blocks/".length)),
    strings: { defaultLocale: manifest.defaultLocale, byLocale: strings },
  };
  compiled.set(digest, theme);
  if (compiled.size > COMPILED_KEPT) {
    const [oldest] = compiled.keys();
    if (oldest !== undefined) compiled.delete(oldest);
  }
  return { theme, problems, warnings };
}
