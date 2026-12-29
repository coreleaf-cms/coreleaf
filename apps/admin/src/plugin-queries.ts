import { pluginsApi } from "@coreleaf/sdk";
import { queryOptions } from "@tanstack/react-query";
import { cms } from "./client.ts";

/**
 * Plugins (ADR 0033), `plugins:manage`. Apart from queries.ts so only the
 * screens that manage plugins load their contracts: the initial chunk keeps
 * its budget.
 */
export const pluginsQuery = queryOptions({
  queryKey: ["plugins"],
  queryFn: () => cms.request(pluginsApi.list),
});
