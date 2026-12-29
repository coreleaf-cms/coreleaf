import {
  type Collection,
  DocumentSchema,
  type EntryPreview,
  type EntrySeo,
  fieldRolesOf,
  type PublicMedia,
  plainText,
  SEO_GROUP,
  SUMMARY_MAX_LENGTH,
  seoGroupOf,
  shorten,
} from "@coreleaf/schema";

/**
 * An entry's summary and image (ADR 0046): the one place the core decides
 * them, for the feed, the head of public pages and templates. `values` are
 * the public ones; `media` finds a published media item by id.
 */
export function entryPreview(
  collection: Pick<Collection, "fields" | "fieldRoles"> | undefined,
  values: Readonly<Record<string, unknown>>,
  media: (id: string) => PublicMedia | undefined,
): EntryPreview {
  if (collection === undefined) return { summary: null, summarySource: null, image: null };
  const roles = fieldRolesOf(collection);
  let summary: string | null = null;
  let summarySource: EntryPreview["summarySource"] = null;
  const own = roles.summary === null ? undefined : values[roles.summary.name];
  if (typeof own === "string" && own.trim() !== "") {
    summary = own;
    summarySource = "field";
  } else {
    const rich = collection.fields.find((f) => f.type === "richText" && f.public !== false);
    const document = rich === undefined ? null : DocumentSchema.safeParse(values[rich.name]);
    const text = document?.success === true ? plainText(document.data) : "";
    summary = shorten(text, SUMMARY_MAX_LENGTH);
    summarySource = summary === null ? null : "derived";
  }
  const id = roles.image === null ? undefined : values[roles.image.name];
  const image = typeof id === "string" ? (media(id) ?? null) : null;
  return { summary, summarySource, image };
}

/**
 * An entry's SEO group, resolved (ADR 0048), or `null` when its collection
 * has none of that shape or it is internal. Data only: what to do without it
 * is the plugin's choice.
 */
export function entrySeo(
  collection: Pick<Collection, "fields"> | undefined,
  values: Readonly<Record<string, unknown>>,
  media: (id: string) => PublicMedia | undefined,
): EntrySeo | null {
  if (collection === undefined || seoGroupOf(collection) === null) return null;
  const group = values[SEO_GROUP];
  const of = (name: string): unknown =>
    typeof group === "object" && group !== null && !Array.isArray(group)
      ? (group as Record<string, unknown>)[name]
      : undefined;
  const text = (name: string) => {
    const value = of(name);
    return typeof value === "string" && value.trim() !== "" ? value : null;
  };
  const image = of("image");
  return {
    title: text("title"),
    description: text("description"),
    image: typeof image === "string" ? (media(image) ?? null) : null,
  };
}
