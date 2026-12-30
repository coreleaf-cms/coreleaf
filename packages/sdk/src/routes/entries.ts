import {
  CollectionSlugSchema,
  CreateEntryInputSchema,
  ENTRY_STATUSES,
  EntryResponseSchema,
  EntryStatusSchema,
  MoveEntryInputSchema,
  UpdateEntryInputSchema,
} from "@coreleaf/schema";
import { z } from "zod";
import { AuthorSchema, ConfirmQuerySchema, PaginationQuerySchema, pageSchema } from "../common.ts";
import { defineRoute, EMPTY, json } from "../route.ts";

export const CollectionParamsSchema = z.object({ collection: CollectionSlugSchema });
export const EntryParamsSchema = CollectionParamsSchema.extend({ id: z.string().min(1) });
export const RevisionParamsSchema = EntryParamsSchema.extend({ revisionId: z.string().min(1) });

// The entry's response contract lives in @coreleaf/schema (phase 4 task 3).
export {
  type EntryResponse,
  EntryResponseSchema,
  type EntryRoute,
  EntryRouteSchema,
} from "@coreleaf/schema";

export const RevisionResponseSchema = z.strictObject({
  id: z.string(),
  entryId: z.string(),
  status: EntryStatusSchema,
  /** Snapshot of the entry when the revision was made (ADR 0003). */
  data: z.unknown(),
  author: AuthorSchema,
  createdAt: z.string(),
});

export type RevisionResponse = z.infer<typeof RevisionResponseSchema>;

/** The `details` of a `409 conflict` with an entry that changed since it was read. */
export const StaleVersionDetailsSchema = z.object({
  reason: z.literal("stale_version"),
  currentVersion: z.number().int().positive().nullable(),
});

/** The `details` of a move that needs `confirm`: the published addresses that change. */
export const RouteChangesDetailsSchema = z.object({
  routes: z.object({
    changed: z.number().int(),
    changes: z.array(
      z.object({ entryId: z.string(), from: z.string().nullable(), to: z.string().nullable() }),
    ),
  }),
});

export type RouteChangesDetails = z.infer<typeof RouteChangesDetailsSchema>;

/** A comma-separated list in the query string: `?status=draft,review`. */
const listOf = <T extends z.ZodType<unknown, string>>(item: T) =>
  z
    .string()
    .transform((value) => value.split(",").filter((part) => part !== ""))
    .pipe(z.array(item));

export const EntryListQuerySchema = PaginationQuerySchema.extend({
  status: listOf(EntryStatusSchema).optional(),
  locale: z.string().optional(),
  /** An entry id, or `none` for top-level entries. */
  parent: z.string().optional(),
  term: z.string().optional(),
  author: z.string().optional(),
  trashed: z.enum(["exclude", "only", "include"]).optional(),
  orderBy: z.enum(["createdAt", "updatedAt", "publishedAt", "slug", "position"]).optional(),
  /** Text in the slug or the `slugSource` field; A–Z in either case, wildcards as text. */
  q: z.string().max(200).optional(),
  direction: z.enum(["asc", "desc"]).optional(),
}).catchall(z.unknown());

export const StatusChangeSchema = z.strictObject({
  status: EntryStatusSchema,
  expectedVersion: z.int().positive().optional(),
});

/**
 * A label of `theme.json` for the admin (ADR 0026): `label`, and its
 * translations by locale. The admin picks one by its own language
 * (`themeLabel` of `@coreleaf/admin-ui`), so the server never needs the user's.
 */
export const ThemeLabelViewSchema = z.strictObject({
  label: z.string(),
  translations: z.record(z.string(), z.string()),
});

export type ThemeLabelView = z.infer<typeof ThemeLabelViewSchema>;

/** A named template the active theme offers for a collection (ADR 0027). */
export const NamedTemplateSchema = z.strictObject({
  name: z.string(),
  ...ThemeLabelViewSchema.shape,
});

export type NamedTemplate = z.infer<typeof NamedTemplateSchema>;

export const NamedTemplatesResponseSchema = z.strictObject({
  items: z.array(NamedTemplateSchema),
});

export type NamedTemplatesResponse = z.infer<typeof NamedTemplatesResponseSchema>;

/** Something a template shows besides the entry, linked from its editor. */
const TemplateReadSchema = z.strictObject({ slug: z.string(), label: z.string() });

