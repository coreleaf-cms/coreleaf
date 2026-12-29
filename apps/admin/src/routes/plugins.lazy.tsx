import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  type RowAction,
  RowActions,
  themeLabel,
  useLocale,
  useTranslate,
} from "@coreleaf/admin-ui";
import {
  type ActivatePluginResponse,
  api,
  type DeactivatePluginResponse,
  fieldErrors,
  type PluginPermissionView,
  type PluginsResponse,
  type PluginView,
  pluginsApi,
} from "@coreleaf/sdk";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createLazyRoute, getRouteApi, useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, UploadIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { cms } from "../client.ts";
import { useHasSlot } from "../plugin-admin/slots.tsx";
import { pluginMessages } from "../plugin-messages.ts";
import { pluginsQuery } from "../plugin-queries.ts";
import { collectionsQuery, taxonomiesQuery } from "../queries.ts";
import { definitionMessages } from "../settings/definition-messages.ts";
import { FrontPageChoice } from "../settings/front-page-choice.tsx";
import { PackageUpload } from "../settings/package-upload.tsx";
import { PluginSettingsDialog } from "../settings/plugin-settings-dialog.tsx";
import { pluginIcon } from "./plugin-icons.tsx";
import { categoriesOf } from "./plugin-permissions.ts";

const session = getRouteApi("/session");
const route = getRouteApi("/session/plugins");

type Step = Extract<ActivatePluginResponse, { status: "needsConfirmation" }>["steps"][number];

type Overlap = Extract<ActivatePluginResponse, { status: "headOverlap" }>["overlaps"][number];

type Pending =
  | { kind: "activate"; plugin: PluginView; steps: Step[]; overlap?: "replace" | "keep" }
  /** Running plugins write some of the same keys in the head (ADR 0048). */
  | { kind: "overlap"; plugin: PluginView; overlaps: Overlap[] }
  | {
      kind: "uninstall";
      plugin: PluginView;
      /** `null` until the dry run: then what deleting the data removes. */
      tables: { table: string; rows: number }[] | null;
      settings: string[];
      jobs: number;
      redirects: number;
      /** Its content types' entries: kept (ADR 0044). */
      content: { collection: string; entries: number }[];
    }
  | { kind: "settings"; plugin: PluginView }
  /** The dry run of an update: what confirming approves and changes (ADR 0044). */
  | {
      kind: "update";
      plugin: PluginView;
      version: string;
      permissions: PluginPermissionView[];
      steps: Step[];
    }
  /** The dry run of a rollback: the rows it loses, or the steps of its tables. */
  | {
      kind: "rollback";
      plugin: PluginView;
      version: string;
      tables: "restore" | "plan";
      lost: number;
      steps: Step[];
    }
  | { kind: "deleteVersions"; plugin: PluginView; versions: string[]; endsRollback: boolean }
  /** The copy of the data an uninstall deleted: what restoring it brings back (ADR 0044). */
  | {
      kind: "restore";
      plugin: PluginView;
      takenAt: string;
      version: string | null;
      tables: { table: string; rows: number }[];
    }
  /** What an upload kept: nothing of it ran (ADR 0044). */
  | { kind: "uploaded"; plugin: PluginView; version: string; already: boolean }
  /** What stops being served (ADR 0036, ADR 0044), and whether `/` is left empty (ADR 0046). */
  | {
      kind: "deactivate";
      plugin: PluginView;
      blockUses: number;
      routes: DeactivateRoutes;
      frontPage: "kept" | "emptied";
    };

const FILTERS = ["all", "active", "inactive"] as const;
type Filter = (typeof FILTERS)[number];

const shown = (filter: Filter, plugin: PluginView) =>
  filter === "all" || (filter === "active") === (plugin.status === "active");

type DeactivateRoutes = Extract<
  DeactivatePluginResponse,
  { status: "needsConfirmation" }
>["routes"];

/**
 * Its tables' steps and those of its content types (ADR 0044), in one list:
 * a content type's step names it before the field.
 */
function withContent(
  steps: readonly Step[],
  content: readonly { slug: string; steps: readonly Step[] }[],
): Step[] {
  return [
    ...steps,
    ...content.flatMap((change) =>
      change.steps.map((step) => ({
        ...step,
        field: step.op === "dropTable" ? change.slug : `${change.slug}.${step.field}`,
      })),
    ),
  ];
}

/** The message of a failed request, as plain text: a plugin's failure may hold markup. */
function errorText(error: unknown): string[] {
  const { fields, form } = fieldErrors(error);
  return [...Object.values(fields).flat(), ...form].map((issue) => issue.message);
}

/**
 * Plugins (phase 4 step 1e, ADR 0033): those on disk and installed, their
 * permissions in plain words, and their lifecycle. Admins only
 * (`plugins:manage`); the server checks every request again.
 */
