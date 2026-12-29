import type {
  CapabilityRegistry,
  FrontPageShows,
  ImportItem,
  PluginState,
  Plugins,
} from "@coreleaf/core";
import type { PluginTablesPreview } from "@coreleaf/db";
import {
  declaredPermissions,
  type PluginManifest,
  permissionScope,
} from "@coreleaf/schema/manifests";
import {
  blocksApi,
  type PluginPermissionView,
  type PluginsResponse,
  type PluginView,
  pluginsApi,
} from "@coreleaf/sdk";
import { declaredLength } from "../http/declared-length.ts";
import type { RouteRegistry } from "../http/registry.ts";

export interface PluginRoutesContext {
  plugins: Plugins;
  /** `plugins.allowUploads` of `cms.config.ts` (ADR 0044). */
  allowUploads: boolean;
  /** What `/` shows without some content types: what deactivating their plugin leaves (ADR 0046). */
  frontPage?:
    | ((
        removed: readonly { kind: "collection" | "taxonomy"; slug: string }[],
      ) => Promise<FrontPageShows>)
    | undefined;
}

/** A manifest's permissions with their scope (`permissionScope`): what the admin lists. */
function permissionViews(manifest: PluginManifest): PluginPermissionView[] {
  return declaredPermissions(manifest.permissions).map((permission) => ({
    permission,
    scope: [...permissionScope(manifest.permissions, permission)],
  }));
}

function pluginView(state: PluginState): PluginView {
  const manifest = state.manifest;
  return {
    name: state.name,
    source: state.source,
    bundled: state.bundled,
    uploaded: state.uploaded,
    updates: state.updates,
    rollback: state.rollback,
    previousVersions: state.previousVersions,
    version: state.version,
    installedVersion: state.installedVersion,
    status: state.status,
    running: state.running,
    locked: state.locked,
    label: manifest?.label ?? null,
    description: manifest?.description ?? null,
    icon: manifest?.icon ?? null,
    permissions: manifest === null ? [] : permissionViews(manifest),
    unapproved: state.unapproved,
    tables: Object.keys(manifest?.tables ?? {}),
    settings: manifest?.settings ?? [],
    secrets: manifest?.secrets ?? [],
    settingLabels: manifest?.settingLabels ?? {},
    settingDescriptions: manifest?.settingDescriptions ?? {},
    // They exist only while it runs (ADR 0009).
    capabilities: state.running ? (manifest?.capabilities ?? []) : [],
    problem: state.problem,
    failure: state.failure,
    restorable: state.restorable,
  };
}

const stepsOf = (preview: Pick<PluginTablesPreview, "steps">) =>
  preview.steps.map(({ step, destructive, rows }) => ({
    op: step.op,
    table: step.op === "createTable" ? step.table.name : "table" in step ? step.table : "",
    field: "field" in step ? step.field : step.op === "createTable" ? step.table.name : "",
    destructive,
    rows,
  }));

/** Its content types' changes, for the dialog (ADR 0044). */
const contentOf = (items: readonly ImportItem[]) =>
  items
    .filter((item) => item.action !== "unchanged")
    .map((item) => ({
      kind: item.kind,
      slug: item.slug,
      action: item.action,
      destructive: item.destructive,
      steps: item.migration === undefined ? [] : stepsOf(item.migration),
    }));

/**
 * Settings → Plugins (phase 4 step 1e, ADR 0033). The routes need
 * `plugins:manage`, and the plugins service checks it again.
 */
