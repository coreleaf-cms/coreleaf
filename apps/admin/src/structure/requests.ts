import { api, type DefinitionChangeResponse } from "@coreleaf/sdk";
import { cms } from "../client.ts";
import type { DefinitionKind } from "../queries.ts";

/**
 * The definition routes of the Structure editor, one kind at a time: each
 * kind has its own contracts, so the calls are made per kind. Bodies are
 * validated by the server; the editor validates them first with the same
 * schemas.
 */

type Definition = Record<string, unknown>;

export interface Described {
  definition: Definition;
  source: "code" | "runtime" | "plugin";
  /** The plugin it belongs to, when `source` is `plugin` (ADR 0044). */
  owner: string | null;
  served: boolean;
}

export interface PlanQuery {
  dryRun?: "true";
  expectedPlanHash?: string;
}

export interface UpdateBody {
  definition: Definition;
  renames?: { from: string; to: string }[];
  optionChanges?: { field: string; from: string; to: string | null }[];
  confirm?: boolean;
}

export async function getDefinition(kind: DefinitionKind, slug: string): Promise<Described> {
  const params = { slug };
  switch (kind) {
    case "collections":
      return await cms.request(api.schema.collections.get, { params });
    case "singletons":
      return await cms.request(api.schema.singletons.get, { params });
    case "taxonomies":
      return await cms.request(api.schema.taxonomies.get, { params });
  }
}

export async function createDefinition(
  kind: DefinitionKind,
  definition: Definition,
  query: PlanQuery,
): Promise<DefinitionChangeResponse> {
  const body = definition as never;
  switch (kind) {
    case "collections":
      return await cms.request(api.schema.collections.create, { query, body });
    case "singletons":
      return await cms.request(api.schema.singletons.create, { query, body });
    case "taxonomies":
      return await cms.request(api.schema.taxonomies.create, { query, body });
  }
}

export async function updateDefinition(
  kind: DefinitionKind,
  slug: string,
  update: UpdateBody,
  query: PlanQuery,
): Promise<DefinitionChangeResponse> {
  const params = { slug };
  const body = update as never;
  switch (kind) {
    case "collections":
      return await cms.request(api.schema.collections.update, { params, query, body });
    case "singletons":
      return await cms.request(api.schema.singletons.update, { params, query, body });
    case "taxonomies":
      return await cms.request(api.schema.taxonomies.update, { params, query, body });
  }
}

export async function removeDefinition(
  kind: DefinitionKind,
  slug: string,
  query: PlanQuery & { confirm?: "true" },
): Promise<DefinitionChangeResponse> {
  const params = { slug };
  switch (kind) {
    case "collections":
      return await cms.request(api.schema.collections.remove, { params, query });
    case "singletons":
      return await cms.request(api.schema.singletons.remove, { params, query });
    case "taxonomies":
      return await cms.request(api.schema.taxonomies.remove, { params, query });
  }
}