function Plugins() {
  const t = useTranslate(pluginMessages);
  const nameOf = usePluginName();
  const queryClient = useQueryClient();
  const { data } = useSuspenseQuery(pluginsQuery);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const { settings: opened } = route.useSearch();
  const navigate = useNavigate();
  // Settings' index links a plugin's settings here: they open on arrival (R-6).
  const [pending, setPending] = useState<Pending | null>(() => {
    const plugin = data.plugins.find((view) => view.name === opened);
    return plugin === undefined ? null : { kind: "settings", plugin };
  });
  // Closed, the address no longer asks for them: a reload does not open them again.
  useEffect(() => {
    if (pending === null && opened !== undefined) {
      void navigate({ to: "/plugins", search: {}, replace: true });
    }
  }, [pending, opened, navigate]);
  const { me } = session.useRouteContext();
  const uploads = data.allowUploads && me.capabilities.includes("plugins:install");
  const [uploading, setUploading] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const listed = data.plugins.filter((plugin) => shown(filter, plugin));

  async function run(work: () => Promise<PluginsResponse | null>) {
    setBusy(true);
    setErrors([]);
    try {
      const next = await work();
      if (next !== null) queryClient.setQueryData(pluginsQuery.queryKey, next);
      await queryClient.invalidateQueries({ queryKey: ["system"] });
    } catch (error) {
      setErrors(errorText(error));
      await queryClient.invalidateQueries({ queryKey: pluginsQuery.queryKey });
    } finally {
      setBusy(false);
    }
  }

  const restoreData = (plugin: PluginView, confirm: boolean) =>
    run(async () => {
      const result = await cms.request(pluginsApi.restoreData, {
        body: { plugin: plugin.name, confirm },
      });
      if (result.status === "needsConfirmation") {
        setPending({ kind: "restore", plugin, ...result });
        return null;
      }
      setPending(null);
      return result.plugins;
    });

  const simple = (route: "install" | "approve", plugin: PluginView) =>
    run(async () => {
      const next = await cms.request(pluginsApi[route], { body: { plugin: plugin.name } });
      setPending(null);
      // Installed again after its data was deleted: the copy is offered at once.
      const installed = next.plugins.find((item) => item.name === plugin.name);
      if (route === "install" && installed?.restorable?.available === true) {
        const offer = await cms.request(pluginsApi.restoreData, {
          body: { plugin: plugin.name },
        });
        if (offer.status === "needsConfirmation") {
          setPending({ kind: "restore", plugin: installed, ...offer });
        }
      }
      return next;
    });

  const update = (plugin: PluginView, version: string, confirm: boolean) =>
    run(async () => {
      const result = await cms.request(pluginsApi.update, {
        body: { plugin: plugin.name, version, confirm },
      });
      if (result.status === "needsConfirmation") {
        setPending({
          kind: "update",
          plugin,
          version,
          permissions: result.permissions,
          steps: withContent(result.steps, result.content),
        });
        return null;
      }
      setPending(null);
      return result.plugins;
    });

  const rollback = (plugin: PluginView, confirm: boolean) =>
    run(async () => {
      const result = await cms.request(pluginsApi.rollback, {
        body: { plugin: plugin.name, confirm },
      });
      if (result.status === "needsConfirmation") {
        setPending({
          kind: "rollback",
          plugin,
          version: result.version,
          tables: result.tables,
          lost: result.lost.reduce((sum, item) => sum + item.rows, 0),
          steps: withContent(result.steps, result.content),
        });
        return null;
      }
      setPending(null);
      return result.plugins;
    });

  const deleteVersions = (plugin: PluginView, confirm: boolean) =>
    run(async () => {
      const result = await cms.request(pluginsApi.deleteVersions, {
        body: { plugin: plugin.name, confirm },
      });
      if (result.status === "needsConfirmation") {
        setPending({ kind: "deleteVersions", plugin, ...result });
        return null;
      }
      setPending(null);
      return result.plugins;
    });

  const upload = (file: File) =>
    run(async () => {
      const result = await cms.request(pluginsApi.upload, {
        body: file,
        contentType: "application/zip",
      });
      const plugin = result.plugins.plugins.find((item) => item.name === result.plugin);
      setUploading(false);
      if (plugin !== undefined) {
        setPending({
          kind: "uploaded",
          plugin,
          version: result.version,
          already: result.status === "alreadyStored",
        });
      }
      return result.plugins;
    });

  const activate = (plugin: PluginView, confirm: boolean, overlap?: "replace" | "keep") =>
    run(async () => {
      const result = await cms.request(pluginsApi.activate, {
        body: { plugin: plugin.name, confirm, ...(overlap === undefined ? {} : { overlap }) },
      });
      if (result.status === "headOverlap") {
        setPending({ kind: "overlap", plugin, overlaps: result.overlaps });
        return null;
      }
      if (result.status === "needsConfirmation") {
        setPending({
          kind: "activate",
          plugin,
          steps: withContent(result.steps, result.content),
          ...(overlap === undefined ? {} : { overlap }),
        });
        return null;
      }
      setPending(null);
      if (result.status === "needsApproval") {
        return cms.request(pluginsApi.list);
      }
      return result.plugins;
    });

  // A dry run first: entries that use its blocks will not show them (ADR 0036).
  const deactivate = (plugin: PluginView, confirm: boolean) =>
    run(async () => {
      const result = await cms.request(pluginsApi.deactivate, {
        body: { plugin: plugin.name, confirm },
      });
      if (result.status === "needsConfirmation") {
        setPending({
          kind: "deactivate",
          plugin,
          blockUses: result.blockUses,
          routes: result.routes,
          frontPage: result.frontPage,
        });
        return null;
      }
      setPending(null);
      return result.plugins;
    });

  // The front page first, then the deactivation (ADR 0046): a page chosen stays even if it fails.
  const deactivateWithFrontPage = (plugin: PluginView, page: string) =>
    run(async () => {
      await cms.request(api.settings.update, { body: { values: { "reading.frontPage": page } } });
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      try {
        const result = await cms.request(pluginsApi.deactivate, {
          body: { plugin: plugin.name, confirm: true },
        });
        setPending(null);
        return result.status === "inactive" ? result.plugins : null;
      } catch (error) {
        throw new Error(
          t("plugins.frontPageSavedOnly", {
            name: nameOf(plugin),
            error: errorText(error).join(" "),
          }),
        );
      }
    });

  const uninstall = (plugin: PluginView, deleteData: boolean, confirm: boolean) =>
    run(async () => {
      const result = await cms.request(pluginsApi.uninstall, {
        body: { plugin: plugin.name, deleteData, confirm },
      });
      if (result.status === "needsConfirmation") {
        setPending({
          kind: "uninstall",
          plugin,
          tables: result.tables,
          settings: result.settings,
          jobs: result.jobs,
          redirects: result.redirects,
          content: result.content,
        });
        return null;
      }
      setPending(null);
      return result.plugins;
    });

  const errorBox = errors.length > 0 && (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm">
      {errors.map((text) => (
        <p key={text} className="whitespace-pre-wrap break-words">
          {text}
        </p>
      ))}
    </div>
  );

  return (
    <section className="flex max-w-4xl flex-col gap-6">
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold">{t("plugins.title")}</h1>
          <p className="text-muted-foreground">{t("plugins.subtitle")}</p>
        </div>
        {uploads && (
          <Button
            className="shrink-0"
            onClick={() => {
              setErrors([]);
              setUploading(true);
            }}
          >
            <UploadIcon aria-hidden="true" className="size-4" />
            {t("plugins.uploadOpen")}
          </Button>
        )}
      </header>
      <p
        role="note"
        className="rounded-md border border-warning bg-warning-subtle p-3 text-sm text-warning-text"
      >
        {t("plugins.trust")}
      </p>
      {data.safeMode && (
        <p role="alert" className="rounded-md border border-warning p-3 text-sm">
          {t("plugins.safeMode")}
        </p>
      )}
      {!uploading && errorBox}
      {data.plugins.length === 0 ? (
        <p className="text-muted-foreground">{t("plugins.none")}</p>
      ) : (
        <>
          <fieldset className="flex gap-1">
            <legend className="sr-only">{t("plugins.filter")}</legend>
            {FILTERS.map((option) => (
              <Button
                key={option}
                size="sm"
                variant={filter === option ? "secondary" : "ghost"}
                aria-pressed={filter === option}
                onClick={() => setFilter(option)}
              >
                {t(`plugins.filter.${option}`)}
              </Button>
            ))}
          </fieldset>
          {listed.length === 0 ? (
            <p className="text-muted-foreground">{t("plugins.filterNone")}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {listed.map((plugin) => (
                <PluginItem
                  key={plugin.name}
                  plugin={plugin}
                  busy={busy}
                  safeMode={data.safeMode}
                  onInstall={() => void simple("install", plugin)}
                  onUpdate={(version) => void update(plugin, version, false)}
                  onRollback={() => void rollback(plugin, false)}
                  onRestore={() => void restoreData(plugin, false)}
                  onDeleteVersions={() => void deleteVersions(plugin, false)}
                  onApprove={() => void simple("approve", plugin)}
                  onActivate={() => void activate(plugin, false)}
                  onDeactivate={() => void deactivate(plugin, false)}
                  onUninstall={() =>
                    setPending({
                      kind: "uninstall",
                      plugin,
                      tables: null,
                      settings: [],
                      jobs: 0,
                      redirects: 0,
                      content: [],
                    })
                  }
                  onSettings={() => setPending({ kind: "settings", plugin })}
                />
              ))}
            </ul>
          )}
        </>
      )}
      <Dialog open={uploading} onOpenChange={(open) => !busy && setUploading(open)}>
        <DialogContent>
          <DialogTitle>{t("plugins.uploadOpen")}</DialogTitle>
          {errorBox}
          <PackageUpload
            label={t("plugins.uploadLabel")}
            help={t("plugins.uploadHelp")}
            button={t("plugins.uploadButton")}
            busy={busy}
            onUpload={upload}
          />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        key={pending === null ? "closed" : `${pending.kind}:${pending.plugin.name}`}
        pending={pending}
        busy={busy}
        onClose={() => setPending(null)}
        onInstall={(plugin) => void simple("install", plugin)}
        onUpdate={(plugin, version, confirm) => void update(plugin, version, confirm)}
        onRollback={(plugin) => void rollback(plugin, true)}
        onRestore={(plugin) => void restoreData(plugin, true)}
        onDeleteVersions={(plugin) => void deleteVersions(plugin, true)}
        onActivate={(plugin, overlap) => void activate(plugin, true, overlap)}
        onOverlap={(plugin, overlap) => void activate(plugin, false, overlap)}
        onDeactivate={(plugin) => void deactivate(plugin, true)}
        onDeactivateWithFrontPage={(plugin, page) => void deactivateWithFrontPage(plugin, page)}
        onUninstall={(plugin, deleteData, confirm) => void uninstall(plugin, deleteData, confirm)}
      />
    </section>
  );
}

