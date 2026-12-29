import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Input,
  themeLabel,
  useLocale,
  useTranslate,
} from "@coreleaf/admin-ui";
import {
  type ActivateThemeResponse,
  type AppearanceTheme,
  type AppearanceToken,
  type AppearanceTokensResponse,
  api,
  type DeleteThemeVersionsResponse,
  type FieldErrors,
  fieldErrors,
  type ThemeVersionResponse,
  themeUploadsApi,
} from "@coreleaf/sdk";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createLazyRoute, getRouteApi, Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { cms } from "../client.ts";
import { useIssueText } from "../issues.ts";
import { coreMessages } from "../messages.ts";
import {
  type AppearanceSection,
  appearanceSections,
  appearanceSettingsQuery,
  appearanceThemesQuery,
  appearanceTokensQuery,
  collectionsQuery,
} from "../queries.ts";
import { PackageUpload } from "../settings/package-upload.tsx";
import { uploadMessages } from "../settings/upload-messages.ts";
import { ThemeSettings } from "./appearance-settings.tsx";
import { LeaveGuard } from "./form-screen.tsx";

const route = getRouteApi("/session/appearance/$section");

const SECTION_LABELS = {
  theme: "appearance.sectionTheme",
  tokens: "appearance.sectionTokens",
  settings: "appearance.sectionSettings",
} as const satisfies Record<AppearanceSection, string>;

const NO_ERRORS: FieldErrors = { fields: {}, form: [] };

