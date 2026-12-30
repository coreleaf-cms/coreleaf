// A Liquid template's data (ADR 0058), built from what the render pipeline
// already loaded: plain objects in snake_case, with images, terms, relations
// and rich text resolved. The shapes are `@coreleaf/schema`'s theme-data
// schemas; this module only fills them.
import {
  type ContentNode,
  type EntryPreview,
  type EntryResponse,
  type FilterParams,
  imageSources,
  isSafeHref,
  mapUrl,
  type PublicField,
  type PublicFields,
  type PublicMedia,
  type PublicSubfield,
  type PublicTerm,
  type SocialLink,
  type ThemeData,
  type ThemeEntry,
  type ThemeEntrySummary,
  type ThemeFieldRow,
  type ThemeImage,
  type ThemeListingFilter,
  type ThemeMenuItem,
  type ThemeTerm,
  toSnakeCase,
} from "@coreleaf/schema";
import type { SafeHtml } from "./safe-html.ts";

/** What building a template's data reads, given by the pipeline. */
export interface ThemeDataSources {
  /** The public fields and title field of an entry's collection, or of a singleton. */
  fields(source: { readonly collection: string } | { readonly slug: string }): PublicFields;
  /** An entry's summary and image (ADR 0046). */
  preview(entry: EntryResponse): EntryPreview;
  /** A media item, published and found; `null` otherwise. */
  media(id: string): PublicMedia | null;
  /** A rich text value rendered by the core; `null` when it is not a document. */
  richText(value: unknown): SafeHtml | null;
  /** `maps.urlTemplate`, for a location's `map_url`. */
  readonly mapLinkTemplate: string;
}

/**
 * An entry a summary is made of. `assignedTerms`, its terms by taxonomy,
 * when the core loaded them: only for a page whose files read them (ADR 0027).
 */
export type SummaryInput = EntryResponse & {
  readonly assignedTerms?: Readonly<Record<string, readonly PublicTerm[]>> | undefined;
};

/** `page.previous` or `page.next`, with its summary and image (ADR 0027, amended). */
export type NeighborInput = SummaryInput & { readonly preview: EntryPreview };

/** The route's own entry, as the pipeline loads it (ADR 0027). */
export interface RouteEntryInput extends EntryResponse {
  readonly preview: EntryPreview;
  readonly expanded: Readonly<Record<string, EntryResponse | readonly EntryResponse[] | null>>;
  readonly expandedTerms: Readonly<Record<string, PublicTerm | readonly PublicTerm[] | null>>;
  readonly assignedTerms: Readonly<Record<string, readonly PublicTerm[]>>;
  /** Loaded only when the page's files read them; `nil` otherwise. */
  readonly previous?: NeighborInput | null | undefined;
  readonly next?: NeighborInput | null | undefined;
  /** The path that lists its collection, when the page's files read it. */
  readonly listingUrl?: string | null | undefined;
}

/** An image of the media library, with its `src` and `srcset` worked out. */
export function themeImage(media: PublicMedia, alt?: string | null): ThemeImage {
  const sources = imageSources(media);
  return {
    url: media.url,
    src: sources.src,
    srcset: sources.srcset ?? null,
    width: media.width,
    height: media.height,
    alt: alt ?? media.alt ?? "",
    mime: media.mime,
    variants: media.variants.map((variant) => ({ ...variant })),
  };
}

/** A setting's image (the logo, a theme's image setting): `null` when unset, gone or not an image. */
export function themeImageOf(
  id: unknown,
  sources: Pick<ThemeDataSources, "media">,
): ThemeImage | null {
  if (typeof id !== "string") return null;
  const media = sources.media(id);
  return media === null || !media.mime.startsWith("image/") ? null : themeImage(media);
}

export function themeTerm(term: PublicTerm): ThemeTerm {
  return { name: term.name, slug: term.slug, url: term.route?.path ?? null };
}

/** An entry's title: its title field's value, or its slug. */
function titleOf(entry: EntryResponse, fields: PublicFields): string {
  const value = fields.titleField === null ? undefined : entry.values[fields.titleField];
  return typeof value === "string" && value.trim() !== "" ? value : entry.slug;
}