export function pluginRoutes(routes: RouteRegistry, context: PluginRoutesContext): void {
  const { plugins, allowUploads } = context;
  const access = { capability: "plugins:manage" } as const;

  async function view(actor: Parameters<Plugins["list"]>[0]["actor"]): Promise<PluginsResponse> {
    const [states, snapshots] = await Promise.all([
      plugins.list({ actor }),
      plugins.snapshots({ actor }),
    ]);
    return {
      safeMode: plugins.safeMode,
      allowUploads,
      plugins: states.map(pluginView),
      snapshots: snapshots.map((copy) => ({
        id: copy.migrationId,
        plugin: copy.plugin,
        kind: copy.kind,
        version: copy.version,
        takenAt: copy.takenAt,
      })),
    };
  }

  routes.implement(pluginsApi.list, { access, handler: ({ actor }) => view(actor) });

  // Nothing of the plugin runs: it is checked and kept, ready to install (ADR 0044).
  routes.implement(pluginsApi.upload, {
    access: { capability: "plugins:install" },
    input: { keys: { body: ["body"] } },
    async handler({ actor, body, c }) {
      const result = await plugins.upload(body, declaredLength(c.req.header("content-length")), {
        actor,
      });
      return {
        status: result.status,
        plugin: result.plugin.name,
        version: result.version,
        plugins: await view(actor),
      };
    },
  });

  routes.implement(pluginsApi.update, {
    access,
    async handler({ actor, body }) {
      const result = await plugins.update(body.plugin, body.version, {
        actor,
        confirm: body.confirm,
      });
      if (result.status === "needsConfirmation") {
        return {
          status: "needsConfirmation" as const,
          version: result.version,
          permissions: permissionViews(result.manifest).filter((view) =>
            result.permissions.includes(view.permission),
          ),
          steps: stepsOf(result.preview),
          content: contentOf(result.definitions),
        };
      }
      return { status: "updated" as const, plugins: await view(actor) };
    },
  });

  routes.implement(pluginsApi.rollback, {
    access,
    async handler({ actor, body }) {
      const result = await plugins.rollback(body.plugin, { actor, confirm: body.confirm });
      if (result.status === "needsConfirmation") {
        return {
          status: "needsConfirmation" as const,
          version: result.version,
          tables: result.tables,
          lost: result.lost,
          steps: result.preview === null ? [] : stepsOf(result.preview),
          content: contentOf(result.definitions),
        };
      }
      return { status: "rolledBack" as const, plugins: await view(actor) };
    },
  });

  routes.implement(pluginsApi.restoreData, {
    access,
    async handler({ actor, body }) {
      const result = await plugins.restoreData(body.plugin, { actor, confirm: body.confirm });
      if (result.status === "needsConfirmation") return result;
      return { status: "restored" as const, plugins: await view(actor) };
    },
  });

  routes.implement(pluginsApi.deleteVersions, {
    access,
    async handler({ actor, body }) {
      const result = await plugins.deletePreviousVersions(body.plugin, {
        actor,
        confirm: body.confirm,
      });
      if (result.status === "needsConfirmation") return result;
      return { status: "deleted" as const, plugins: await view(actor) };
    },
  });

  routes.implement(pluginsApi.install, {
    access,
    async handler({ actor, body }) {
      await plugins.install(body.plugin, { actor });
      return view(actor);
    },
  });

  routes.implement(pluginsApi.approve, {
    access,
    async handler({ actor, body }) {
      await plugins.approve(body.plugin, { actor });
      return view(actor);
    },
  });

  routes.implement(pluginsApi.activate, {
    access,
    async handler({ actor, body }) {
      const result = await plugins.activate(body.plugin, {
        actor,
        confirm: body.confirm,
        overlap: body.overlap,
      });
      if (result.status === "needsApproval") return result;
      if (result.status === "headOverlap") {
        return {
          status: "headOverlap" as const,
          overlaps: result.overlaps.map((overlap) => ({
            plugin: overlap.plugin,
            label: {
              label: overlap.label.label,
              translations: overlap.label.translations ?? {},
            },
            keys: overlap.keys,
          })),
        };
      }
      if (result.status === "needsConfirmation") {
        return {
          status: "needsConfirmation" as const,
          steps: stepsOf(result.preview),
          content: contentOf(result.definitions),
        };
      }
      return { status: "active" as const, plugins: await view(actor) };
    },
  });

  routes.implement(pluginsApi.deactivate, {
    access,
    async handler({ actor, body }) {
      if (body.confirm !== true) {
        const { blockUses, routes } = await plugins.deactivationPlan(body.plugin, { actor });
        const before = (await context.frontPage?.([])) ?? null;
        const after = (await context.frontPage?.(routes)) ?? null;
        const frontPage =
          before !== null && after === null ? ("emptied" as const) : ("kept" as const);
        if (blockUses > 0 || routes.some((item) => item.paths > 0) || frontPage === "emptied") {
          return { status: "needsConfirmation" as const, blockUses, routes, frontPage };
        }
      }
      await plugins.deactivate(body.plugin, { actor });
      return { status: "inactive" as const, plugins: await view(actor) };
    },
  });

  routes.implement(pluginsApi.uninstall, {
    access,
    async handler({ actor, body }) {
      const result = await plugins.uninstall(body.plugin, {
        actor,
        deleteData: body.deleteData,
        confirm: body.confirm,
      });
      if (result.status === "needsConfirmation") return result;
      return { status: "uninstalled" as const, plugins: await view(actor) };
    },
  });

  routes.implement(pluginsApi.deleteSnapshot, {
    access,
    async handler({ actor, body }) {
      await plugins.deleteSnapshot(body.id, { actor });
      return view(actor);
    },
  });
}

/**
 * The blocks of installed plugins, for the editor (ADR 0036): anyone signed
 * in, as for the definitions, since any editor may meet them in a document.
 */
export function blockRoutes(routes: RouteRegistry, plugins: Plugins): void {
  routes.implement(blocksApi.list, {
    access: "session",
    handler: () => ({
      plugins: plugins.installedBlocks().map((installed) => ({
        plugin: installed.plugin,
        label: { label: installed.label.label, translations: installed.label.translations ?? {} },
        running: installed.running,
        namespace: installed.namespace,
        blocks: installed.blocks,
      })),
    }),
  });
}

/**
 * The admin code of the running plugins (ADR 0037): anyone signed in, as
 * for blocks; each page only for the capability it declares. Read per
 * request, so it follows activations.
 */
export function pluginAdminRoutes(
  routes: RouteRegistry,
  plugins: Plugins,
  capabilities: CapabilityRegistry,
): void {
  const label = (value: { label: string; translations?: Record<string, string> | undefined }) => ({
    label: value.label,
    translations: value.translations ?? {},
  });
  routes.implement(pluginsApi.admin, {
    access: "session",
    handler: ({ actor }) => ({
      plugins: plugins.runningAdmin().map((running) => ({
        name: running.name,
        label: label(running.label),
        pages: running.pages
          .filter((page) => capabilities.can(actor, page.capability))
          .map((page) => ({ name: page.name, label: label(page.label), url: page.url })),
        slots: running.slots,
        blockEditors: running.blockEditors,
      })),
    }),
  });
}
