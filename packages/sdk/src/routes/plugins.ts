import { ADMIN_SLOTS, PERMISSIONS, PluginSettingSchema } from "@coreleaf/schema";
import { z } from "zod";
import { defineRoute, json } from "../route.ts";
import { ThemeLabelViewSchema } from "./entries.ts";

/**
 * Settings → Plugins (phase 4 step 1e, ADR 0033). Every route needs
 * `plugins:manage`, an admin's capability. Plugins are named by their
 * package name in the body, since a scoped name holds a `/`.
 */

export const PluginPermissionViewSchema = z.strictObject({
  permission: z.enum(PERMISSIONS),
  /** The collections of `content:*`, the hosts of `http:fetch`, the `directive setting` pairs of `render:csp`; empty for the others. */
  scope: z.array(z.string()),
});

export type PluginPermissionView = z.infer<typeof PluginPermissionViewSchema>;

export const PluginViewSchema = z.strictObject({
  name: z.string(),
  /** How `cms.config.ts` names it, or a bundled plugin's folder; `null` when gone from disk. */
  source: z.string().nullable(),
  bundled: z.boolean(),
  /** Uploaded from the admin (ADR 0044); `source` is then `upload:<name>@<version>`. */
  uploaded: z.boolean(),
  /** On disk. */
  version: z.string().nullable(),
  /** Recorded at install or at the last activation. */
  installedVersion: z.string().nullable(),
  /** Uploaded versions newer than the one in use, newest first (ADR 0044). */
  updates: z.array(z.string()),
  /** The version its last update came from, while it is kept: a rollback returns to it. */
  rollback: z.string().nullable(),
  /** Uploaded versions older than the one in use, newest first. */
  previousVersions: z.array(z.string()),
  /** The copy of its deleted data, offered while it is installed and not running (ADR 0044). */
  restorable: z
    .strictObject({ takenAt: z.string(), version: z.string().nullable(), available: z.boolean() })
    .nullable(),
  status: z.enum(["available", "inactive", "active", "uninstalled"]),
  /** Loaded in this process. */
  running: z.boolean(),
  /**
   * What the admin cannot change (ADR 0045): `required`, a bundled plugin the
   * site needs, never deactivated nor uninstalled; `config`, turned off in
   * `cms.config.ts`, never activated from the admin.
   */
  locked: z.enum(["required", "config"]).nullable(),
  label: ThemeLabelViewSchema.nullable(),
  description: ThemeLabelViewSchema.nullable(),
  /** The icon `plugin.json` names, as written: the admin shows `plug` for one it does not know. */
  icon: z.string().nullable(),
  /** What `plugin.json` declares. */
  permissions: z.array(PluginPermissionViewSchema),
  /** Declared permissions an admin has not approved. */
  unapproved: z.array(z.enum(PERMISSIONS)),
  /** The tables it declares. */
  tables: z.array(z.string()),
  /**
   * Its settings and secrets as `plugin.json` declares them (ADR 0039): their
   * values are in `GET /api/settings`, as `plugin.<name>.<setting>`.
   */
  settings: z.array(PluginSettingSchema),
  secrets: z.array(
    z.strictObject({
      name: z.string(),
      label: z.string(),
      description: z.string().optional(),
      /** The variable it suggests for `{ "$env" }`. */
      env: z.string(),
      /** The plugin makes it itself when it does not exist (ADR 0060). */
      generated: z.boolean(),
    }),
  ),
  /** Translations of their labels, by name, then by locale. */
  settingLabels: z.record(z.string(), z.record(z.string(), z.string())),
  settingDescriptions: z.record(z.string(), z.record(z.string(), z.string())),
  /** Its own capabilities (ADR 0009), held by the admin only: listed while it runs. */
  capabilities: z.array(z.strictObject({ name: z.string(), label: ThemeLabelViewSchema })),
  problem: z.strictObject({ field: z.string(), message: z.string() }).nullable(),
  /** Why it was left deactivated: plain text. */
  failure: z.string().nullable(),
});

export type PluginView = z.infer<typeof PluginViewSchema>;

