import { pluginsApi } from "@coreleaf/sdk";
import { queryOptions } from "@tanstack/react-query";
import { cms } from "../client.ts";

/** The running plugins' admin code (ADR 0037): loaded lazily, never with the boot. */
export const pluginAdminQuery = queryOptions({
  queryKey: ["plugins", "admin"],
  queryFn: () => cms.request(pluginsApi.admin),
  staleTime: 60_000,
});