/** Appearance: the theme and its tokens (`theme:manage`); menus are their own screen since the redesign. */
function Appearance() {
  const t = useTranslate(coreMessages);
  const { section } = route.useParams();
  const { me } = route.useRouteContext();
  // Theme settings only when the active theme declares some (ADR 0058).
  const declared = useQuery(appearanceSettingsQuery).data?.settings.length ?? 0;
  const sections = appearanceSections(me.capabilities).filter(
    (name) => name !== "settings" || declared > 0 || section === "settings",
  );
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">{t("nav.appearance")}</h1>
      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        <nav aria-label={t("appearance.sections")} className="md:w-44 md:shrink-0">
          <ul className="flex flex-wrap gap-1 md:flex-col">
            {sections.map((name) => (
              <li key={name}>
                <Link
                  to="/appearance/$section"
                  params={{ section: name }}
                  className="block rounded-md px-3 py-1.5 text-sm hover:bg-muted aria-[current=page]:bg-muted aria-[current=page]:font-medium"
                >
                  {t(SECTION_LABELS[name])}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex min-w-0 max-w-2xl flex-1 flex-col gap-6">
          {section === "theme" ? (
            <Themes />
          ) : section === "settings" ? (
            <ThemeSettings />
          ) : (
            <Tokens />
          )}
        </div>
      </div>
    </section>
  );
}

/** The error of a request, as text: an issue's translation, or the error's message. */
function useErrorText() {
  const issueText = useIssueText();
  return (error: unknown): string[] => {
    const { fields, form } = fieldErrors(error);
    return [...Object.values(fields).flat(), ...form].map((issue) =>
      issue.code === "unknown" || issue.code === "internal_error"
        ? issue.message
        : issueText(issue),
    );
  };
}

const themeName = (theme: AppearanceTheme) => theme.name ?? theme.source;

/** A theme with its version, as the dialogs name it: "Aurora 1.2.0". */
const themeWithVersion = (theme: AppearanceTheme) =>
  theme.uploaded && theme.version !== null
    ? `${themeName(theme)} ${theme.version}`
    : themeName(theme);

/** The dry run of another version of an uploaded theme, or of deleting its previous ones. */
type VersionChange =
  | {
      kind: "update" | "rollback";
      theme: AppearanceTheme;
      result: Extract<ThemeVersionResponse, { status: "preview" }>;
    }
  | {
      kind: "delete";
      theme: AppearanceTheme;
      result: Extract<DeleteThemeVersionsResponse, { status: "needsConfirmation" }>;
    };

function Themes() {
  const t = useTranslate(coreMessages);
  const queryClient = useQueryClient();
  const errorText = useErrorText();
  const { data } = useSuspenseQuery(appearanceThemesQuery);
  const collections = useQuery(collectionsQuery).data?.items;
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{
    theme: AppearanceTheme;
    result: Extract<ActivateThemeResponse, { status: "preview" }>;
  } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [done, setDone] = useState<{ name: string; notices: string[] } | null>(null);
  const [uploaded, setUploaded] = useState<{
    name: string;
    version: string;
    already: boolean;
  } | null>(null);
  const { me } = route.useRouteContext();
  const canInstall = me.capabilities.includes("plugins:install");
  const uploads = data.allowUploads && canInstall;
  const [change, setChange] = useState<VersionChange | null>(null);
  const reasonId = useId();
  const tu = useTranslate(uploadMessages);
  const locale = useLocale();
  const active = data.themes.find((theme) => theme.active);
  const fellBack = active !== undefined && data.requested !== active.name;
  const collectionLabel = (slug: string) =>
    collections?.find(({ definition }) => definition.slug === slug)?.definition.labels.plural ??
    slug;
  const templateLabel = (collection: string, template: string) => {
    const offered = active?.namedTemplates[collection]?.find(({ name }) => name === template);
    return offered === undefined ? template : themeLabel(offered, locale);
  };

  // Nothing of the theme runs: it is kept and listed, to activate (ADR 0044).
  async function upload(file: File) {
    setBusy(true);
    setErrors([]);
    setDone(null);
    setUploaded(null);
    try {
      const result = await cms.request(themeUploadsApi.upload, {
        body: file,
        contentType: "application/zip",
      });
      queryClient.setQueryData(appearanceThemesQuery.queryKey, result.themes);
      setUploaded({
        name: result.theme,
        version: result.version,
        already: result.status === "alreadyStored",
      });
    } catch (error) {
      setErrors(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  /** Applies or asks about another version; a theme's versions change only with `plugins:install`. */
  async function switchVersion(
    kind: "update" | "rollback",
    theme: AppearanceTheme,
    version: string | undefined,
    confirm: boolean,
  ) {
    setBusy(true);
    setErrors([]);
    setDone(null);
    setUploaded(null);
    try {
      const body = { theme: theme.name ?? theme.source, version, confirm };
      const result = await cms.request(themeUploadsApi[kind], { body });
      if (result.status === "preview") {
        setChange({ kind, theme, result });
        return;
      }
      setChange(null);
      queryClient.setQueryData(appearanceThemesQuery.queryKey, result.themes);
      await Promise.all(
        [["appearance"], ["system"], ["templates"]].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
    } catch (error) {
      setChange(null);
      setErrors(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function deleteVersions(theme: AppearanceTheme, confirm: boolean) {
    setBusy(true);
    setErrors([]);
    try {
      const result = await cms.request(themeUploadsApi.deleteVersions, {
        body: { theme: theme.name ?? theme.source, confirm },
      });
      if (result.status === "needsConfirmation") {
        setChange({ kind: "delete", theme, result });
        return;
      }
      setChange(null);
      queryClient.setQueryData(appearanceThemesQuery.queryKey, result.themes);
    } catch (error) {
      setChange(null);
      setErrors(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function activate(theme: AppearanceTheme, confirm: boolean) {
    setBusy(true);
    setErrors([]);
    setDone(null);
    setUploaded(null);
    try {
      const result = await cms.request(api.appearance.activate, {
        body: { theme: theme.name ?? theme.source, confirm },
      });
      if (result.status === "preview") {
        setPreview({ theme, result });
        return;
      }
      setPreview(null);
      queryClient.setQueryData(appearanceThemesQuery.queryKey, result.themes);
      setDone({ name: themeName(theme), notices: result.notices });
      await Promise.all(
        [["appearance"], ["system"], ["templates"]].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
    } catch (error) {
      setPreview(null);
      setErrors(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {data.locked && (
        <p role="note" className="rounded-md border border-border p-3 text-sm">
          {t("appearance.locked")}
        </p>
      )}
      {data.restartRequired && (
        <p role="alert" className="rounded-md border border-warning p-3 text-sm">
          {t("appearance.restartRequired")}
        </p>
      )}
      {fellBack && (
        <p role="alert" className="rounded-md border border-warning p-3 text-sm">
          {t("appearance.fallback", { name: data.requested })}
        </p>
      )}
      {uploads && (
        <>
          <PackageUpload
            label={tu("appearance.uploadLabel")}
            help={tu("appearance.uploadHelp")}
            button={tu("appearance.uploadButton")}
            busy={busy}
            onUpload={upload}
          />
          <p role="note" className="rounded-md border border-warning p-3 text-sm">
            {tu("appearance.uploadTrust")}
          </p>
        </>
      )}
      {errors.length > 0 && (
        <div role="alert" className="rounded-md border border-danger p-3 text-sm">
          {errors.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      )}
      {uploaded !== null && (
        <p role="status" className="rounded-md border border-border p-3 text-sm">
          {tu(uploaded.already ? "appearance.alreadyUploaded" : "appearance.uploaded", {
            name: uploaded.name,
            version: uploaded.version,
          })}
        </p>
      )}
      {done !== null && (
        <div role="status" className="rounded-md border border-border p-3 text-sm">
          <p>{t("appearance.activated", { name: done.name })}</p>
          {done.notices.length > 0 && (
            <>
              <p>{t("appearance.notices")}</p>
              <ul className="list-disc pl-5">
                {done.notices.map((notice) => (
                  // Plain text: a notice may quote what a theme's module said.
                  <li key={notice} className="font-mono text-xs whitespace-pre-wrap">
                    {notice}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      <ul className="flex flex-col gap-3">
        {data.themes.map((theme) => (
          <li
            key={theme.source}
            className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-border bg-surface p-4"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <p className="font-medium">
                {themeName(theme)}
                {theme.version !== null && (
                  <span className="text-muted-foreground"> {theme.version}</span>
                )}
                {theme.uploaded && (
                  <span className="ml-2 text-xs text-muted-foreground">
                    {tu("appearance.uploadedBadge")}
                  </span>
                )}
              </p>
              <p className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                {theme.active && (
                  <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">
                    {t("appearance.active")}
                  </span>
                )}
                {theme.base && <span>{t("appearance.base")}</span>}
              </p>
              {theme.problem !== null && (
                <p className="text-sm text-danger">
                  {t("appearance.cannotUse", {
                    reason: `${theme.problem.field}: ${theme.problem.message}`,
                  })}
                </p>
              )}
            </div>
            <ThemeActions
              theme={theme}
              busy={busy}
              locked={data.locked}
              canInstall={canInstall}
              reasonId={`${reasonId}-${theme.source}`}
              onActivate={() => void activate(theme, false)}
              onUpdate={(version) => void switchVersion("update", theme, version, false)}
              onRollback={() => void switchVersion("rollback", theme, undefined, false)}
              onDeleteVersions={() => void deleteVersions(theme, false)}
            />
          </li>
        ))}
      </ul>
      <Dialog open={preview !== null} onOpenChange={(open) => !open && setPreview(null)}>
        {preview !== null && (
          <DialogContent>
            <DialogTitle>
              {t("appearance.confirmTitle", { name: themeWithVersion(preview.theme) })}
            </DialogTitle>
            <DialogDescription>
              {preview.result.templates.length === 0
                ? t("appearance.confirmNoChanges")
                : t("appearance.confirmTemplates")}
            </DialogDescription>
            {preview.result.unassignedLocations.length > 0 && (
              <div className="text-sm">
                <p>{t("appearance.confirmLocations")}</p>
                <ul className="list-disc pl-5">
                  {preview.result.unassignedLocations.map((location) => (
                    <li key={location.name}>{themeLabel(location, locale)}</li>
                  ))}
                </ul>
              </div>
            )}
            {preview.result.templates.length > 0 && (
              <ul className="list-disc pl-5 text-sm">
                {preview.result.templates.map(({ collection, template, count }) => (
                  <li key={`${collection}/${template}`}>
                    {t("appearance.confirmTemplate", {
                      count,
                      collection: collectionLabel(collection),
                      template: templateLabel(collection, template),
                    })}
                  </li>
                ))}
              </ul>
            )}
            <DialogFooter>
              <Button variant="secondary" onClick={() => setPreview(null)}>
                {t("appearance.cancel")}
              </Button>
              <Button disabled={busy} onClick={() => void activate(preview.theme, true)}>
                {t("appearance.confirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
      <VersionDialog
        change={change}
        busy={busy}
        collectionLabel={collectionLabel}
        templateLabel={templateLabel}
        onClose={() => setChange(null)}
        onConfirm={(pending) =>
          pending.kind === "delete"
            ? void deleteVersions(pending.theme, true)
            : void switchVersion(pending.kind, pending.theme, pending.result.to, true)
        }
      />
    </>
  );
}

/**
 * A theme's actions: activate it, and an uploaded one's versions (ADR 0044).
 * What runs uploaded code that never ran needs `plugins:install`: shown
 * disabled with the reason, not hidden.
 */
function ThemeActions(props: {
  theme: AppearanceTheme;
  busy: boolean;
  locked: boolean;
  canInstall: boolean;
  reasonId: string;
  onActivate: () => void;
  onUpdate: (version: string) => void;
  onRollback: () => void;
  onDeleteVersions: () => void;
}) {
  const t = useTranslate(coreMessages);
  const tu = useTranslate(uploadMessages);
  const { theme, busy, canInstall, reasonId } = props;
  const { versions } = theme;
  const [update] = versions.updates;
  const activationBlocked = versions.activationRunsNewCode && !canInstall;
  const versionActions =
    theme.uploaded &&
    (update !== undefined || versions.rollback !== null || versions.previousVersions.length > 0);
  const needsReason = !canInstall && (activationBlocked || versionActions);
  const name = themeName(theme);
  const described = needsReason ? reasonId : undefined;
  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap justify-end gap-2">
        {!theme.active && theme.problem === null && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy || props.locked || activationBlocked}
            aria-label={`${t("appearance.activate")} ${name}`}
            aria-describedby={activationBlocked ? described : undefined}
            onClick={props.onActivate}
          >
            {t("appearance.activate")}
          </Button>
        )}
        {theme.uploaded && update !== undefined && (
          <Button
            type="button"
            size="sm"
            disabled={busy || !canInstall}
            aria-label={`${tu("appearance.update", { version: update })} ${name}`}
            aria-describedby={described}
            onClick={() => props.onUpdate(update)}
          >
            {tu("appearance.update", { version: update })}
          </Button>
        )}
        {theme.uploaded && versions.rollback !== null && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy || !canInstall}
            aria-label={`${tu("appearance.rollback", { version: versions.rollback })} ${name}`}
            aria-describedby={described}
            onClick={props.onRollback}
          >
            {tu("appearance.rollback", { version: versions.rollback })}
          </Button>
        )}
        {theme.uploaded && versions.previousVersions.length > 0 && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy || !canInstall}
            aria-label={`${tu("appearance.deleteVersions")} ${name}`}
            aria-describedby={described}
            onClick={props.onDeleteVersions}
          >
            {tu("appearance.deleteVersions")}
          </Button>
        )}
      </div>
      {needsReason && (
        <p id={reasonId} className="max-w-xs text-right text-xs text-muted-foreground">
          {tu("appearance.needsInstall")}
        </p>
      )}
    </div>
  );
}

function VersionDialog(props: {
  change: VersionChange | null;
  busy: boolean;
  collectionLabel: (slug: string) => string;
  templateLabel: (collection: string, template: string) => string;
  onClose: () => void;
  onConfirm: (change: VersionChange) => void;
}) {
  const tu = useTranslate(uploadMessages);
  const locale = useLocale();
  const { change } = props;
  return (
    <Dialog open={change !== null} onOpenChange={(open) => !open && props.onClose()}>
      {change?.kind === "delete" && (
        <DialogContent>
          <DialogTitle>
            {tu("appearance.deleteVersionsTitle", { name: themeName(change.theme) })}
          </DialogTitle>
          <DialogDescription>
            {change.result.versions.length === 0
              ? tu("appearance.deleteVersionsNone")
              : tu("appearance.deleteVersionsList", {
                  versions: change.result.versions.join(", "),
                })}
          </DialogDescription>
          {change.result.endsRollback && (
            <p className="text-sm">{tu("appearance.deleteVersionsRollback")}</p>
          )}
          <DialogFooter>
            <Button variant="secondary" onClick={props.onClose}>
              {tu("appearance.cancelVersion")}
            </Button>
            {change.result.versions.length > 0 && (
              <Button disabled={props.busy} onClick={() => props.onConfirm(change)}>
                {tu("appearance.confirmDeleteVersions")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      )}
      {change !== null && change.kind !== "delete" && (
        <DialogContent>
          <DialogTitle>
            {tu("appearance.versionTitle", {
              name: themeName(change.theme),
              version: change.result.to,
            })}
          </DialogTitle>
          <DialogDescription>
            {tu(change.theme.active ? "appearance.versionHelp" : "appearance.versionHelpInactive")}
          </DialogDescription>
          {change.result.templates.length === 0 &&
            change.result.unassignedLocations.length === 0 &&
            change.result.tokens.length === 0 && (
              <p className="text-sm">{tu("appearance.versionNoChanges")}</p>
            )}
          {change.result.templates.length > 0 && (
            <ul className="list-disc pl-5 text-sm">
              {change.result.templates.map(({ collection, template, count }) => (
                <li key={`${collection}/${template}`}>
                  {tu("appearance.versionTemplate", {
                    count,
                    collection: props.collectionLabel(collection),
                    template: props.templateLabel(collection, template),
                  })}
                </li>
              ))}
            </ul>
          )}
          {change.result.unassignedLocations.length > 0 && (
            <div className="text-sm">
              <p>{tu("appearance.versionLocations")}</p>
              <ul className="list-disc pl-5">
                {change.result.unassignedLocations.map((location) => (
                  <li key={location.name}>{themeLabel(location, locale)}</li>
                ))}
              </ul>
            </div>
          )}
          {change.result.tokens.length > 0 && (
            <div className="text-sm">
              <p>{tu("appearance.versionTokens")}</p>
              <ul className="list-disc pl-5">
                {change.result.tokens.map((token) => (
                  <li key={token}>
                    <code>{token}</code>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter>
            <Button variant="secondary" onClick={props.onClose}>
              {tu("appearance.cancelVersion")}
            </Button>
            <Button disabled={props.busy} onClick={() => props.onConfirm(change)}>
              {tu("appearance.confirmVersion", { version: change.result.to })}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

type Typography = { font: string; weight?: number | undefined };
type Override = string | Typography;
/** The overrides being edited, by `group.name`; a token left out uses its default. */
type Draft = Record<string, Override>;

const keyOf = (token: AppearanceToken) => `${token.group}.${token.name}`;

function draftOf(data: AppearanceTokensResponse): Draft {
  const draft: Draft = {};
  for (const token of data.tokens) {
    if (token.override !== null) draft[keyOf(token)] = token.override;
  }
  return draft;
}

function overridesOf(draft: Draft) {
  const overrides: {
    colors?: Record<string, string>;
    spacing?: Record<string, string>;
    typography?: Record<string, Typography>;
  } = {};
  for (const [key, value] of Object.entries(draft)) {
    const [group, name] = key.split(/\.(.*)/s) as [string, string];
    if (group === "typography" && typeof value === "object") {
      overrides.typography = { ...overrides.typography, [name]: value };
    } else if ((group === "colors" || group === "spacing") && typeof value === "string") {
      overrides[group] = { ...overrides[group], [name]: value };
    }
  }
  return overrides;
}

/** A `#rrggbb` the color input can show; other forms leave it at black. */
function pickerValue(value: string): string {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
  if (short !== null) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  const long = /^#([0-9a-f]{6})[0-9a-f]{2}$/i.exec(value);
  if (long !== null) return `#${long[1]}`.toLowerCase();
  // cms-allow-color: the color input's value for a theme token, not a color of the admin.
  return "#000000";
}

const shown = (value: Override) =>
  typeof value === "string"
    ? value
    : `${value.font}${value.weight === undefined ? "" : ` ${value.weight}`}`;

function Tokens() {
  const t = useTranslate(coreMessages);
  const queryClient = useQueryClient();
  const issueText = useIssueText();
  const errorText = useErrorText();
  const { data } = useSuspenseQuery(appearanceTokensQuery);
  const [draft, setDraft] = useState<Draft>(() => draftOf(data));
  const [errors, setErrors] = useState<FieldErrors>(NO_ERRORS);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string[] | null>(null);
  const dirty = JSON.stringify(overridesOf(draft)) !== JSON.stringify(overridesOf(draftOf(data)));

  function set(key: string, value: Override | undefined) {
    setSaved(null);
    setErrors((current) => {
      const fields = { ...current.fields };
      delete fields[`overrides.${key}`];
      return { ...current, fields };
    });
    setDraft((current) => {
      const next = { ...current };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });
  }

  async function save() {
    setBusy(true);
    setErrors(NO_ERRORS);
    setFormErrors([]);
    try {
      const result = await cms.request(api.appearance.updateTokens, {
        body: { overrides: overridesOf(draft) },
      });
      const { notices, ...tokens } = result;
      queryClient.setQueryData(appearanceTokensQuery.queryKey, tokens);
      setDraft(draftOf(tokens));
      setSaved(notices);
    } catch (error) {
      const mapped = fieldErrors(error);
      if (Object.keys(mapped.fields).length > 0) setErrors(mapped);
      else setFormErrors(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  const groups = (["colors", "spacing", "typography"] as const)
    .map((group) => ({ group, tokens: data.tokens.filter((token) => token.group === group) }))
    .filter(({ tokens }) => tokens.length > 0);

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <LeaveGuard dirty={dirty} />
      <p className="text-sm text-muted-foreground">
        {t("appearance.tokensOf", { name: data.theme })}
      </p>
      {data.locked && (
        <p role="note" className="rounded-md border border-border p-3 text-sm">
          {t("appearance.tokensLocked")}
        </p>
      )}
      {data.ignored.length > 0 && (
        <div role="note" className="rounded-md border border-warning p-3 text-sm">
          <p>{t("appearance.ignored")}</p>
          <ul className="list-disc pl-5">
            {data.ignored.map((key) => (
              <li key={key}>
                <code>{key}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
      {groups.map(({ group, tokens }) => (
        <fieldset key={group} className="flex flex-col gap-4 rounded-md border border-border p-4">
          <legend className="px-1 text-sm font-semibold">{t(`appearance.${group}`)}</legend>
          {tokens.map((token) => (
            <TokenRow
              key={keyOf(token)}
              token={token}
              fonts={data.fonts}
              value={draft[keyOf(token)]}
              locked={data.locked}
              issues={(errors.fields[`overrides.${keyOf(token)}`] ?? []).map(issueText)}
              onChange={(value) => set(keyOf(token), value)}
            />
          ))}
        </fieldset>
      ))}
      {formErrors.length > 0 && (
        <div role="alert" className="text-sm text-danger">
          {formErrors.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      )}
      {!data.locked && (
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={busy || !dirty}>
            {busy ? t("appearance.saving") : t("appearance.save")}
          </Button>
          {saved !== null && (
            <div role="status" className="text-sm text-muted-foreground">
              <p>{t("appearance.saved")}</p>
              {saved.map((notice) => (
                <p key={notice} className="font-mono text-xs whitespace-pre-wrap">
                  {notice}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </form>
  );
}

function TokenRow({
  token,
  fonts,
  value,
  locked,
  issues,
  onChange,
}: {
  token: AppearanceToken;
  fonts: AppearanceTokensResponse["fonts"];
  value: Override | undefined;
  locked: boolean;
  issues: string[];
  onChange(value: Override | undefined): void;
}) {
  const t = useTranslate(coreMessages);
  const locale = useLocale();
  const id = useId();
  const current = value ?? token.default;
  // The theme's label in the admin's language, or the token's name.
  const name = token.label === null ? token.name : themeLabel(token.label, locale);
  const describedBy = `${id}-default${issues.length > 0 ? ` ${id}-errors` : ""}`;
  return (
    <div className="flex flex-col gap-2" data-token={keyOf(token)}>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          {name}
        </label>
        {!locked && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={value === undefined}
            aria-label={t("appearance.resetLabel", { name })}
            onClick={() => onChange(undefined)}
          >
            {t("appearance.reset")}
          </Button>
        )}
      </div>
      {token.group === "colors" && typeof current === "string" && (
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label={t("appearance.pick", { name })}
            className="h-9 w-12 shrink-0 cursor-pointer rounded-md border border-border bg-surface"
            value={pickerValue(current)}
            disabled={locked}
            onChange={(e) => onChange(e.target.value)}
          />
          <Input
            id={id}
            value={current}
            disabled={locked}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={describedBy}
            {...(issues.length > 0 && { "aria-invalid": true })}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      )}
      {token.group === "spacing" && typeof current === "string" && (
        <Input
          id={id}
          value={current}
          disabled={locked}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={describedBy}
          {...(issues.length > 0 && { "aria-invalid": true })}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {token.group === "typography" && typeof current === "object" && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            id={id}
            className="h-9 rounded-md border border-border bg-surface px-3 text-sm"
            value={current.font}
            disabled={locked}
            aria-describedby={describedBy}
            onChange={(e) =>
              onChange({
                font: e.target.value,
                ...(current.weight !== undefined && { weight: current.weight }),
              })
            }
          >
            {fonts.map((font) => (
              <option key={font.id} value={font.id}>
                {themeLabel(font, locale)}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor={`${id}-weight`}>
            {t("appearance.weight")}
          </label>
          <select
            id={`${id}-weight`}
            className="h-9 rounded-md border border-border bg-surface px-3 text-sm"
            value={current.weight ?? ""}
            disabled={locked}
            onChange={(e) =>
              onChange({
                font: current.font,
                ...(e.target.value !== "" && { weight: Number(e.target.value) }),
              })
            }
          >
            <option value="">{t("appearance.weightDefault")}</option>
            {[100, 200, 300, 400, 500, 600, 700, 800, 900].map((weight) => (
              <option key={weight} value={weight}>
                {weight}
              </option>
            ))}
          </select>
        </div>
      )}
      <p id={`${id}-default`} className="text-xs text-muted-foreground">
        {t("appearance.default", { value: shown(token.default) })}
        {token.group === "colors" && ` ${t("appearance.colorHelp")}`}
      </p>
      {issues.length > 0 && (
        <div id={`${id}-errors`} className="text-sm text-danger">
          {issues.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      )}
    </div>
  );
}

export const AppearanceRoute = createLazyRoute("/session/appearance/$section")({
  component: Appearance,
});