/** A copy of a plugin's tables, kept before a change or a deletion (ADR 0035, ADR 0044). */
export const PluginSnapshotViewSchema = z.strictObject({
  id: z.string(),
  plugin: z.string(),
  kind: z.enum(["migrate", "restore", "drop"]),
  version: z.string().nullable(),
  takenAt: z.iso.datetime({ offset: true }),
});

export type PluginSnapshotView = z.infer<typeof PluginSnapshotViewSchema>;

export const PluginsResponseSchema = z.strictObject({
  /** `CMS_SAFE_MODE`: only bundled plugins load. */
  safeMode: z.boolean(),
  /** `plugins.allowUploads` of `cms.config.ts`. */
  allowUploads: z.boolean(),
  plugins: z.array(PluginViewSchema),
  snapshots: z.array(PluginSnapshotViewSchema),
});

export type PluginsResponse = z.infer<typeof PluginsResponseSchema>;

/** What an upload kept (ADR 0044). Nothing of the package ran. */
export const UploadPluginResponseSchema = z.strictObject({
  /** `alreadyStored`: the same files were uploaded before under this version. */
  status: z.enum(["stored", "alreadyStored"]),
  plugin: z.string(),
  version: z.string(),
  plugins: PluginsResponseSchema,
});

export type UploadPluginResponse = z.infer<typeof UploadPluginResponseSchema>;

const PluginBodySchema = z.strictObject({ plugin: z.string().min(1).max(214) });

export const ActivatePluginBodySchema = PluginBodySchema.extend({
  /** Confirms the destructive steps of its tables, as the dry run showed them. */
  confirm: z.boolean().optional(),
  /**
   * When running plugins write some of the same keys in the head (ADR 0048):
   * `replace` deactivates them first, `keep` keeps both and this one wins.
   */
  overlap: z.enum(["replace", "keep"]).optional(),
});

/** A step of the dry run of a plugin's tables. */
export const PluginTableStepSchema = z.strictObject({
  op: z.string(),
  table: z.string(),
  /** The declared `table.column`, or the table. */
  field: z.string(),
  destructive: z.boolean(),
  /** Rows it removes. */
  rows: z.number().int().min(0),
});

/** How one of its content types changes (ADR 0044), with the steps of its table. */
export const PluginContentChangeSchema = z.strictObject({
  kind: z.enum(["collection", "singleton", "taxonomy"]),
  slug: z.string(),
  action: z.string(),
  destructive: z.boolean(),
  steps: z.array(PluginTableStepSchema),
});

export const ActivatePluginResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("active"), plugins: PluginsResponseSchema }),
  z.strictObject({
    status: z.literal("needsApproval"),
    permissions: z.array(z.enum(PERMISSIONS)),
  }),
  z.strictObject({
    status: z.literal("needsConfirmation"),
    steps: z.array(PluginTableStepSchema),
    content: z.array(PluginContentChangeSchema),
  }),
  /** Running plugins write some of the same keys in the head: activate again with `overlap`. */
  z.strictObject({
    status: z.literal("headOverlap"),
    overlaps: z.array(
      z.strictObject({
        plugin: z.string(),
        label: ThemeLabelViewSchema,
        keys: z.array(z.string()),
      }),
    ),
  }),
]);

export type ActivatePluginResponse = z.infer<typeof ActivatePluginResponseSchema>;

export const DeactivatePluginBodySchema = PluginBodySchema.extend({
  /** Confirms the dry run: what it shows stops being served. */
  confirm: z.boolean().optional(),
});

export const DeactivatePluginResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("inactive"), plugins: PluginsResponseSchema }),
  /**
   * What stops being served while it is deactivated (ADR 0036, ADR 0044):
   * entries that use its blocks, the paths of its content types, and whether
   * `/` is left with nothing to show (ADR 0046).
   */
  z.strictObject({
    status: z.literal("needsConfirmation"),
    blockUses: z.number().int().min(0),
    routes: z.array(
      z.strictObject({
        kind: z.enum(["collection", "taxonomy"]),
        slug: z.string(),
        paths: z.number().int().min(0),
      }),
    ),
    frontPage: z.enum(["kept", "emptied"]),
  }),
]);

