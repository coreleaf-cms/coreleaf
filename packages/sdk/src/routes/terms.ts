import {
  CollectionSlugSchema,
  CreateTermInputSchema,
  UpdateTermInputSchema,
} from "@coreleaf/schema";
import { z } from "zod";
import { ConfirmQuerySchema, PaginationQuerySchema, pageSchema } from "../common.ts";
import { defineRoute, EMPTY, json } from "../route.ts";

export const TaxonomyParamsSchema = z.object({ taxonomy: CollectionSlugSchema });
export const TermParamsSchema = TaxonomyParamsSchema.extend({ id: z.string().min(1) });

export const TermResponseSchema = z.strictObject({
  id: z.string(),
  taxonomy: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  parent: z.string().nullable(),
  position: z.number().int().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type TermResponse = z.infer<typeof TermResponseSchema>;

export const TermUsageSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      kind: z.enum(["collection", "singleton"]),
      slug: z.string(),
      field: z.string(),
      count: z.number().int(),
    }),
  ),
  entries: z.number().int(),
  /** Menus whose items point to the term: deleting it deletes them. */
  menus: z.array(z.strictObject({ menuId: z.string(), name: z.string(), items: z.number().int() })),
});

export const TermListQuerySchema = PaginationQuerySchema.extend({
  /** A term id, or `none` for top-level terms. */
  parent: z.string().optional(),
});

const BASE = "/api/taxonomies/:taxonomy/terms";
const ONE = `${BASE}/:id`;

/** Terms of each taxonomy (ADR 0013, ADR 0017). */
export const terms = {
  list: defineRoute({
    method: "GET",
    path: BASE,
    summary: "List the terms of a taxonomy",
    params: TaxonomyParamsSchema,
    query: TermListQuerySchema,
    response: json(pageSchema(TermResponseSchema)),
  }),
  create: defineRoute({
    method: "POST",
    path: BASE,
    summary: "Create a term",
    params: TaxonomyParamsSchema,
    body: CreateTermInputSchema,
    response: json(TermResponseSchema, 201),
  }),
  get: defineRoute({
    method: "GET",
    path: ONE,
    summary: "Get a term",
    params: TermParamsSchema,
    response: json(TermResponseSchema),
  }),
  update: defineRoute({
    method: "PATCH",
    path: ONE,
    summary: "Change a term",
    params: TermParamsSchema,
    body: UpdateTermInputSchema,
    response: json(TermResponseSchema),
  }),
  usage: defineRoute({
    method: "GET",
    path: `${ONE}/usage`,
    summary: "What deleting a term would change",
    params: TermParamsSchema,
    response: json(TermUsageSchema),
  }),
  delete: defineRoute({
    method: "DELETE",
    path: ONE,
    summary: "Delete a term; a term in use needs ?confirm=true",
    params: TermParamsSchema,
    query: ConfirmQuerySchema,
    response: EMPTY,
  }),
};
