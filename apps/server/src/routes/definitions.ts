import {
  type ChangeOptions,
  type DefinitionRegistry,
  type DefinitionSource,
  MigrationError,
  type SchemaRegistry,
} from "@coreleaf/core";
import { api, type DefinitionRoutes } from "@coreleaf/sdk";
import type { z } from "zod";
import { pageOf } from "../http/pagination.ts";
import type { RouteRegistry } from "../http/registry.ts";

/** Results the registry returns; anything that is not applied becomes an error. */
type ChangeResult = (
  | { status: "unchanged" }
  | { status: "applied" }
  | { status: "planned" }
  | { status: "planChanged" }
  | { status: "needsConfirmation" }
  | { status: "notApplicable"; preview?: { problems?: string[] } }
) & { planHash: string };

interface Kind<S extends z.ZodType, Registered, Input> {
  /** `collection`, `singleton` or `taxonomy`. */
  name: "collection" | "singleton" | "taxonomy";
  contracts: DefinitionRoutes<S>;
  registry(schemas: SchemaRegistry): DefinitionRegistry<Registered, Input, ChangeResult>;
  definitionOf(registered: Registered): unknown;
  sourceOf(registered: Registered): DefinitionSource;
  ownerOf(registered: Registered): string | null;
  slugOf(registered: Registered): string;
}

/** Turns a dry run that was not applied into the API error that carries it (ADR 0017). */
function settle(result: ChangeResult, what: string): "applied" | "unchanged" | "planned" {
  if (result.status === "planChanged") {
    throw new MigrationError(
      `The plan of ${what} changed since its dry run; check the new plan in details and apply it with its planHash`,
      "plan_changed",
      result,
    );
  }
  if (result.status === "needsConfirmation") {
    throw new MigrationError(
      `The change to ${what} removes or rewrites data; check the dry run in details and send confirm: true to apply it`,
      "migration_needs_confirmation",
      result,
    );
  }
  if (result.status === "notApplicable") {
    const problems = result.preview?.problems ?? [];
    throw new MigrationError(
      `The change to ${what} cannot be applied${problems.length > 0 ? `: ${problems.join("; ")}` : ""}`,
      "migration_not_applicable",
      result,
    );
  }
  return result.status;
}

/** The plan parameters of a change (D1 of phase 2 task 9). */
const planOf = (query: { dryRun: boolean; expectedPlanHash?: string | undefined }) => ({
  dryRun: query.dryRun,
  expectedPlanHash: query.expectedPlanHash,
});

function definitionRoutesOf<S extends z.ZodType, Registered, Input>(
  routes: RouteRegistry,
  schemas: SchemaRegistry,
  kind: Kind<S, Registered, Input>,
): void {
  const registry = kind.registry(schemas);
  const { contracts } = kind;
  // The response schemas type `definition` as the kind's output; the registry
  // returns the stored definition, which the responses are checked against.
  const describe = (registered: Registered) => ({
    definition: kind.definitionOf(registered) as z.output<S>,
    source: kind.sourceOf(registered),
    owner: kind.ownerOf(registered),
    served: schemas.isServed(kind.name, kind.slugOf(registered)),
  });
  const changed = (
    slug: string,
    status: "applied" | "unchanged" | "planned",
    result: ChangeResult,
  ) => {
    const registered = registry.get(slug);
    return {
      status,
      planHash: result.planHash,
      definition: registered === undefined ? null : kind.definitionOf(registered),
      result,
    };
  };
  const manage = { capability: "collections:manage" } as const;

  routes.implement(contracts.list, {
    access: "session",
    handler({ query }) {
      const all = registry.list().map(describe);
      return pageOf(
        { items: all.slice(query.offset, query.offset + query.limit), total: all.length },
        query,
      );
    },
  });

  routes.implement(contracts.get, {
    access: "session",
    handler: ({ params }) => describe(registry.require(params.slug)),
  });

  routes.implement(contracts.create, {
    access: manage,
    async handler({ body, query, actor }) {
      const input = body as Input;
      const result = await registry.create(input, { actor, ...planOf(query) });
      const slug = (input as { slug: string }).slug;
      return changed(slug, settle(result, `${kind.name} "${slug}"`), result);
    },
  });

  routes.implement(contracts.update, {
    access: manage,
    // The registry checks the definition on its own.
    input: {
      keys: { renames: ["body", "renames"], optionChanges: ["body", "optionChanges"] },
      rest: ["body", "definition"],
    },
    async handler({ params, query, body, actor }) {
      const options: ChangeOptions = {
        actor,
        ...planOf(query),
        renames: body.renames,
        optionChanges: body.optionChanges,
        confirm: body.confirm,
      };
      const result = await registry.update(
        params.slug,
        (body as { definition: unknown }).definition as Input,
        options,
      );
      return changed(params.slug, settle(result, `${kind.name} "${params.slug}"`), result);
    },
  });

  routes.implement(contracts.remove, {
    access: manage,
    async handler({ params, query, actor }) {
      const result = await registry.remove(params.slug, {
        actor,
        confirm: query.confirm,
        ...planOf(query),
      });
      return changed(params.slug, settle(result, `${kind.name} "${params.slug}"`), result);
    },
  });
}

/** Definitions of collections, singletons and taxonomies (ADR 0017). */
export function definitionRoutes(routes: RouteRegistry, schemas: SchemaRegistry): void {
  definitionRoutesOf(routes, schemas, {
    name: "collection",
    contracts: api.schema.collections,
    registry: (s) => s.collections,
    definitionOf: (r) => r.collection,
    slugOf: (r) => r.collection.slug,
    sourceOf: (r) => r.source,
    ownerOf: (r) => r.owner ?? null,
  });
  definitionRoutesOf(routes, schemas, {
    name: "singleton",
    contracts: api.schema.singletons,
    registry: (s) => s.singletons,
    definitionOf: (r) => r.singleton,
    slugOf: (r) => r.singleton.slug,
    sourceOf: (r) => r.source,
    ownerOf: (r) => r.owner ?? null,
  });
  definitionRoutesOf(routes, schemas, {
    name: "taxonomy",
    contracts: api.schema.taxonomies,
    registry: (s) => s.taxonomies,
    definitionOf: (r) => r.taxonomy,
    slugOf: (r) => r.taxonomy.slug,
    sourceOf: (r) => r.source,
    ownerOf: (r) => r.owner ?? null,
  });
}