export const UpdatePluginBodySchema = PluginBodySchema.extend({
  version: z.string().min(1),
  /** Approves its new permissions and the steps of its tables, as the dry run showed them. */
  confirm: z.boolean().optional(),
});

export const UpdatePluginResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("needsConfirmation"),
    version: z.string(),
    /** Permissions the new version declares that were not approved: confirming approves them. */
    permissions: z.array(PluginPermissionViewSchema),
    steps: z.array(PluginTableStepSchema),
    content: z.array(PluginContentChangeSchema),
  }),
  z.strictObject({ status: z.literal("updated"), plugins: PluginsResponseSchema }),
]);

export type UpdatePluginResponse = z.infer<typeof UpdatePluginResponseSchema>;

export const ConfirmPluginBodySchema = PluginBodySchema.extend({
  confirm: z.boolean().optional(),
});

export const RollbackPluginResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("needsConfirmation"),
    version: z.string(),
    /** `restore`: the copy taken by the update comes back; `plan`: the tables follow the previous declaration. */
    tables: z.enum(["restore", "plan"]),
    /** Per table, the rows written since the update that restoring the copy loses. */
    lost: z.array(z.strictObject({ table: z.string(), rows: z.number().int() })),
    steps: z.array(PluginTableStepSchema),
    /** Its content types follow the previous declaration: never restored from a copy. */
    content: z.array(PluginContentChangeSchema),
  }),
  z.strictObject({ status: z.literal("rolledBack"), plugins: PluginsResponseSchema }),
]);

export type RollbackPluginResponse = z.infer<typeof RollbackPluginResponseSchema>;

export const DeletePluginVersionsResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("needsConfirmation"),
    versions: z.array(z.string()),
    /** One of them is the last update's origin: the rollback goes with it. */
    endsRollback: z.boolean(),
  }),
  z.strictObject({ status: z.literal("deleted"), plugins: PluginsResponseSchema }),
]);

export const RestorePluginDataResponseSchema = z.discriminatedUnion("status", [
  /** The rows the copy brings back, per table: only its tables were copied. */
  z.strictObject({
    status: z.literal("needsConfirmation"),
    takenAt: z.string(),
    version: z.string().nullable(),
    tables: z.array(z.strictObject({ table: z.string(), rows: z.int().min(0) })),
  }),
  z.strictObject({ status: z.literal("restored"), plugins: PluginsResponseSchema }),
]);

export type RestorePluginDataResponse = z.infer<typeof RestorePluginDataResponseSchema>;

export type DeletePluginVersionsResponse = z.infer<typeof DeletePluginVersionsResponseSchema>;

export type DeactivatePluginResponse = z.infer<typeof DeactivatePluginResponseSchema>;

export const UninstallPluginBodySchema = PluginBodySchema.extend({
  /** Deletes its tables; without it, the data stays. */
  deleteData: z.boolean().optional(),
  /** Confirms the deletion the dry run showed. */
  confirm: z.boolean().optional(),
});

export const UninstallPluginResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("uninstalled"), plugins: PluginsResponseSchema }),
  z.strictObject({
    status: z.literal("needsConfirmation"),
    tables: z.array(z.strictObject({ table: z.string(), rows: z.number().int().min(0) })),
    /** Its stored settings and secrets, by key: deleted with the data (ADR 0039). */
    settings: z.array(z.string()),
    /** How many of its scheduled jobs are queued: deleted with the data (ADR 0041). */
    jobs: z.int().min(0),
    /** How many redirect rules it keeps: deleted with the data (ADR 0038). */
    redirects: z.int().min(0),
    /** Entries of its content types: kept, not deleted in this phase (ADR 0044). */
    content: z.array(z.strictObject({ collection: z.string(), entries: z.int().min(0) })),
  }),
]);

export type UninstallPluginResponse = z.infer<typeof UninstallPluginResponseSchema>;

const action = (path: string, summary: string) =>
  defineRoute({
    method: "POST",
    path,
    summary,
    body: PluginBodySchema,
    response: json(PluginsResponseSchema),
  });

/**
 * Not in `api`: a client that never manages plugins (the admin's first
 * screen, a headless site) does not load them. `API_ROUTES` holds them.
 */