/**
 * What the template of an entry's page reads besides the entry, as the
 * site chooses it: the singletons and other collections its data block
 * queries that the user may edit, and whether it shows the entry's text.
 */
export const TemplateReadsResponseSchema = z.strictObject({
  /** The template's file, `templates/home.liquid`; `null` without a theme that shows the entry. */
  template: z.string().nullable(),
  singletons: z.array(TemplateReadSchema),
  collections: z.array(TemplateReadSchema),
  /**
   * `false` only when sure that neither the template, its parts nor the
   * layout show the entry's first rich text field; `null` without one.
   */
  showsText: z.boolean().nullable(),
});

export type TemplateReadsResponse = z.infer<typeof TemplateReadsResponseSchema>;

const BASE = "/api/collections/:collection/entries";
const ONE = `${BASE}/:id`;

/** Entry routes of every collection (ADR 0017). */
export const entries = {
  list: defineRoute({
    method: "GET",
    path: BASE,
    summary: "List entries the actor may see",
    params: CollectionParamsSchema,
    query: EntryListQuerySchema,
    response: json(pageSchema(EntryResponseSchema)),
  }),
  create: defineRoute({
    method: "POST",
    path: BASE,
    summary: "Create an entry; the actor becomes its author",
    params: CollectionParamsSchema,
    body: CreateEntryInputSchema,
    response: json(EntryResponseSchema, 201),
  }),
  get: defineRoute({
    method: "GET",
    path: ONE,
    summary: "Get an entry",
    params: EntryParamsSchema,
    response: json(EntryResponseSchema),
  }),
  update: defineRoute({
    method: "PATCH",
    path: ONE,
    summary: "Change an entry; send expectedVersion to detect concurrent edits",
    params: EntryParamsSchema,
    body: UpdateEntryInputSchema,
    response: json(EntryResponseSchema),
  }),
  delete: defineRoute({
    method: "DELETE",
    path: ONE,
    summary:
      "Delete an entry and its revisions for good; the page chosen as front page or posts page needs confirm",
    params: EntryParamsSchema,
    query: ConfirmQuerySchema,
    response: EMPTY,
  }),
  changeStatus: defineRoute({
    method: "POST",
    path: `${ONE}/status`,
    summary: `Change the status of an entry (${ENTRY_STATUSES.join(", ")})`,
    params: EntryParamsSchema,
    body: StatusChangeSchema,
    response: json(EntryResponseSchema),
  }),
  move: defineRoute({
    method: "POST",
    path: `${ONE}/move`,
    summary:
      "Move an entry of a sortable or hierarchical collection next to a sibling; a new parent that changes published addresses needs confirm",
    params: EntryParamsSchema,
    query: ConfirmQuerySchema,
    body: MoveEntryInputSchema,
    response: json(EntryResponseSchema),
  }),
  trash: defineRoute({
    method: "POST",
    path: `${ONE}/trash`,
    summary: "Move an entry to the trash",
    params: EntryParamsSchema,
    response: json(EntryResponseSchema),
  }),
  restore: defineRoute({
    method: "POST",
    path: `${ONE}/restore`,
    summary: "Take an entry out of the trash as a draft",
    params: EntryParamsSchema,
    response: json(EntryResponseSchema),
  }),
  revisions: defineRoute({
    method: "GET",
    path: `${ONE}/revisions`,
    summary: "Revisions of an entry",
    params: EntryParamsSchema,
    query: PaginationQuerySchema,
    response: json(pageSchema(RevisionResponseSchema)),
  }),
  restoreRevision: defineRoute({
    method: "POST",
    path: `${ONE}/revisions/:revisionId/restore`,
    summary: "Put the values of a revision back, as a new change",
    params: RevisionParamsSchema,
    response: json(EntryResponseSchema),
  }),
  templateReads: defineRoute({
    method: "GET",
    path: `${ONE}/template-reads`,
    summary:
      "What the template of an entry's page reads besides it, and whether it shows its text; needs permission to edit the entry",
    internal: true,
    params: EntryParamsSchema,
    response: json(TemplateReadsResponseSchema),
  }),
  templates: defineRoute({
    method: "GET",
    path: "/api/collections/:collection/templates",
    summary: "The named templates the active theme offers for a collection's entries",
    params: CollectionParamsSchema,
    response: json(NamedTemplatesResponseSchema),
  }),
};
