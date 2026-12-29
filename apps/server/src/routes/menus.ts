import type { Menu, MenusService } from "@coreleaf/core";
import { api, type MenuLocationsResponse, type MenuResponse } from "@coreleaf/sdk";
import type { SystemState } from "../app.ts";
import { ConfirmationRequiredError } from "../http/errors.ts";
import type { RouteRegistry } from "../http/registry.ts";

export interface MenuRoutesContext {
  menus: MenusService;
  system: SystemState;
}

const toResponse = (menu: Menu): MenuResponse => menu;

/** Menus and their locations (ADR 0031): every route needs `menus:manage`. */
export function menuRoutes(routes: RouteRegistry, context: MenuRoutesContext): void {
  const { menus, system } = context;
  const access = { capability: "menus:manage" } as const;

  async function locationsView(actor: Parameters<MenusService["locations"]>[0]["actor"]) {
    const declared = system.themes.active()?.manifest.menuLocations ?? {};
    return {
      declared: Object.entries(declared).map(([name, label]) => ({ name, ...label })),
      assignments: await menus.locations({ actor }),
    } satisfies MenuLocationsResponse;
  }

  routes.implement(api.menus.list, {
    access,
    handler: async ({ actor }) => ({ menus: await menus.list({ actor }) }),
  });

  routes.implement(api.menus.create, {
    access,
    handler: async ({ body, actor }) => toResponse(await menus.create(body, { actor })),
  });

  routes.implement(api.menus.get, {
    access,
    handler: async ({ params, actor }) => toResponse(await menus.get(params.id, { actor })),
  });

  routes.implement(api.menus.update, {
    access,
    async handler({ params, body, actor }) {
      const { menu, keys } = await menus.update(params.id, body, { actor });
      return { menu: toResponse(menu), keys };
    },
  });

  routes.implement(api.menus.delete, {
    access,
    async handler({ params, query, actor }) {
      const result = await menus.delete(params.id, { actor, confirm: query.confirm });
      if (result.status === "needsConfirmation") {
        throw new ConfirmationRequiredError(
          `The menu fills ${result.locations.join(", ")}; send ?confirm=true to delete it and leave them empty`,
          { locations: result.locations },
        );
      }
      return undefined;
    },
  });

  routes.implement(api.menuLocations.list, {
    access,
    handler: ({ actor }) => locationsView(actor),
  });

  routes.implement(api.menuLocations.update, {
    access,
    input: { rest: ["body", "assignments"] },
    async handler({ body, actor }) {
      await menus.setLocations(body.assignments, { actor });
      return locationsView(actor);
    },
  });
}
