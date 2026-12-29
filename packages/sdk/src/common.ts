import { CollectionSlugSchema } from "@coreleaf/schema";
import { z } from "zod";

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/**
 * `?limit&offset` of every list. A `limit` above the maximum is refused, not
 * cut down silently (ADR 0017).
 */
export const PaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  offset: z.coerce.number().int().min(0).default(0),
});

export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

/** The response of a list: one page of items and the total. */
export function pageSchema<T extends z.ZodType>(item: T) {
  return z.strictObject({
    items: z.array(item),
    total: z.number().int().min(0),
    limit: z.number().int(),
    offset: z.number().int(),
  });
}

/** A `true`/`false` flag in the query string; absent means `false`. */
export const QueryFlagSchema = z
  .enum(["true", "false"])
  .optional()
  .transform((value) => value === "true");

/** `?confirm=true` on a `DELETE`, which carries no body. */
export const ConfirmQuerySchema = z.object({ confirm: QueryFlagSchema });

// The response contracts live in @coreleaf/schema (phase 4 task 3).
export { type Author, AuthorSchema, ValuesSchema } from "@coreleaf/schema";

export const IdParamsSchema = z.object({ id: z.string().min(1) });

export const SlugParamsSchema = z.object({ slug: CollectionSlugSchema });