/** Terms by taxonomy, in the data model's shape. */
function themeTerms(
  assigned: Readonly<Record<string, readonly PublicTerm[]>> | undefined,
): Record<string, ThemeTerm[]> {
  const terms: Record<string, ThemeTerm[]> = {};
  for (const [taxonomy, list] of Object.entries(assigned ?? {})) {
    terms[taxonomy] = list.map(themeTerm);
  }
  return terms;
}

/** An entry in a listing, a query's results or a relation. */
export function themeEntrySummary(
  entry: SummaryInput,
  sources: ThemeDataSources,
  preview: EntryPreview = sources.preview(entry),
  /** The fields its query names (`fields`), resolved as a page's; none by default. */
  names: readonly string[] = [],
): ThemeEntrySummary {
  return {
    id: entry.id,
    collection: entry.collection,
    slug: entry.slug,
    title: titleOf(entry, sources.fields(entry)),
    url: entry.route?.live === true ? entry.route.path : null,
    locale: entry.locale,
    published_at: entry.publishedAt,
    updated_at: entry.updatedAt,
    author: entry.author === null ? null : { name: entry.author.name },
    summary: preview.summary,
    summary_source:
      preview.summarySource === null ? null : preview.summarySource === "field" ? "field" : "text",
    image: preview.image === null ? null : themeImage(preview.image),
    fields: summaryFields(entry, sources, names),
    terms: themeTerms(entry.assignedTerms),
  };
}

/**
 * A summary's `fields`: the public fields named, rich text left out (a
 * summary is not where a body is rendered). Its relations and terms are
 * those the core expanded for the query; their summaries carry no fields.
 */
function summaryFields(
  entry: EntryResponse,
  sources: ThemeDataSources,
  names: readonly string[],
): Record<string, unknown> {
  if (names.length === 0) return {};
  const wanted = sources
    .fields(entry)
    .fields.filter((field) => names.includes(field.name) && field.type !== "richText");
  const resolved = entry as EntryResponse & {
    expanded?: RouteEntryInput["expanded"];
    expandedTerms?: RouteEntryInput["expandedTerms"];
  };
  return themeFieldValues(
    wanted,
    entry.values,
    sources,
    resolved.expanded ?? {},
    resolved.expandedTerms ?? {},
  );
}

const many = <T>(value: T | readonly T[] | null | undefined): readonly T[] =>
  value === null || value === undefined ? [] : Array.isArray(value) ? value : [value as T];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What a field's value needs besides the value: the entry's resolved references. */
interface FieldContext {
  readonly sources: ThemeDataSources;
  readonly expanded: RouteEntryInput["expanded"];
  readonly expandedTerms: RouteEntryInput["expandedTerms"];
}

function mediaValue(field: { multiple: boolean }, value: unknown, context: FieldContext) {
  const images = many(value as string | readonly string[] | null)
    .filter((id): id is string => typeof id === "string")
    .map((id) => context.sources.media(id))
    .filter((media): media is PublicMedia => media !== null)
    .map((media) => themeImage(media));
  return field.multiple ? images : (images[0] ?? null);
}

