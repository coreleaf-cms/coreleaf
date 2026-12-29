// Menus (ADR 0031): their own model, outside entries. These are the inputs of
// the menus service; `@coreleaf/sdk` builds its requests from them.
import { z } from "zod";
import { CollectionSlugSchema } from "./collection.ts";
import { isSafeHref } from "./link.ts";

/** The limits of a menu: they protect the site even from someone allowed to edit it. */
export const MENU_LIMITS = {
  /** Items in one menu, nested ones included. */
  items: 200,
  /** Characters of a menu's name and of an item's label. */
  label: 120,
  /** Characters of a custom URL. */
  url: 2048,
} as const;

/** The name a menu has in the admin: "Main menu", "Footer". */
export const MenuNameSchema = z.string().trim().min(1).max(MENU_LIMITS.label);

/** An item's label; empty takes the title or name of what it points to. */
export const MenuItemLabelSchema = z.string().trim().max(MENU_LIMITS.label);

/** A custom URL: the rule of links in rich text (ADR 0022), so `javascript:` is refused. */
export const MenuUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(MENU_LIMITS.url)
  .refine(isSafeHref, { message: "Unsafe or unsupported link", params: { code: "invalid_link" } });

export const MENU_ITEM_KINDS = ["entry", "term", "archive", "url"] as const;
export type MenuItemKind = (typeof MENU_ITEM_KINDS)[number];

/** What an item points to: an entry, a term, a collection's archive or a custom URL. */
export const MenuTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("entry"), entryId: z.string().min(1) }),
  z.strictObject({ kind: z.literal("term"), termId: z.string().min(1) }),
  z.strictObject({ kind: z.literal("archive"), collection: CollectionSlugSchema }),
  z.strictObject({ kind: z.literal("url"), url: MenuUrlSchema }),
]);

export type MenuTarget = z.output<typeof MenuTargetSchema>;

/**
 * One item of a menu being saved. An item already in the menu keeps its
 * `id`; a new one has a `key` the client chose, and the server gives it an
 * id. `parent` names another item of the same list by its id or key; the
 * order of the list is the order of the menu.
 */
export const MenuItemInputSchema = z
  .strictObject({
    id: z.string().min(1).optional(),
    key: z.string().min(1).max(64).optional(),
    parent: z.string().min(1).nullable().default(null),
    label: MenuItemLabelSchema.default(""),
    target: MenuTargetSchema,
  })
  .superRefine((item, ctx) => {
    if ((item.id === undefined) === (item.key === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: [item.id === undefined ? "key" : "id"],
        message: "Give an item its id when it is in the menu, or a key when it is new; not both",
      });
    }
    if (item.target.kind === "url" && item.label === "") {
      ctx.addIssue({
        code: "custom",
        path: ["label"],
        message: "An item with a custom URL needs a label",
        params: { code: "required" },
      });
    }
  });

export type MenuItemInput = z.input<typeof MenuItemInputSchema>;

/**
 * The items of a menu, in order: at most `MENU_LIMITS.items`, each id or key
 * once, and one level of nesting, so a parent is a top-level item of the
 * same list.
 */
export const MenuItemsInputSchema = z
  .array(MenuItemInputSchema)
  .max(MENU_LIMITS.items)
  .superRefine((items, ctx) => {
    const refOf = (item: (typeof items)[number]) => item.id ?? item.key ?? "";
    const byRef = new Map<string, (typeof items)[number]>();
    items.forEach((item, i) => {
      const ref = refOf(item);
      if (byRef.has(ref)) {
        ctx.addIssue({
          code: "custom",
          path: [i, item.id === undefined ? "key" : "id"],
          message: `"${ref}" is in the list twice`,
          params: { code: "duplicate" },
        });
      }
      byRef.set(ref, item);
    });
    items.forEach((item, i) => {
      if (item.parent === null) return;
      const parent = byRef.get(item.parent);
      if (parent === undefined) {
        ctx.addIssue({
          code: "custom",
          path: [i, "parent"],
          message: `The parent "${item.parent}" is not an item of this list`,
          params: { code: "not_found" },
        });
      } else if (parent === item || parent.parent !== null) {
        ctx.addIssue({
          code: "custom",
          path: [i, "parent"],
          message: "Menus nest one level: a parent must be a top-level item",
          params: { code: "menu_too_deep" },
        });
      }
    });
  });

/** Input to create a menu. */
export const CreateMenuInputSchema = z.strictObject({
  name: MenuNameSchema,
  items: MenuItemsInputSchema.default([]),
});

export type CreateMenuInput = z.input<typeof CreateMenuInputSchema>;

/** Input to save a menu: its name and every item, replacing the stored ones (ADR 0031). */
export const UpdateMenuInputSchema = z.strictObject({
  name: MenuNameSchema,
  items: MenuItemsInputSchema,
  /** The version the editor started from: a menu changed since is a conflict (ADR 0008). */
  expectedVersion: z.int().positive(),
});

export type UpdateMenuInput = z.input<typeof UpdateMenuInputSchema>;
