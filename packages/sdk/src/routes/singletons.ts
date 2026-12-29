import { UpdateSingletonInputSchema } from "@coreleaf/schema";
import { z } from "zod";
import { SlugParamsSchema, ValuesSchema } from "../common.ts";
import { defineRoute, json } from "../route.ts";

/** The data of a singleton; `values` is typed per singleton by `singletonToSchema()`. */
export const SingletonResponseSchema = z.strictObject({
  slug: z.string(),
  locale: z.string(),
  values: ValuesSchema,
  /** The locale has stored data; without it, `values` holds the field defaults. */
  exists: z.boolean(),
  /** The values do not pass the singleton's current rules (ADR 0007). */
  invalid: z.boolean(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export type SingletonResponse = z.infer<typeof SingletonResponseSchema>;

/** The data of each singleton (ADR 0017). */
export const singletons = {
  get: defineRoute({
    method: "GET",
    path: "/api/singletons/:slug",
    summary: "The data of a singleton in a locale (?locale=, default: the site's)",
    params: SlugParamsSchema,
    query: z.object({ locale: z.string().optional() }),
    response: json(SingletonResponseSchema),
  }),
  update: defineRoute({
    method: "PUT",
    path: "/api/singletons/:slug",
    summary: "Change the data of a singleton in a locale",
    params: SlugParamsSchema,
    body: UpdateSingletonInputSchema,
    response: json(SingletonResponseSchema),
  }),
};