/** A subfield's or a top-level field's value, as THEME_FIELD_VALUES says. */
function fieldValue(
  field: PublicField | PublicSubfield,
  value: unknown,
  context: FieldContext,
  /** Where an expanded relation or term is found: a top-level field's name; none in a group. */
  at: string | null,
): unknown {
  if (value === undefined) return null;
  switch (field.type) {
    case "richText":
      return context.sources.richText(value);
    case "select": {
      const option = (choice: unknown) => {
        const found = field.options.find((candidate) => candidate.value === choice);
        return found === undefined ? null : { value: found.value, label: found.label };
      };
      if (!field.multiple) return option(value);
      return many(value as unknown)
        .map(option)
        .filter((choice) => choice !== null);
    }
    case "media":
      return mediaValue(field, value, context);
    case "relation": {
      if (at === null) return field.multiple ? [] : null;
      const targets = many(context.expanded[at]).map((entry) =>
        themeEntrySummary(entry, context.sources),
      );
      return field.multiple ? targets : (targets[0] ?? null);
    }
    case "term": {
      if (at === null) return field.multiple ? [] : null;
      const terms = many(context.expandedTerms[at]).map(themeTerm);
      return field.multiple ? terms : (terms[0] ?? null);
    }
    case "location": {
      if (!isRecord(value)) return null;
      const lat = typeof value["lat"] === "number" ? value["lat"] : null;
      const lng = typeof value["lng"] === "number" ? value["lng"] : null;
      return {
        lat,
        lng,
        address: typeof value["address"] === "string" ? value["address"] : null,
        map_url: (() => {
          if (lat === null || lng === null) return null;
          const href = mapUrl(context.sources.mapLinkTemplate, { lat, lng });
          return isSafeHref(href) ? href : null;
        })(),
      };
    }
    // A link's address is given only when a link may take it: never `javascript:`.
    case "url":
      return typeof value === "string" && isSafeHref(value) ? value : null;
    case "email":
      return typeof value === "string" && isSafeHref(`mailto:${value}`) ? value : null;
    case "group": {
      const item = (group: unknown) => {
        if (!isRecord(group)) return null;
        const values: Record<string, unknown> = {};
        for (const subfield of field.fields) {
          values[toSnakeCase(subfield.name)] = fieldValue(
            subfield,
            group[subfield.name],
            context,
            null,
          );
        }
        return values;
      };
      if (!field.multiple) return item(value);
      return many(value as unknown)
        .map(item)
        .filter((group) => group !== null);
    }
    default:
      return value;
  }
}

/** Whether a stored value shows nothing: empty text, no items, a document without text. */
function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  if (isRecord(value)) {
    if (value["type"] === "doc") {
      const content = value["content"];
      return (
        !Array.isArray(content) ||
        content.every(
          (node) =>
            !isRecord(node) ||
            (node["type"] === "paragraph" &&
              (!Array.isArray(node["content"]) || node["content"].length === 0)),
        )
      );
    }
    return Object.values(value).every(isEmpty);
  }
  return false;
}

type RowShape = Omit<ThemeFieldRow, "rows">;

function rowOf(
  field: PublicField | PublicSubfield,
  stored: unknown,
  context: FieldContext,
  at: string | null,
): RowShape {
  const value = fieldValue(field, stored, context, at);
  // A relation or term inside a group is not expanded: how many it holds shows it exists.
  const reference = field.type === "relation" || field.type === "term";
  const count =
    reference && at === null
      ? many(stored as unknown).filter((id) => typeof id === "string").length
      : null;
  return {
    name: toSnakeCase(field.name),
    label: field.label,
    type: field.type,
    multiple: "multiple" in field && field.multiple === true,
    decimals: field.type === "number" ? (field.decimals ?? null) : null,
    mode: field.type === "date" ? field.mode : null,
    value,
    count,
    empty:
      count !== null
        ? count === 0
        : reference
          ? value === null || many(value).length === 0
          : (field.type === "url" || field.type === "email") && value === null
            ? true
            : isEmpty(stored),
  };
}

/** An entry's fields with their labels, in order, its title field left out (`page.field_list`). */
export function themeFieldList(
  fields: PublicFields,
  entry: RouteEntryInput,
  sources: ThemeDataSources,
): ThemeFieldRow[] {
  const context: FieldContext = {
    sources,
    expanded: entry.expanded,
    expandedTerms: entry.expandedTerms,
  };
  return fields.fields
    .filter((field) => field.name !== fields.titleField)
    .map((field) => {
      const stored = entry.values[field.name];
      const row = rowOf(field, stored, context, field.name);
      if (field.type !== "group") return { ...row, rows: null };
      const items = many(stored as unknown)
        .filter(isRecord)
        .filter((item) => !isEmpty(item));
      return {
        ...row,
        rows: items.map((item) =>
          field.fields.map((subfield) => rowOf(subfield, item[subfield.name], context, null)),
        ),
      };
    });
}

