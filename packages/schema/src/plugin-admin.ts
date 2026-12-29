// A plugin's admin code (ADR 0037): precompiled ES modules of its package,
// declared in `plugin.json` so the core serves them and the admin knows where
// they go, without running anything. Needs `admin:ui`.
import { z } from "zod";
import { BlockNameSchema } from "./block.ts";
import { CapabilitySchema } from "./capability.ts";
import { CollectionSlugSchema } from "./collection.ts";
import { PackagePathSchema, ThemeLabelSchema } from "./theme.ts";

/**
 * What a plugin's admin modules may import by name: the admin's one copy of
 * each, through its import map. Tiptap joins with an ADR when an extension
 * point needs it.
 */
export const ADMIN_SHARED_MODULES = [
  "react",
  "react/jsx-runtime",
  "react-dom",
  "@coreleaf/admin-ui",
] as const;

/** A module of the package: `./admin/members.js`. */
export const AdminModulePathSchema = PackagePathSchema.refine((path) => /\.m?js$/.test(path), {
  message: "An admin module is a .js or .mjs file",
});

/** Where a slot shows: the entry editor's sidebar, the dashboard, the plugin's settings. */
export const ADMIN_SLOTS = ["entry.sidebar", "dashboard", "plugin.settings"] as const;
export type AdminSlot = (typeof ADMIN_SLOTS)[number];

/** A page of the admin, at `/admin/plugins/<package name>/<name>`. */
export const AdminPageSchema = z.strictObject({
  name: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,39}$/, "Use lowercase letters, digits and hyphens, e.g. members"),
  /** Its link in the sidebar, with its translations. */
  label: ThemeLabelSchema,
  /** Who sees it: the link and the page need this capability. */
  capability: CapabilitySchema,
  module: AdminModulePathSchema,
});
export type AdminPage = z.infer<typeof AdminPageSchema>;

export const AdminSlotSchema = z.strictObject({
  slot: z.enum(ADMIN_SLOTS),
  module: AdminModulePathSchema,
  /** `entry.sidebar` only: the collections whose entries show it; all when missing. */
  collections: z.array(CollectionSlugSchema).min(1).max(64).optional(),
});
export type AdminSlotDeclaration = z.infer<typeof AdminSlotSchema>;

export const PluginAdminSchema = z
  .strictObject({
    pages: z.array(AdminPageSchema).max(32).default([]),
    slots: z.array(AdminSlotSchema).max(32).default([]),
    /** A block's edit component, by its name in `blocks`; the generic form otherwise. */
    blockEditors: z.record(z.string(), AdminModulePathSchema).default({}),
    /** The other modules the declared ones import (chunks); nothing else may be imported. */
    files: z.array(AdminModulePathSchema).max(256).default([]),
  })
  .superRefine((admin, ctx) => {
    const names = new Set<string>();
    admin.pages.forEach((page, index) => {
      if (names.has(page.name)) {
        ctx.addIssue({ code: "custom", path: ["pages", index, "name"], message: "Listed twice" });
      }
      names.add(page.name);
    });
    admin.slots.forEach((slot, index) => {
      if (slot.collections !== undefined && slot.slot !== "entry.sidebar") {
        ctx.addIssue({
          code: "custom",
          path: ["slots", index, "collections"],
          message: "Only an entry.sidebar slot shows for some collections",
        });
      }
    });
    for (const name of Object.keys(admin.blockEditors)) {
      for (const issue of BlockNameSchema.safeParse(name).error?.issues ?? []) {
        ctx.addIssue({ code: "custom", path: ["blockEditors", name], message: issue.message });
      }
    }
  });
export type PluginAdmin = z.infer<typeof PluginAdminSchema>;

/** Every module of a plugin's admin code, each once, in the manifest's order. */
export function adminModulePaths(admin: PluginAdmin): string[] {
  return [
    ...new Set([
      ...admin.pages.map((page) => page.module),
      ...admin.slots.map((slot) => slot.module),
      ...Object.values(admin.blockEditors),
      ...admin.files,
    ]),
  ];
}
