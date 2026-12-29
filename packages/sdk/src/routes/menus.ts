import {
  CreateMenuInputSchema,
  MenuLocationNameSchema,
  MenuTargetSchema,
  UpdateMenuInputSchema,
} from "@coreleaf/schema";
import { z } from "zod";
import { ConfirmQuerySchema } from "../common.ts";
import { defineRoute, EMPTY, json } from "../route.ts";
import { ThemeLabelViewSchema } from "./entries.ts";

/**
 * Menus and their locations (ADR 0031). Every route needs `menus:manage`.
 * A menu is saved whole, with its version (ADR 0008).
 */

export const MenuParamsSchema = z.object({ id: z.string().min(1) });

/** Why an item does not show on the site. */
export const MENU_ITEM_HIDDEN_REASONS = [
  "unpublished",
  "trashed",
  "noRoute",
  "noArchive",
  "collectionMissing",
  "pluginInactive",
  "parentHidden",
] as const;

/** An item of a menu as the site shows it: only the visible ones, nested one level. */
export const PublicMenuItemSchema = z.strictObject({
  label: z.string(),
  url: z.string(),
  get children(): z.ZodArray<typeof PublicMenuItemSchema> {
    return z.array(PublicMenuItemSchema);
  },
});
export type PublicMenuItem = z.infer<typeof PublicMenuItemSchema>;

/** A menu as templates receive it (`q.menu(location)`): what shows, never why the rest does not. */
export const PublicMenuSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  items: z.array(PublicMenuItemSchema),
});
export type PublicMenu = z.infer<typeof PublicMenuSchema>;

export const MenuItemResponseSchema = z.strictObject({
  id: z.string(),
  parent: z.string().nullable(),
  /** As stored: empty shows `title`. */
  label: z.string(),
  target: MenuTargetSchema,
  /** The current title or name of the target; `null` for a custom URL. */
  title: z.string().nullable(),
  /** The URL the site links to; `null` while hidden. */
  url: z.string().nullable(),
  hidden: z.enum(MENU_ITEM_HIDDEN_REASONS).nullable(),
});

export type MenuItemResponse = z.infer<typeof MenuItemResponseSchema>;

const MenuFieldsSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  locale: z.string(),
  version: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Locations the menu fills, those the active theme does not declare included. */
  locations: z.array(z.string()),
});

export const MenuResponseSchema = MenuFieldsSchema.extend({
  items: z.array(MenuItemResponseSchema),
});

export type MenuResponse = z.infer<typeof MenuResponseSchema>;

export const MenuSummarySchema = MenuFieldsSchema.extend({ items: z.number().int() });

export const MenusResponseSchema = z.strictObject({ menus: z.array(MenuSummarySchema) });

export type MenusResponse = z.infer<typeof MenusResponseSchema>;

export const UpdateMenuResponseSchema = z.strictObject({
  menu: MenuResponseSchema,
  /** The id each new item's key became. */
  keys: z.record(z.string(), z.string()),
});

export type UpdateMenuResponse = z.infer<typeof UpdateMenuResponseSchema>;

/** The details of the 409 `conflict` of deleting a menu that fills locations. */
export const DeleteMenuDetailsSchema = z.strictObject({ locations: z.array(z.string()) });

export const MenuLocationsResponseSchema = z.strictObject({
  /** The locations the active theme declares, in its order. */
  declared: z.array(z.strictObject({ name: z.string(), ...ThemeLabelViewSchema.shape })),
  /** Every assignment, those to locations the active theme does not declare included. */
  assignments: z.array(z.strictObject({ location: z.string(), menuId: z.string() })),
});

export type MenuLocationsResponse = z.infer<typeof MenuLocationsResponseSchema>;

export const UpdateMenuLocationsBodySchema = z.strictObject({
  /** A menu id per location, or `null` to leave it empty; locations not named keep theirs. */
  assignments: z.record(MenuLocationNameSchema, z.string().min(1).nullable()),
});

const ONE = "/api/menus/:id";

export const menus = {
  list: defineRoute({
    method: "GET",
    path: "/api/menus",
    summary: "List the menus",
    response: json(MenusResponseSchema),
  }),
  create: defineRoute({
    method: "POST",
    path: "/api/menus",
    summary: "Create a menu",
    body: CreateMenuInputSchema,
    response: json(MenuResponseSchema, 201),
  }),
  get: defineRoute({
    method: "GET",
    path: ONE,
    summary: "Get a menu with its items",
    params: MenuParamsSchema,
    response: json(MenuResponseSchema),
  }),
  update: defineRoute({
    method: "PUT",
    path: ONE,
    summary: "Save a menu whole: its name and every item",
    params: MenuParamsSchema,
    body: UpdateMenuInputSchema,
    response: json(UpdateMenuResponseSchema),
  }),
  delete: defineRoute({
    method: "DELETE",
    path: ONE,
    summary: "Delete a menu; one that fills locations needs ?confirm=true",
    params: MenuParamsSchema,
    query: ConfirmQuerySchema,
    response: EMPTY,
  }),
};

export const menuLocations = {
  list: defineRoute({
    method: "GET",
    path: "/api/menu-locations",
    summary: "The active theme's menu locations and the menu assigned to each",
    response: json(MenuLocationsResponseSchema),
  }),
  update: defineRoute({
    method: "PUT",
    path: "/api/menu-locations",
    summary: "Assign menus to locations",
    body: UpdateMenuLocationsBodySchema,
    response: json(MenuLocationsResponseSchema),
  }),
};