/** Values of `fields`, by snake_case name, every type resolved (`THEME_FIELD_VALUES`). */
export function themeFieldValues(
  fields: readonly PublicField[],
  values: Readonly<Record<string, unknown>>,
  sources: ThemeDataSources,
  expanded: RouteEntryInput["expanded"] = {},
  expandedTerms: RouteEntryInput["expandedTerms"] = {},
): Record<string, unknown> {
  const context: FieldContext = { sources, expanded, expandedTerms };
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    out[toSnakeCase(field.name)] = fieldValue(field, values[field.name], context, field.name);
  }
  return out;
}

/** What a query of a template's data block gives (ADR 0058), in the data model's shape. */
export function themeQueryResult(
  kind: "entries" | "entry" | "singleton" | "menu" | "terms",
  value: unknown,
  sources: ThemeDataSources,
  options: {
    readonly path: string;
    readonly pageUrl?: ((page: number) => string) | undefined;
    /** An `entries` query's `fields`, which its summaries carry. */
    readonly fields?: readonly string[] | undefined;
  },
): unknown {
  switch (kind) {
    case "entries": {
      const summaries = (items: readonly EntryResponse[]) =>
        items.map((entry) =>
          themeEntrySummary(entry, sources, sources.preview(entry), options.fields ?? []),
        );
      if (Array.isArray(value)) return summaries(value as EntryResponse[]);
      if (!isRecord(value) || !Array.isArray(value["items"])) return [];
      const { page: atPage, pages: ofPages, total, items } = value;
      const page = Number(atPage);
      const pages = Number(ofPages);
      const url = options.pageUrl;
      return {
        label: null,
        items: summaries(items as EntryResponse[]),
        page,
        pages,
        total: Number(total),
        previous_url: page > 1 && url !== undefined ? url(page - 1) : null,
        next_url: page < pages && url !== undefined ? url(page + 1) : null,
      };
    }
    case "entry": {
      if (!isRecord(value)) return null;
      const entry = value as unknown as EntryResponse & {
        expanded?: RouteEntryInput["expanded"];
      };
      return themeEntry(
        {
          ...entry,
          preview: sources.preview(entry),
          expanded: entry.expanded ?? {},
          expandedTerms: {},
          assignedTerms: {},
        },
        sources,
      );
    }
    case "singleton": {
      if (!isRecord(value) || typeof value["slug"] !== "string") return null;
      const values = isRecord(value["values"]) ? value["values"] : {};
      return {
        fields: themeFieldValues(sources.fields({ slug: value["slug"] }).fields, values, sources),
      };
    }
    case "menu":
      return isRecord(value) && Array.isArray(value["items"])
        ? themeMenu(value["items"] as MenuItemInput[], options.path)
        : [];
    case "terms":
      return Array.isArray(value)
        ? value.filter(isRecord).map((term) => {
            const route = term["route"];
            return {
              name: String(term["name"]),
              slug: String(term["slug"]),
              url: isRecord(route) && typeof route["path"] === "string" ? route["path"] : null,
            };
          })
        : [];
  }
}

/** The page's own entry: its summary, body, fields and terms. */
export function themeEntry(entry: RouteEntryInput, sources: ThemeDataSources): ThemeEntry {
  const fields = sources.fields(entry);
  const context: FieldContext = {
    sources,
    expanded: entry.expanded,
    expandedTerms: entry.expandedTerms,
  };
  const values: Record<string, unknown> = {};
  let body: SafeHtml | null = null;
  for (const field of fields.fields) {
    const value = fieldValue(field, entry.values[field.name], context, field.name);
    values[toSnakeCase(field.name)] = value;
    if (field.type === "richText" && body === null && value !== null) body = value as SafeHtml;
  }
  const neighbor = (shown: NeighborInput | null | undefined) =>
    shown == null ? null : themeEntrySummary(shown, sources, shown.preview);
  return {
    ...themeEntrySummary(entry, sources, entry.preview),
    created_at: entry.createdAt,
    body,
    fields: values,
    field_list: themeFieldList(fields, entry, sources),
    terms: themeTerms(entry.assignedTerms),
    previous: neighbor(entry.previous),
    next: neighbor(entry.next),
    listing_url: entry.listingUrl ?? null,
  };
}