/** The admin code of the running plugins (ADR 0037), for the admin to load lazily. */
export const PluginAdminResponseSchema = z.strictObject({
  plugins: z.array(
    z.strictObject({
      name: z.string(),
      label: ThemeLabelViewSchema,
      /** Only the pages the user's capabilities open. */
      pages: z.array(
        z.strictObject({ name: z.string(), label: ThemeLabelViewSchema, url: z.string() }),
      ),
      slots: z.array(
        z.strictObject({
          slot: z.enum(ADMIN_SLOTS),
          url: z.string(),
          collections: z.array(z.string()).optional(),
        }),
      ),
      /** By node type, `<namespace>/<block>`. */
      blockEditors: z.record(z.string(), z.string()),
    }),
  ),
});
export type PluginAdminResponse = z.infer<typeof PluginAdminResponseSchema>;

export const pluginsApi = {
  admin: defineRoute({
    method: "GET",
    path: "/api/plugins/admin",
    summary: "The running plugins' admin pages, slots and block editors, for the signed-in user",
    response: json(PluginAdminResponseSchema),
  }),
  list: defineRoute({
    method: "GET",
    path: "/api/plugins",
    summary: "The plugins on disk and installed, safe mode, and the copies of their tables",
    response: json(PluginsResponseSchema),
  }),
  upload: defineRoute({
    method: "POST",
    path: "/api/plugins/upload",
    summary:
      "Upload a plugin as a zip, the raw bytes as the body (plugins:install): it is checked and kept; none of its code runs",
    body: "binary",
    response: json(UploadPluginResponseSchema, 201),
  }),
  update: defineRoute({
    method: "POST",
    path: "/api/plugins/update",
    summary:
      "Move an uploaded plugin to another uploaded version, without a restart; without confirm, what it approves and changes",
    body: UpdatePluginBodySchema,
    response: json(UpdatePluginResponseSchema),
  }),
  rollback: defineRoute({
    method: "POST",
    path: "/api/plugins/rollback",
    summary:
      "Return an uploaded plugin to the version its last update came from; without confirm, what it loses",
    body: ConfirmPluginBodySchema,
    response: json(RollbackPluginResponseSchema),
  }),
  deleteVersions: defineRoute({
    method: "POST",
    path: "/api/plugins/delete-versions",
    summary:
      "Delete an uploaded plugin's versions older than the one in use; without confirm, which ones",
    body: ConfirmPluginBodySchema,
    response: json(DeletePluginVersionsResponseSchema),
  }),
  restoreData: defineRoute({
    method: "POST",
    path: "/api/plugins/restore-data",
    summary:
      "Restore the data an uninstall deleted, from the copy taken then; without confirm, what it brings back",
    body: ConfirmPluginBodySchema,
    response: json(RestorePluginDataResponseSchema),
  }),
  install: action("/api/plugins/install", "Install a plugin: record it; none of its code runs"),
  approve: action("/api/plugins/approve", "Approve every permission a plugin declares"),
  activate: defineRoute({
    method: "POST",
    path: "/api/plugins/activate",
    summary:
      "Activate a plugin: its module, its tables (destructive steps need confirm), then activate",
    body: ActivatePluginBodySchema,
    response: json(ActivatePluginResponseSchema),
  }),
  deactivate: defineRoute({
    method: "POST",
    path: "/api/plugins/deactivate",
    summary:
      "Deactivate a plugin; its data stays. When entries use its blocks, confirm is needed first",
    body: DeactivatePluginBodySchema,
    response: json(DeactivatePluginResponseSchema),
  }),
  uninstall: defineRoute({
    method: "POST",
    path: "/api/plugins/uninstall",
    summary: "Uninstall a plugin, keeping its data unless deleteData is confirmed",
    body: UninstallPluginBodySchema,
    response: json(UninstallPluginResponseSchema),
  }),
  deleteSnapshot: defineRoute({
    method: "POST",
    path: "/api/plugins/snapshots/delete",
    summary: "Delete a copy of a plugin's tables",
    body: z.strictObject({ id: z.string().min(1) }),
    response: json(PluginsResponseSchema),
  }),
};
