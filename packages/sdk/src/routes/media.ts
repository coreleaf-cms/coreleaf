import { EntryStatusSchema, MediaResponseSchema } from "@coreleaf/schema";
import { z } from "zod";
import { IdParamsSchema, PaginationQuerySchema, pageSchema } from "../common.ts";
import { defineRoute, EMPTY, json } from "../route.ts";

// The media response contract lives in @coreleaf/schema (phase 4 task 3).
export { type MediaResponse, MediaResponseSchema } from "@coreleaf/schema";

export const UploadQuerySchema = z.object({
  /** The name on the uploader's device; the server sanitizes it for the storage key. */
  filename: z.string().min(1).max(1024),
  alt: z.string().optional(),
});

export const MediaListQuerySchema = PaginationQuerySchema.extend({
  /** Exact types (`image/png`) or families (`image/`), separated by commas. */
  mime: z.string().min(1).optional(),
  createdBy: z.string().optional(),
  /** Part of the file name, ignoring case and accents. */
  q: z.string().max(200).optional(),
});

/**
 * `details` of the `conflict` of deleting media in use (ADR 0015): where it is
 * used, for the admin to link each place.
 */
export const MediaInUseDetailsSchema = z.strictObject({
  references: z.strictObject({
    entries: z.array(
      z.strictObject({
        id: z.string(),
        collection: z.string(),
        /** The entry's name: its `slugSource` field, or its slug; `null` when the user cannot see it. */
        title: z.string().nullable(),
        status: EntryStatusSchema.nullable(),
        trashed: z.boolean(),
      }),
    ),
    singletons: z.array(z.string()),
    /** The keys of the settings that hold it: `site.logo`, `theme.settings.<theme>.<name>`. */
    settings: z.array(z.string()),
  }),
});
export type MediaInUseDetails = z.infer<typeof MediaInUseDetailsSchema>;

/** The media library (ADR 0015, ADR 0017). The files themselves are served under `/media/`. */
export const media = {
  list: defineRoute({
    method: "GET",
    path: "/api/media",
    summary: "List the media library, newest first",
    query: MediaListQuerySchema,
    response: json(pageSchema(MediaResponseSchema)),
  }),
  upload: defineRoute({
    method: "POST",
    path: "/api/media",
    summary: "Upload a file: the raw bytes as the body, its type as Content-Type, ?filename=",
    query: UploadQuerySchema,
    body: "binary",
    response: json(MediaResponseSchema, 201),
  }),
  get: defineRoute({
    method: "GET",
    path: "/api/media/:id",
    summary: "Get a media item",
    params: IdParamsSchema,
    response: json(MediaResponseSchema),
  }),
  update: defineRoute({
    method: "PATCH",
    path: "/api/media/:id",
    summary: "Change the alternative text of a media item",
    params: IdParamsSchema,
    body: z.strictObject({ alt: z.string().nullable() }),
    response: json(MediaResponseSchema),
  }),
  delete: defineRoute({
    method: "DELETE",
    path: "/api/media/:id",
    summary: "Delete a media item; refused while entries or singletons use it",
    params: IdParamsSchema,
    response: EMPTY,
  }),
};