function usePluginName() {
  const locale = useLocale();
  return (plugin: PluginView) =>
    plugin.label === null ? plugin.name : themeLabel(plugin.label, locale);
}

function PermissionText({ permission }: { permission: PluginPermissionView }) {
  const t = useTranslate(pluginMessages);
  // `http:fetch` that takes its host from a setting (ADR 0034): its scope is `setting <name>`.
  const fromSetting =
    permission.permission === "http:fetch" && permission.scope[0]?.startsWith("setting ") === true;
  const text = fromSetting
    ? t("plugins.permission.http:fetch.setting")
    : t(`plugins.permission.${permission.permission}`);
  const scope = fromSetting
    ? permission.scope.map((item) => item.slice("setting ".length))
    : permission.scope;
  return (
    <>
      {text}
      {scope.length > 0 && (
        <>
          {": "}
          {scope.map((item, i) => (
            <span key={item}>
              {i > 0 && ", "}
              <code>{item}</code>
            </span>
          ))}
        </>
      )}
    </>
  );
}

/** The dot of a plugin's state, in the badge's color: green while active, grey otherwise. */
function StateDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`${className ?? ""} inline-flex items-center justify-center`}
    >
      <span className="size-2 rounded-full bg-current" />
    </span>
  );
}

function PluginItem(props: {
  plugin: PluginView;
  busy: boolean;
  safeMode: boolean;
  onInstall: () => void;
  onUpdate: (version: string) => void;
  onRollback: () => void;
  onRestore: () => void;
  onDeleteVersions: () => void;
  onApprove: () => void;
  onActivate: () => void;
  onDeactivate: () => void;
  onUninstall: () => void;
  onSettings: () => void;
}) {
  const { plugin, busy } = props;
  const t = useTranslate(pluginMessages);
  const locale = useLocale();
  const nameOf = usePluginName();
  const name = nameOf(plugin);
  const headingId = useId();
  const usable = plugin.problem === null;
  // A running plugin's own settings section (ADR 0037) opens the dialog too.
  const settingsSlot = useHasSlot(plugin.name, "plugin.settings");
  const installed = plugin.status === "inactive" || plugin.status === "active";
  const blocked = props.safeMode && !plugin.bundled;
  // Active but not started at boot, waiting for a confirmed change: activating it shows the change.
  const waiting = plugin.status === "active" && !plugin.running && plugin.failure !== null;
  const Icon = pluginIcon(plugin.icon);
  const action = (label: string, onClick: () => void, primary = false, disabled = busy) => (
    <Button
      size="sm"
      variant={primary ? "primary" : "secondary"}
      disabled={disabled}
      aria-label={`${label} ${name}`}
      onClick={onClick}
    >
      {label}
    </Button>
  );
  // The rarer actions, and uninstalling, which asks first: in the "…" menu.
  const more: RowAction[] = [
    ...(installed && plugin.rollback !== null
      ? [{ label: t("plugins.rollback", { version: plugin.rollback }), onSelect: props.onRollback }]
      : []),
    ...(installed && plugin.previousVersions.length > 0
      ? [{ label: t("plugins.deleteVersions"), onSelect: props.onDeleteVersions }]
      : []),
    ...(installed && plugin.locked !== "required"
      ? [{ label: t("plugins.uninstall"), onSelect: props.onUninstall, danger: true }]
      : []),
  ].map((item) => ({ ...item, disabled: busy }));
  const categories = categoriesOf(plugin.permissions.map((p) => p.permission));
  return (
    <li
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-md border border-border bg-muted">
          <Icon aria-hidden="true" className="size-5 text-muted-foreground" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id={headingId} className="font-semibold">
            {name}
            {plugin.version !== null && (
              <span className="ml-1.5 text-sm font-normal text-muted-foreground">
                v{plugin.version}
              </span>
            )}
          </h2>
          <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            <code>{plugin.name}</code>
            {plugin.bundled && <span>{t("plugins.bundled")}</span>}
            {plugin.uploaded && <span>{t("plugins.uploaded")}</span>}
            {plugin.status === "active" && !plugin.running && (
              <span>{t("plugins.notRunning")}</span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Badge tone={plugin.status === "active" ? "success" : "neutral"} icon={StateDot}>
            {t(`plugins.status.${plugin.status}`)}
          </Badge>
          {usable &&
            (plugin.settings.length + plugin.secrets.length > 0 || settingsSlot) &&
            action(t("plugins.settings"), props.onSettings)}
          {usable && !installed && action(t("plugins.install"), props.onInstall)}
          {installed &&
            plugin.updates[0] !== undefined &&
            action(t("plugins.update", { version: plugin.updates[0] }), () =>
              props.onUpdate(plugin.updates[0] ?? ""),
            )}
          {usable &&
            installed &&
            plugin.unapproved.length > 0 &&
            action(t("plugins.approve"), props.onApprove)}
          {plugin.restorable?.available === true &&
            action(t("plugins.restoreData"), props.onRestore)}
          {usable &&
            plugin.locked !== "config" &&
            (plugin.status === "inactive" || waiting) &&
            plugin.unapproved.length === 0 &&
            action(t("plugins.activate"), props.onActivate, true, busy || blocked)}
          {plugin.status === "active" &&
            plugin.locked !== "required" &&
            action(t("plugins.deactivate"), props.onDeactivate)}
          {more.length > 0 && (
            <RowActions label={t("plugins.actionsFor", { name })} actions={more} />
          )}
        </div>
      </div>
      {plugin.description !== null && (
        <p className="text-sm">{themeLabel(plugin.description, locale)}</p>
      )}
      {plugin.locked !== null && (
        <p className="text-sm text-muted-foreground">
          {t(plugin.locked === "required" ? "plugins.lockedRequired" : "plugins.lockedConfig")}
        </p>
      )}
      {plugin.permissions.length > 0 && (
        // Open when a permission waits for approval: the admin sees which.
        <details
          className="group border-t border-border pt-3 text-sm"
          open={plugin.unapproved.length > 0}
        >
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 [&::-webkit-details-marker]:hidden">
            <span className="font-medium">{t("plugins.permissions")}</span>
            <Badge>{plugin.permissions.length}</Badge>
            {categories.map((category) => (
              <span
                key={category}
                className="rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground"
              >
                {t(`plugins.category.${category}`)}
              </span>
            ))}
            <span className="ml-auto inline-flex items-center gap-1 text-link">
              {t("plugins.permissionsDetails")}
              <ChevronDownIcon
                aria-hidden="true"
                className="size-4 transition-transform group-open:rotate-180"
              />
            </span>
          </summary>
          <div className="flex flex-col gap-2 pt-3">
            <ul className="list-disc pl-5">
              {plugin.permissions.map((permission) => (
                <li key={permission.permission}>
                  <PermissionText permission={permission} />
                  {plugin.unapproved.includes(permission.permission) && (
                    <span className="ml-2 rounded border border-warning px-1.5 text-xs">
                      {t("plugins.notApproved")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {plugin.tables.length > 0 && (
              <p className="text-muted-foreground">
                {t("plugins.tables", { tables: plugin.tables.join(", ") })}
              </p>
            )}
            {plugin.capabilities.length > 0 && (
              <p className="text-muted-foreground">
                {t("plugins.capabilities", {
                  capabilities: plugin.capabilities
                    .map((capability) => themeLabel(capability.label, locale))
                    .join(", "),
                })}
              </p>
            )}
          </div>
        </details>
      )}
      {plugin.problem !== null && (
        <p className="text-sm text-danger">
          {t("plugins.problem", { reason: `${plugin.problem.field}: ${plugin.problem.message}` })}
        </p>
      )}
      {plugin.restorable?.available === false && (
        <p className="text-sm text-muted-foreground">{t("plugins.copyUnavailable")}</p>
      )}
      {plugin.failure !== null && (
        <div className="text-sm text-danger">
          <p>{t("plugins.failure")}</p>
          {/* Plain text: the failure may quote what the plugin's module said. */}
          <p className="whitespace-pre-wrap break-words font-mono text-xs">{plugin.failure}</p>
        </div>
      )}
    </li>
  );
}

function ConfirmDialog(props: {
  pending: Pending | null;
  busy: boolean;
  onClose: () => void;
  onInstall: (plugin: PluginView) => void;
  onUpdate: (plugin: PluginView, version: string, confirm: boolean) => void;
  onRollback: (plugin: PluginView) => void;
  onRestore: (plugin: PluginView) => void;
  onDeleteVersions: (plugin: PluginView) => void;
  onActivate: (plugin: PluginView, overlap?: "replace" | "keep") => void;
  onOverlap: (plugin: PluginView, overlap: "replace" | "keep") => void;
  onDeactivate: (plugin: PluginView) => void;
  onDeactivateWithFrontPage: (plugin: PluginView, page: string) => void;
  onUninstall: (plugin: PluginView, deleteData: boolean, confirm: boolean) => void;
}) {
  const { pending, busy } = props;
  const t = useTranslate(pluginMessages);
  const td = useTranslate(definitionMessages);
  const nameOf = usePluginName();
  const locale = useLocale();
  const [deleteData, setDeleteData] = useState(false);
  const keepId = useId();
  const deleteId = useId();
  const close = () => {
    setDeleteData(false);
    props.onClose();
  };
  return (
    <Dialog open={pending !== null} onOpenChange={(open) => !open && close()}>
      {pending?.kind === "settings" && (
        <PluginSettingsDialog
          plugin={pending.plugin}
          name={nameOf(pending.plugin)}
          onClose={close}
        />
      )}
      {pending?.kind === "restore" && (
        <DialogContent>
          <DialogTitle>{t("plugins.restoreTitle", { name: nameOf(pending.plugin) })}</DialogTitle>
          <DialogDescription>
            {t("plugins.restoreHelp", {
              date: new Date(pending.takenAt).toLocaleString(locale),
              version: pending.version ?? "",
            })}
          </DialogDescription>
          <ul className="list-disc pl-5 text-sm">
            {pending.tables.map(({ table, rows }) => (
              <li key={table}>{t("plugins.tableRows", { table, count: rows })}</li>
            ))}
          </ul>
          <p role="note" className="rounded-md border border-warning p-3 text-sm">
            {t("plugins.restoreNotCopied")}
          </p>
          <DialogFooter>
            <Button variant="secondary" onClick={close}>
              {t("plugins.restoreLater")}
            </Button>
            <Button disabled={busy} onClick={() => props.onRestore(pending.plugin)}>
              {t("plugins.confirmRestore")}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
      {pending?.kind === "rollback" && (
        <DialogContent>
          <DialogTitle>
            {t("plugins.rollbackTitle", { name: nameOf(pending.plugin), version: pending.version })}
          </DialogTitle>
          <DialogDescription>{t("plugins.rollbackHelp")}</DialogDescription>
          <p className="text-sm">
            {pending.tables === "plan"
              ? pending.steps.some((step) => step.destructive)
                ? null
                : t("plugins.rollbackKeeps")
              : pending.lost > 0
                ? t("plugins.rollbackLoses", { count: pending.lost })
                : t("plugins.rollbackRestores")}
          </p>
          {pending.steps.some((step) => step.destructive) && (
            <ul className="list-disc pl-5 text-sm">
              {pending.steps
                .filter((step) => step.destructive)
                .map((step) => (
                  <li key={`${step.op}:${step.field}`}>
                    {t(step.op === "dropTable" ? "plugins.dropTable" : "plugins.dropColumn", {
                      field: step.field,
                      count: step.rows,
                    })}
                  </li>
                ))}
            </ul>
          )}
          <DialogFooter>
            <Button variant="secondary" onClick={close}>
              {t("plugins.cancel")}
            </Button>
            <Button disabled={busy} onClick={() => props.onRollback(pending.plugin)}>
              {t("plugins.confirmRollback")}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
      {pending?.kind === "deleteVersions" && (
        <DialogContent>
          <DialogTitle>
            {t("plugins.deleteVersionsTitle", { name: nameOf(pending.plugin) })}
          </DialogTitle>
          <DialogDescription>
            {pending.versions.length === 0
              ? t("plugins.deleteVersionsNone")
              : t("plugins.deleteVersionsList", { versions: pending.versions.join(", ") })}
          </DialogDescription>
          {pending.endsRollback && <p className="text-sm">{t("plugins.deleteVersionsRollback")}</p>}
          <DialogFooter>
            <Button variant="secondary" onClick={close}>
              {t("plugins.cancel")}
            </Button>
            {pending.versions.length > 0 && (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => props.onDeleteVersions(pending.plugin)}
              >
                {t("plugins.confirmDeleteVersions")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      )}
      {pending?.kind === "update" && (
        <DialogContent>
          <DialogTitle>
            {t("plugins.updateTitle", { name: nameOf(pending.plugin), version: pending.version })}
          </DialogTitle>
          <DialogDescription>
            {pending.plugin.running ? t("plugins.updateHelp") : t("plugins.updateInactive")}
          </DialogDescription>
          {pending.permissions.length > 0 && (
            <div className="text-sm">
              <p className="font-medium">{t("plugins.updatePermissions")}</p>
              <ul className="list-disc pl-5">
                {pending.permissions.map((permission) => (
                  <li key={permission.permission}>
                    <PermissionText permission={permission} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {pending.steps.some((step) => step.destructive) && (
            <div className="text-sm">
              <p className="font-medium">{t("plugins.updateSteps")}</p>
              <ul className="list-disc pl-5">
                {pending.steps
                  .filter((step) => step.destructive)
                  .map((step) => (
                    <li key={`${step.op}:${step.field}`}>
                      {t(step.op === "dropTable" ? "plugins.dropTable" : "plugins.dropColumn", {
                        field: step.field,
                        count: step.rows,
                      })}
                    </li>
                  ))}
              </ul>
            </div>
          )}
          <p role="note" className="rounded-md border border-warning p-3 text-sm">
            {t("plugins.trust")}
          </p>
          <DialogFooter>
            <Button variant="secondary" onClick={close}>
              {t("plugins.cancel")}
            </Button>
            <Button
              disabled={busy}
              onClick={() => props.onUpdate(pending.plugin, pending.version, true)}
            >
              {t("plugins.confirmUpdate")}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
      {pending?.kind === "uploaded" && (
        <DialogContent>
          <DialogTitle>
            {t("plugins.uploadedTitle", {
              name: nameOf(pending.plugin),
              version: pending.version,
            })}
          </DialogTitle>
          <DialogDescription>
            {pending.already ? t("plugins.alreadyUploaded") : t("plugins.uploadedHelp")}
          </DialogDescription>
          {pending.plugin.permissions.length > 0 && (
            <div className="text-sm">
              <p className="font-medium">{t("plugins.permissions")}</p>
              <ul className="list-disc pl-5">
                {pending.plugin.permissions.map((permission) => (
                  <li key={permission.permission}>
                    <PermissionText permission={permission} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p role="note" className="rounded-md border border-warning p-3 text-sm">
            {t("plugins.trust")}
          </p>
          {pending.plugin.status !== "available" &&
            pending.plugin.installedVersion !== pending.version && (
              <p className="text-sm">{t("plugins.uploadedInstalled")}</p>
            )}
          <DialogFooter>
            <Button variant="secondary" onClick={close}>
              {t("plugins.notNow")}
            </Button>
            {pending.plugin.status === "available" && pending.plugin.problem === null && (
              <Button disabled={busy} onClick={() => props.onInstall(pending.plugin)}>
                {t("plugins.install")}
              </Button>
            )}
            {pending.plugin.updates.includes(pending.version) && (
              <Button
                disabled={busy}
                onClick={() => props.onUpdate(pending.plugin, pending.version, false)}
              >
                {t("plugins.update", { version: pending.version })}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      )}
      {pending?.kind === "activate" && (
        <DialogContent>
          <DialogTitle>
            {t("plugins.confirmTablesTitle", { name: nameOf(pending.plugin) })}
          </DialogTitle>
          <DialogDescription>{t("plugins.confirmTables")}</DialogDescription>
          <ul className="list-disc pl-5 text-sm">
            {pending.steps
              .filter((step) => step.destructive)
              .map((step) => (
                <li key={`${step.op}:${step.field}`}>
                  {t(step.op === "dropTable" ? "plugins.dropTable" : "plugins.dropColumn", {
                    field: step.field,
                    count: step.rows,
                  })}
                </li>
              ))}
          </ul>
          <DialogFooter>
            <Button variant="secondary" onClick={close}>
              {t("plugins.cancel")}
            </Button>
            <Button
              disabled={busy}
              onClick={() => props.onActivate(pending.plugin, pending.overlap)}
            >
              {t("plugins.confirmActivate")}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
      {pending?.kind === "overlap" && (
        <DialogContent>
          <DialogTitle>{t("plugins.overlapTitle", { name: nameOf(pending.plugin) })}</DialogTitle>
          <DialogDescription>{t("plugins.overlapIntro")}</DialogDescription>
          <ul className="list-disc pl-5 text-sm">
            {pending.overlaps.map((overlap) => (
              <li key={overlap.plugin}>
                {t("plugins.overlapKeys", {
                  name: nameOf(pending.plugin),
                  other: themeLabel(overlap.label, locale),
                  keys: overlap.keys.join(", "),
                })}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">
            {t("plugins.overlapKeep", { name: nameOf(pending.plugin) })}
          </p>
          <DialogFooter>
            <Button variant="secondary" onClick={close}>
              {t("plugins.cancel")}
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => props.onOverlap(pending.plugin, "keep")}
            >
              {t("plugins.overlapKeepButton")}
            </Button>
            <Button disabled={busy} onClick={() => props.onOverlap(pending.plugin, "replace")}>
              {t("plugins.overlapReplace", {
                others: pending.overlaps
                  .map((overlap) => themeLabel(overlap.label, locale))
                  .join(", "),
              })}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
      {pending?.kind === "deactivate" && (
        <DeactivateDialog
          pending={pending}
          busy={busy}
          name={nameOf(pending.plugin)}
          onClose={close}
          onDeactivate={props.onDeactivate}
          onDeactivateWithFrontPage={props.onDeactivateWithFrontPage}
        />
      )}
      {pending?.kind === "uninstall" && (
        <DialogContent>
          <DialogTitle>{t("plugins.uninstallTitle", { name: nameOf(pending.plugin) })}</DialogTitle>
          {pending.tables === null ? (
            <>
              <DialogDescription>{t("plugins.uninstallChoose")}</DialogDescription>
              <fieldset className="flex flex-col gap-2 text-sm">
                <legend className="sr-only">{t("plugins.uninstallData")}</legend>
                <label htmlFor={keepId} className="flex items-center gap-2">
                  <input
                    id={keepId}
                    type="radio"
                    name="plugin-data"
                    checked={!deleteData}
                    onChange={() => setDeleteData(false)}
                  />
                  {t("plugins.keepData")}
                </label>
                <label htmlFor={deleteId} className="flex items-center gap-2">
                  <input
                    id={deleteId}
                    type="radio"
                    name="plugin-data"
                    checked={deleteData}
                    onChange={() => setDeleteData(true)}
                  />
                  {t("plugins.deleteData")}
                </label>
              </fieldset>
            </>
          ) : (
            <>
              <DialogDescription>{t("plugins.deleteDataConfirm")}</DialogDescription>
              <ul className="list-disc pl-5 text-sm">
                {pending.tables.map(({ table, rows }) => (
                  <li key={table}>{t("plugins.tableRows", { table, count: rows })}</li>
                ))}
                {pending.settings.length > 0 && (
                  <li>{t("plugins.settingRows", { count: pending.settings.length })}</li>
                )}
                {pending.jobs > 0 && <li>{t("plugins.jobRows", { count: pending.jobs })}</li>}
                {pending.redirects > 0 && (
                  <li>{t("plugins.redirectRows", { count: pending.redirects })}</li>
                )}
              </ul>
              {pending.content.length > 0 && (
                <ul className="list-disc pl-5 text-sm">
                  {pending.content.map(({ collection, entries }) => (
                    <li key={collection}>
                      {td("plugins.contentKept", { count: entries, collection })}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <DialogFooter>
            <Button variant="secondary" onClick={close}>
              {t("plugins.cancel")}
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                props.onUninstall(
                  pending.plugin,
                  pending.tables !== null || deleteData,
                  pending.tables !== null,
                )
              }
            >
              {pending.tables === null ? t("plugins.uninstall") : t("plugins.confirmDelete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

export const PluginsRoute = createLazyRoute("/session/plugins")({ component: Plugins });

/**
 * The dry run of a deactivation: entries whose blocks will not show, the
 * addresses that stop working, and, when `/` would be left empty, a page to
 * make the front page in the same step (ADR 0036, ADR 0044, ADR 0046).
 */
function DeactivateDialog(props: {
  pending: Extract<Pending, { kind: "deactivate" }>;
  busy: boolean;
  name: string;
  onClose: () => void;
  onDeactivate: (plugin: PluginView) => void;
  onDeactivateWithFrontPage: (plugin: PluginView, page: string) => void;
}) {
  const { pending, busy } = props;
  const t = useTranslate(pluginMessages);
  const id = useId();
  const [page, setPage] = useState<string | null>(null);
  const collections = useQuery(collectionsQuery);
  const taxonomies = useQuery(taxonomiesQuery);
  const labelOf = (kind: "collection" | "taxonomy", slug: string) =>
    ((kind === "collection" ? collections.data : taxonomies.data)?.items ?? []).find(
      (item) => item.definition.slug === slug,
    )?.definition.labels.plural ?? slug;
  const lost = pending.routes.filter((item) => item.paths > 0);
  const emptied = pending.frontPage === "emptied";
  return (
    <DialogContent>
      <DialogTitle>{t("plugins.deactivateTitle", { name: props.name })}</DialogTitle>
      <DialogDescription>{t("plugins.deactivateIntro")}</DialogDescription>
      <ul className="list-disc pl-5 text-sm">
        {pending.blockUses > 0 && <li>{t("plugins.blockUses", { count: pending.blockUses })}</li>}
        {lost.map((item) => (
          <li key={`${item.kind}:${item.slug}`}>
            {t("plugins.routesLost", { label: labelOf(item.kind, item.slug), count: item.paths })}
          </li>
        ))}
      </ul>
      {emptied && (
        <div className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm">
          <p role="status" className="font-medium">
            {t("plugins.frontPageEmptied", { name: props.name })}
          </p>
          <FrontPageChoice
            id={`${id}-front`}
            label={t("plugins.frontPageChoice")}
            typeLabel={t("plugins.frontPageType")}
            leaving={pending.routes
              .filter((item) => item.kind === "collection")
              .map((item) => item.slug)}
            value={page}
            onChange={setPage}
            disabled={busy}
          />
        </div>
      )}
      <DialogFooter>
        <Button variant="secondary" onClick={props.onClose}>
          {t("plugins.cancel")}
        </Button>
        {emptied ? (
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => props.onDeactivate(pending.plugin)}
            >
              {t("plugins.deactivateAnyway")}
            </Button>
            <Button
              disabled={busy || page === null}
              onClick={() => page !== null && props.onDeactivateWithFrontPage(pending.plugin, page)}
            >
              {t("plugins.useFrontPage")}
            </Button>
          </>
        ) : (
          <Button disabled={busy} onClick={() => props.onDeactivate(pending.plugin)}>
            {t("plugins.confirmDeactivate")}
          </Button>
        )}
      </DialogFooter>
    </DialogContent>
  );
}
