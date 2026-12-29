import type { UsersService } from "@coreleaf/core";
import { api } from "@coreleaf/sdk";
import { pageOf } from "../http/pagination.ts";
import type { RouteRegistry } from "../http/registry.ts";

/** User accounts; the service requires `users:manage` (ADR 0014). */
export function userRoutes(routes: RouteRegistry, users: UsersService): void {
  const access = { capability: "users:manage" } as const;

  routes.implement(api.authors, {
    access: { capability: "content:read_private" },
    handler: async ({ query, actor }) => pageOf(await users.authors(query, { actor }), query),
  });

  routes.implement(api.users.list, {
    access,
    handler: async ({ query, actor }) => pageOf(await users.list(query, { actor }), query),
  });

  routes.implement(api.users.create, {
    access,
    handler: ({ body, actor }) => users.create(body, { actor }),
  });

  routes.implement(api.users.get, {
    access,
    handler: ({ params, actor }) => users.get(params.id, { actor }),
  });

  routes.implement(api.users.update, {
    access,
    handler: ({ params, body, actor }) => users.update(params.id, body, { actor }),
  });

  routes.implement(api.users.delete, {
    access,
    handler: ({ params, query, actor }) =>
      users.delete(params.id, { actor, reassignTo: query.reassignTo, dryRun: query.dryRun }),
  });

  routes.implement(api.users.setPassword, {
    access,
    input: { rest: ["body", "password"] },
    async handler({ params, body, actor }) {
      await users.setPassword(params.id, body.password, { actor });
      return undefined;
    },
  });
}
