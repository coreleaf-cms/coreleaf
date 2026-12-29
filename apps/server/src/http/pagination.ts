import type { PaginationQuery } from "@coreleaf/sdk";

/** One page of a list, in the shape of `pageSchema()` from `@coreleaf/sdk`. */
export function pageOf<T>(
  result: { items: T[]; total: number },
  query: PaginationQuery,
): { items: T[]; total: number; limit: number; offset: number } {
  return { items: result.items, total: result.total, limit: query.limit, offset: query.offset };
}
