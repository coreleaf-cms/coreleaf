import type { TermsService } from "@coreleaf/core";
import { api } from "@coreleaf/sdk";
import { ConfirmationRequiredError } from "../http/errors.ts";
import { pageOf } from "../http/pagination.ts";
import type { RouteRegistry } from "../http/registry.ts";

/** Terms of each taxonomy (ADR 0013, ADR 0017). */
export function termRoutes(routes: RouteRegistry, terms: TermsService): void {
  routes.implement(api.terms.list, {
    access: "public",
    async handler({ params, query, actor }) {
      const { parent, ...page } = query;
      const result = await terms.list(
        params.taxonomy,
        { ...page, ...(parent !== undefined && { parent: parent === "none" ? null : parent }) },
        { actor },
      );
      return pageOf(result, query);
    },
  });

  routes.implement(api.terms.create, {
    access: "session",
    handler: ({ params, body, actor }) => terms.create(params.taxonomy, body, { actor }),
  });

  routes.implement(api.terms.get, {
    access: "public",
    handler: ({ params, actor }) => terms.get(params.taxonomy, params.id, { actor }),
  });

  routes.implement(api.terms.update, {
    access: "session",
    handler: ({ params, body, actor }) => terms.update(params.taxonomy, params.id, body, { actor }),
  });

  routes.implement(api.terms.usage, {
    access: "session",
    handler: ({ params, actor }) => terms.usage(params.taxonomy, params.id, { actor }),
  });

  routes.implement(api.terms.delete, {
    access: "session",
    async handler({ params, query, actor }) {
      const result = await terms.delete(params.taxonomy, params.id, {
        actor,
        confirm: query.confirm,
      });
      if (result.status === "needsConfirmation") {
        throw new ConfirmationRequiredError(
          `The term is used by ${result.usage.entries} entries and ${result.usage.menus.length} menus; send ?confirm=true to delete it`,
          { usage: result.usage },
        );
      }
      return undefined;
    },
  });
}
