// Reads across collections, for an overview of the content: how many entries
// each collection has by status, and the ones edited last (the admin's
// dashboard, R-4; ADR 0051). Their own module, kept out of `api`: the admin
// loads it when the dashboard asks, so its schemas are not in the boot.
import { CollectionSlugSchema, EntryResponseSchema, EntryStatusSchema } from "@coreleaf/schema";
import { z } from "zod";
import { defineRoute, json } from "../route.ts";

/** How many live entries a collection has in a status, as the reader may see them. */
export const EntryCountSchema = z.strictObject({
  collection: CollectionSlugSchema,
  status: EntryStatusSchema,
  count: z.number().int().min(0),
});

export type EntryCount = z.infer<typeof EntryCountSchema>;

export const EntryCountsResponseSchema = z.strictObject({ items: z.array(EntryCountSchema) });

export type EntryCountsResponse = z.infer<typeof EntryCountsResponseSchema>;

export const RecentEntriesQuerySchema = z.object({
  /** How many: 10 by default, 50 at most. */
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const RecentEntriesResponseSchema = z.strictObject({
  items: z.array(z.strictObject({ collection: CollectionSlugSchema, entry: EntryResponseSchema })),
});

export type RecentEntriesResponse = z.infer<typeof RecentEntriesResponseSchema>;

export const entryCounts = defineRoute({
  method: "GET",
  path: "/api/entries/counts",
  summary:
    "Live entries by collection and status, across the collections the user reaches, as the user may see them",
  response: json(EntryCountsResponseSchema),
});

export const recentEntries = defineRoute({
  method: "GET",
  path: "/api/entries/recent",
  summary:
    "The live entries edited last across collections, newest first, as the user may see them",
  query: RecentEntriesQuerySchema,
  response: json(RecentEntriesResponseSchema),
});

/** The reads across collections, kept out of `api`. */
export const overviewApi = { counts: entryCounts, recent: recentEntries };