/** A rendered menu's items, the current page marked. */
export interface MenuItemInput {
  readonly label: string;
  readonly url: string;
  readonly children: readonly MenuItemInput[];
}

export function themeMenu(items: readonly MenuItemInput[], path: string): ThemeMenuItem[] {
  return items.map((item) => ({
    label: item.label,
    url: item.url,
    current: item.url === path,
    children: themeMenu(item.children, path),
  }));
}

/** What the pipeline has for a page, to build its template's data from. */
export interface ThemeDataInput {
  readonly site: {
    readonly name: string;
    readonly tagline: string | null;
    readonly url: string;
    readonly locale: string;
    readonly timeZone: string;
    /** `site.logo`: a media item's id, resolved with the page's media; `null` without one. */
    readonly logo?: string | null | undefined;
    /** `site.social`, in the admin's order. */
    readonly social?: readonly SocialLink[] | undefined;
  };
  readonly path: string;
  readonly entry?: RouteEntryInput | undefined;
  /** Whether the entry's collection is the posts' index (ADR 0046): it is also `post`. */
  readonly isPost?: boolean | undefined;
  readonly listing?:
    | {
        readonly label: string | null;
        readonly items: readonly (SummaryInput & { readonly preview: EntryPreview })[];
        readonly page: number;
        readonly pages: number;
        readonly total: number;
        /** The filterable fields, the active filters and the terms each term filter offers. */
        readonly filterFields?: readonly PublicField[] | undefined;
        readonly filters?: FilterParams | undefined;
        readonly filterTerms?:
          | Readonly<Record<string, readonly { readonly slug: string; readonly name: string }[]>>
          | undefined;
      }
    | undefined;
  /** A listing's page's path, by its number. */
  readonly pageUrl?: ((page: number) => string) | undefined;
  readonly term?:
    | {
        readonly name: string;
        readonly slug: string;
        readonly taxonomy: string;
        readonly description: string | null;
        readonly url: string | null;
      }
    | undefined;
  /** The theme's menu locations, by name; an empty list when none is assigned. */
  readonly menus?: Readonly<Record<string, readonly MenuItemInput[]>> | undefined;
  readonly settings?: Readonly<Record<string, unknown>> | undefined;
  /** The names of the settings that hold an image: their media item's id is resolved, or `nil`. */
  readonly imageSettings?: readonly string[] | undefined;
  /** The data blocks' results, already in the model's shape (`themeQueryResult`), by name. */
  readonly results?: Readonly<Record<string, unknown>> | undefined;
}

/** The page numbers to link: the first, the last, and two around the current one; `null` for a gap. */
export function pageWindow(page: number, pages: number): (number | null)[] {
  const shown = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2]);
  const numbers = [...shown].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  const result: (number | null)[] = [];
  for (const [i, n] of numbers.entries()) {
    const previous = numbers[i - 1];
    if (previous !== undefined && n - previous > 1) result.push(null);
    result.push(n);
  }
  return result;
}

/** A listing's filters as a form shows them (ADR 0032): each filterable field, its current values. */
export function themeListingFilters(
  fields: readonly PublicField[],
  values: FilterParams,
  terms: Readonly<Record<string, readonly { readonly slug: string; readonly name: string }[]>>,
): ThemeListingFilter[] {
  const active = (name: string): string[] => {
    const raw = values[name];
    return raw === undefined ? [] : Array.isArray(raw) ? [...raw] : [raw];
  };
  const filters: ThemeListingFilter[] = [];
  for (const field of fields) {
    if (field.filterable !== true) continue;
    if (
      field.type !== "number" &&
      field.type !== "date" &&
      field.type !== "boolean" &&
      field.type !== "select" &&
      field.type !== "term" &&
      field.type !== "location"
    ) {
      continue;
    }
    const param = `filter.${field.name}`;
    const chosen = active(param);
    let options: ThemeListingFilter["options"] = [];
    if (field.type === "select") {
      options = field.options.map((option) => ({
        value: option.value,
        label: option.label,
        checked: chosen.includes(option.value),
      }));
    } else if (field.type === "term") {
      const offered = (terms[field.name] ?? []).map((term) => ({
        value: term.slug,
        label: term.name,
      }));
      // Retains chosen terms beyond the first page of the offered ones.
      for (const value of chosen) {
        if (!offered.some((option) => option.value === value))
          offered.push({ value, label: value });
      }
      options = offered.map((option) => ({ ...option, checked: chosen.includes(option.value) }));
    }
    filters.push({
      name: toSnakeCase(field.name),
      label: field.label,
      type: field.type,
      mode: field.type === "date" ? field.mode : null,
      param,
      value: field.type === "boolean" || field.type === "term" ? (chosen[0] ?? "") : "",
      min: active(`${param}.min`)[0] ?? "",
      max: active(`${param}.max`)[0] ?? "",
      bbox: active(`${param}.bbox`)[0] ?? "",
      options,
    });
  }
  return filters;
}

