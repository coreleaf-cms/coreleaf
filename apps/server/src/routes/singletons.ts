import type { SchemaRegistry, SingletonsService } from "@coreleaf/core";
import { singletonToSchema, UpdateSingletonInputSchema } from "@coreleaf/schema";
import { api, SingletonResponseSchema } from "@coreleaf/sdk";
import type { RouteRegistry, RouteVariant } from "../http/registry.ts";

function singletonVariants(schemas: SchemaRegistry, withBody: boolean): RouteVariant[] {
  return schemas.singletons.list().map(({ singleton }) => {
    const values = singletonToSchema(singleton, { mode: "draft" });
    return {
      path: `/api/singletons/${singleton.slug}`,
      response: SingletonResponseSchema.extend({ values }),
      ...(withBody && { body: UpdateSingletonInputSchema.extend({ values: values.partial() }) }),
    };
  });
}

/** The data of each singleton (ADR 0017). */
export function singletonRoutes(routes: RouteRegistry, singletons: SingletonsService): void {
  routes.implement(api.singletons.get, {
    access: "public",
    variants: (schemas) => singletonVariants(schemas, false),
    handler: ({ params, query, actor }) =>
      singletons.get(params.slug, { actor, locale: query.locale }),
  });

  routes.implement(api.singletons.update, {
    access: "session",
    variants: (schemas) => singletonVariants(schemas, true),
    handler: ({ params, body, actor }) => singletons.update(params.slug, body, { actor }),
  });
}