/** A page's template data (ADR 0058). */
export function themeData(
  input: ThemeDataInput,
  sources: ThemeDataSources,
): ThemeData & Readonly<Record<string, unknown>> {
  const page = input.entry === undefined ? null : themeEntry(input.entry, sources);
  const listing = input.listing;
  const pageUrl = input.pageUrl;
  const menus: Record<string, ThemeMenuItem[]> = {};
  for (const [location, items] of Object.entries(input.menus ?? {})) {
    menus[location] = themeMenu(items, input.path);
  }
  return {
    ...input.results,
    site: {
      name: input.site.name,
      tagline: input.site.tagline,
      url: input.site.url,
      locale: input.site.locale,
      time_zone: input.site.timeZone,
      logo: themeImageOf(input.site.logo, sources),
      social: (input.site.social ?? []).map((link) => ({
        network: link.network,
        url: link.url,
        label: link.label ?? null,
      })),
    },
    request: { path: input.path },
    page,
    post: input.isPost === true ? page : null,
    listing:
      listing === undefined
        ? null
        : {
            label: listing.label,
            items: listing.items.map((item) => themeEntrySummary(item, sources, item.preview)),
            page: listing.page,
            pages: listing.pages,
            total: listing.total,
            previous_url:
              listing.page > 1 && pageUrl !== undefined ? pageUrl(listing.page - 1) : null,
            next_url:
              listing.page < listing.pages && pageUrl !== undefined
                ? pageUrl(listing.page + 1)
                : null,
            pagination:
              listing.pages <= 1 || pageUrl === undefined
                ? []
                : pageWindow(listing.page, listing.pages).map((n) =>
                    n === null ? null : { number: n, url: pageUrl(n), current: n === listing.page },
                  ),
            filters: themeListingFilters(
              listing.filterFields ?? [],
              listing.filters ?? {},
              listing.filterTerms ?? {},
            ),
            reset_url: input.path,
          },
    term:
      input.term === undefined
        ? null
        : {
            name: input.term.name,
            slug: input.term.slug,
            url: input.term.url,
            taxonomy: input.term.taxonomy,
            description: input.term.description,
          },
    menus,
    settings: {
      ...input.settings,
      ...Object.fromEntries(
        (input.imageSettings ?? []).map((name) => [
          name,
          themeImageOf(input.settings?.[name], sources),
        ]),
      ),
    },
  };
}

/** A core node's attributes as a theme's part sees them (`THEME_NODE_ATTRS`). */
export function themeNodeAttrs(
  node: ContentNode,
  media: (id: string) => PublicMedia | null,
): Record<string, unknown> {
  const attrs = node.attrs ?? {};
  const text = (name: string) => (typeof attrs[name] === "string" ? (attrs[name] as string) : null);
  const number = (name: string) =>
    typeof attrs[name] === "number" ? (attrs[name] as number) : null;
  switch (node.type) {
    case "heading":
      return { level: number("level") ?? 2 };
    case "orderedList":
      return { start: number("start") };
    case "codeBlock":
      return { language: text("language") };
    case "image": {
      const id = text("media");
      const found = id === null ? null : media(id);
      const image = found === null ? null : themeImage(found, text("alt"));
      return { image, alt: text("alt") ?? image?.alt ?? "" };
    }
    case "embed":
      return { url: text("url") ?? "" };
    default:
      return {};
  }
}
