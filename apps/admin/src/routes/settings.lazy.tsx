import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Combobox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Input,
  Label,
  type Translate,
  useLocale,
  useTranslate,
} from "@coreleaf/admin-ui";
import { MEDIA_MIME_TYPES, type MediaMimeType, pluginSettingKey } from "@coreleaf/schema";
import {
  api,
  type FieldErrors,
  fieldErrors,
  type Setting,
  type SettingsResponse,
  type SiteResponse,
} from "@coreleaf/sdk";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createLazyRoute, getRouteApi } from "@tanstack/react-router";
import { CircleCheck } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { cms } from "../client.ts";
import { ImageChoice } from "../form/image-choice.tsx";
import { useIssueText } from "../issues.ts";
import { languageName, languageOptions } from "../languages.ts";
import { coreMessages } from "../messages.ts";
import { PageHeader } from "../page-header.tsx";
import {
  collectionsQuery,
  configStatusQuery,
  type SettingsSection,
  settingsQuery,
  siteQuery,
} from "../queries.ts";
import { BackupsSettings } from "../settings/backups.tsx";
import { ConfigFiles } from "../settings/config-files.tsx";
import { EmailSettings } from "../settings/email.tsx";
import { ReadingSettings } from "../settings/reading.tsx";
import { SecretRow } from "../settings/secret-row.tsx";
import { SocialLinks, socialDrafts } from "../settings/social-links.tsx";
import { System } from "../settings/system.tsx";
import {
  bytesToMegabytes,
  type ContentChanges,
  changedValues,
  contentChanges,
  examplePath,
  inaccessibleSecrets,
  insertText,
  megabytesToBytes,
  PERMALINK_KEYS,
  PERMALINK_PRESETS,
  type PermalinkChoice,
  type PermalinkSample,
  permalinkChoice,
  permalinkProblems,
  plainValues,
  type SettingValues,
} from "../settings-form.ts";
import { LeaveGuard } from "./form-screen.tsx";

const NO_ERRORS: FieldErrors = { fields: {}, form: [] };

/** Suggestions for the time zone: the browser's zones and UTC; any IANA name is accepted. */
const TIME_ZONES = ["UTC", ...Intl.supportedValuesOf("timeZone")];

type T = Translate<(typeof coreMessages)["catalogs"]["en"]>;

const route = getRouteApi("/session/settings/$section");
const session = getRouteApi("/session");

const SECTION_LABELS = {
  general: "settings.sectionGeneral",
  social: "settings.sectionSocial",
  reading: "settings.sectionReading",
  language: "settings.sectionLanguage",
  links: "settings.sectionLinks",
  media: "settings.sectionMedia",
  secrets: "settings.sectionSecrets",
  config: "settings.sectionConfig",
  system: "settings.sectionSystem",
  email: "settings.sectionEmail",
  backups: "settings.sectionBackups",
} as const satisfies Record<SettingsSection, string>;

/** Each section's description, under its title, as Settings' index shows it. */
const SECTION_DESCRIPTIONS = {
  general: "settings.aboutGeneral",
  social: "settings.aboutSocial",
  reading: "settings.aboutReading",
  language: "settings.aboutLanguage",
  links: "settings.aboutLinks",
  media: "settings.aboutMedia",
  secrets: "settings.aboutSecrets",
  config: "settings.aboutConfig",
  system: "settings.aboutSystem",
  email: "settings.aboutEmail",
  backups: "settings.aboutBackups",
} as const satisfies Record<SettingsSection, string>;

/** The site's settings, written by hand for the core (phase 4 may generate them, ADR 0025). */
function Settings() {
  const { me } = session.useRouteContext();
  const { section } = route.useParams();
  // Only the sections of `config:manage`: no settings to load nor to edit.
  if (!me.capabilities.includes("settings:manage")) {
    return (
      <section className="flex max-w-3xl flex-col gap-6">
        <SettingsHeading />
        {section === "config" && <ConfigFiles />}
      </section>
    );
  }
  return <SettingsWithValues />;
}

/** Settings › <section> (the redesign's R-6): its title, its description, and "Saved". */
function SettingsHeading({ saved = null }: { saved?: string | null }) {
  const t = useTranslate(coreMessages);
  const { section } = route.useParams();
  return (
    <PageHeader
      title={t(SECTION_LABELS[section])}
      description={t(SECTION_DESCRIPTIONS[section])}
      parents={[{ label: t("nav.settings"), to: "/settings" }]}
      actions={
        <p role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground">
          {saved !== null && (
            <>
              <CircleCheck aria-hidden="true" className="size-4 text-success" />
              {saved}
            </>
          )}
        </p>
      }
    />
  );
}

function SettingsWithValues() {
  const { data } = useSuspenseQuery(settingsQuery);
  const { data: site } = useSuspenseQuery(siteQuery);
  const { section } = route.useParams();
  return <SettingsForm data={data} site={site} section={section} />;
}

function SettingsForm({
  data,
  site,
  section,
}: {
  data: SettingsResponse;
  site: SiteResponse;
  section: SettingsSection;
}) {
  const { me } = session.useRouteContext();
  const t = useTranslate(coreMessages);
  const queryClient = useQueryClient();
  const [original, setOriginal] = useState<SettingValues>(() => plainValues(data.settings));
  const [draft, setDraft] = useState<SettingValues>(original);
  const [errors, setErrors] = useState<FieldErrors>(NO_ERRORS);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState<ContentChanges | null>(null);
  // Inputs that keep their own text start again after a save or a discard.
  const [revision, setRevision] = useState(0);
  const issueText = useIssueText();
  const formId = useId();

  const byKey = new Map(data.settings.map((setting) => [setting.key, setting]));
  const locked = (key: string) => byKey.get(key)?.locked ?? false;
  const set = (key: string) => (value: unknown) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const changes = changedValues(original, draft);
  const dirty = Object.keys(changes).length > 0;
  const keyErrors = (key: string) => (errors.fields[`values.${key}`] ?? []).map(issueText);

  function stored(response: SettingsResponse) {
    queryClient.setQueryData(settingsQuery.queryKey, response);
    void queryClient.invalidateQueries({ queryKey: siteQuery.queryKey });
    // A Reading change may fix or cause `front_page_missing` (ADR 0046).
    void queryClient.invalidateQueries({ queryKey: ["system"] });
    const values = plainValues(response.settings);
    setOriginal(values);
    setDraft(values);
    setRevision((n) => n + 1);
  }

  async function save(confirm: boolean) {
    setErrors(NO_ERRORS);
    setNotice(null);
    if (!dirty) return;
    setSaving(true);
    try {
      stored(
        await cms.request(api.settings.update, {
          body: { values: changes, ...(confirm && { confirm }) },
        }),
      );
      setConfirming(null);
      setNotice(t("settings.saved"));
    } catch (caught) {
      const pending = contentChanges(caught);
      setConfirming(pending);
      if (pending === null) setErrors(fieldErrors(caught));
    } finally {
      setSaving(false);
    }
  }

  function discard() {
    setDraft(original);
    setRevision((n) => n + 1);
    setErrors(NO_ERRORS);
    setNotice(null);
  }

  const props = (key: string) => ({
    settingKey: key,
    locked: locked(key),
    errors: keyErrors(key),
    t,
  });
  const text = (key: string) => {
    const value = draft[key];
    return typeof value === "string" ? value : "";
  };
  const list = (key: string) => {
    const value = draft[key];
    return Array.isArray(value) ? value.map(String) : [];
  };

  return (
    <section className="flex max-w-3xl flex-col gap-6">
      <SettingsHeading saved={notice} />
      <InaccessibleSecrets settings={data.settings} t={t} />
      <div className="flex min-w-0 flex-col gap-6">
        <div className="flex min-w-0 flex-col gap-6">
          {section === "config" ? (
            <ConfigFiles />
          ) : section === "system" ? (
            <System />
          ) : section === "email" ? (
            <EmailSettings email={me.email} siteName={site.name} />
          ) : section === "backups" ? (
            <BackupsSettings />
          ) : section === "secrets" ? (
            <Secrets data={data} onStored={stored} t={t} />
          ) : (
            <form
              key={revision}
              id={formId}
              className="flex flex-col gap-6"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void save(false);
              }}
            >
              {section === "general" && (
                <Section title={t("settings.cardDetails")}>
                  <Field {...props("siteName")} label={t("settings.siteName")}>
                    {(field) => (
                      <Input
                        {...field}
                        value={text("siteName")}
                        onChange={(e) => set("siteName")(e.target.value)}
                      />
                    )}
                  </Field>
                  <Field
                    {...props("site.tagline")}
                    label={t("settings.tagline")}
                    help={t("settings.taglineHint")}
                  >
                    {(field) => (
                      <Input
                        {...field}
                        value={text("site.tagline")}
                        onChange={(e) => set("site.tagline")(e.target.value)}
                      />
                    )}
                  </Field>
                  <Field
                    {...props("site.timeZone")}
                    label={t("settings.timeZone")}
                    help={t("settings.timeZoneHint")}
                  >
                    {(field) => (
                      <>
                        <Input
                          {...field}
                          list="time-zones"
                          spellCheck={false}
                          autoComplete="off"
                          value={text("site.timeZone")}
                          onChange={(e) => set("site.timeZone")(e.target.value)}
                        />
                        <datalist id="time-zones">
                          {TIME_ZONES.map((zone) => (
                            <option key={zone} value={zone} />
                          ))}
                        </datalist>
                      </>
                    )}
                  </Field>
                  <Field
                    {...props("site.logo")}
                    label={t("settings.logo")}
                    help={t("settings.logoHint")}
                  >
                    {(field) => (
                      <ImageChoice
                        value={draft["site.logo"] ?? null}
                        onChange={set("site.logo")}
                        id={field.id}
                        labelledBy={`${field.id}-label`}
                        onBlur={() => {}}
                        describedBy={field["aria-describedby"]}
                        invalid={field["aria-invalid"] === true}
                      />
                    )}
                  </Field>
                  <Field
                    {...props("site.icon")}
                    label={t("settings.icon")}
                    help={t("settings.iconHint")}
                  >
                    {(field) => (
                      <ImageChoice
                        value={draft["site.icon"] ?? null}
                        onChange={set("site.icon")}
                        id={field.id}
                        labelledBy={`${field.id}-label`}
                        onBlur={() => {}}
                        describedBy={field["aria-describedby"]}
                        invalid={field["aria-invalid"] === true}
                      />
                    )}
                  </Field>
                  <Field
                    {...props("maps.urlTemplate")}
                    label={t("settings.mapUrl")}
                    help={t("settings.mapUrlHint", { lat: "{lat}", lng: "{lng}" })}
                  >
                    {(field) => (
                      <Input
                        {...field}
                        type="url"
                        spellCheck={false}
                        value={text("maps.urlTemplate")}
                        onChange={(e) => set("maps.urlTemplate")(e.target.value)}
                      />
                    )}
                  </Field>
                </Section>
              )}
              {section === "social" && (
                <Section title={t("settings.sectionSocial")}>
                  <SocialLinks
                    value={socialDrafts(draft["site.social"])}
                    onChange={set("site.social")}
                    locked={locked("site.social")}
                    errorsAt={(path) =>
                      (errors.fields[`values.site.social.${path}`] ?? []).map(issueText)
                    }
                    t={t}
                  />
                </Section>
              )}
              {section === "reading" && (
                <Section title={t("settings.cardReading")}>
                  <ReadingSettings
                    values={draft}
                    set={set}
                    locked={locked}
                    errors={keyErrors}
                    t={t}
                  />
                </Section>
              )}
              {section === "language" && (
                <Section title={t("settings.cardLanguage")}>
                  <Field
                    {...props("defaultLocale")}
                    locked={locked("defaultLocale") || locked("enabledLocales")}
                    errors={[...keyErrors("defaultLocale"), ...keyErrors("enabledLocales")]}
                    label={t("settings.siteLanguage")}
                  >
                    {(field) => (
                      <SiteLanguage
                        {...field}
                        value={text("defaultLocale")}
                        onChange={(locale) =>
                          setDraft((current) => ({
                            ...current,
                            defaultLocale: locale,
                            enabledLocales: [locale],
                          }))
                        }
                        t={t}
                      />
                    )}
                  </Field>
                </Section>
              )}
              {section === "links" && (
                <Section title={t("settings.cardLinks")}>
                  <PatternSettings site={site} t={t}>
                    {(key, collection) => (
                      <Permalink
                        {...props(key)}
                        value={text(key)}
                        onChange={set(key)}
                        site={site}
                        collection={collection}
                      />
                    )}
                  </PatternSettings>
                  <p className="text-sm text-muted-foreground">{t("settings.otherUrls")}</p>
                </Section>
              )}
              {section === "media" && (
                <Section title={t("settings.cardMedia")}>
                  <Field
                    {...props("media.maxBytes")}
                    label={t("settings.maxBytes")}
                    help={t("settings.maxBytesHelp", {
                      max: bytesToMegabytes(data.limits.maxUploadBytes),
                    })}
                  >
                    {(field) => (
                      <NumberInput
                        {...field}
                        max={bytesToMegabytes(data.limits.maxUploadBytes)}
                        value={bytesToMegabytes(Number(draft["media.maxBytes"] ?? 0))}
                        onChange={(megabytes) => set("media.maxBytes")(megabytesToBytes(megabytes))}
                      />
                    )}
                  </Field>
                  <MediaTypes
                    {...props("media.allowedMimeTypes")}
                    value={list("media.allowedMimeTypes")}
                    onChange={set("media.allowedMimeTypes")}
                  />
                  <Field {...props("media.pdfDisposition")} label={t("settings.pdfDisposition")}>
                    {(field) => (
                      <select
                        {...field}
                        className="h-9 rounded-md border border-border bg-surface px-3 text-sm"
                        value={text("media.pdfDisposition")}
                        onChange={(e) => set("media.pdfDisposition")(e.target.value)}
                      >
                        <option value="attachment">{t("settings.pdfAttachment")}</option>
                        <option value="inline">{t("settings.pdfInline")}</option>
                      </select>
                    )}
                  </Field>
                  <MediaStorage />
                </Section>
              )}
              {[...new Set(errors.form.map(issueText))].map((message) => (
                <p key={message} role="alert" className="text-sm text-danger">
                  {message}
                </p>
              ))}
            </form>
          )}
        </div>
      </div>
      {dirty && (
        <section
          aria-label={t("settings.unsaved")}
          className="sticky bottom-0 z-10 -mx-2 flex items-center justify-between gap-4 rounded-md border border-border bg-surface px-4 py-3 shadow-md"
        >
          <p className="text-sm font-medium">{t("settings.unsaved")}</p>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={saving} onClick={discard}>
              {t("settings.discard")}
            </Button>
            <Button disabled={saving} onClick={() => void save(false)}>
              {saving ? t("settings.saving") : t("settings.save")}
            </Button>
          </div>
        </section>
      )}
      {/* A section is a page of its own (R-6): leaving it with changes asks first. */}
      <LeaveGuard dirty={dirty} />
      <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        <DialogContent>
          <DialogTitle>{t("settings.confirmTitle")}</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-col gap-1">
              {confirming?.locale != null && confirming.locale.entries > 0 && (
                <p>
                  {t("settings.confirmLocale", {
                    count: confirming.locale.entries,
                    language: languageName(confirming.locale.to),
                  })}
                </p>
              )}
              {confirming?.locale != null && confirming.locale.singletons > 0 && (
                <p>
                  {t("settings.confirmSingletons", {
                    count: confirming.locale.singletons,
                    language: languageName(confirming.locale.to),
                  })}
                </p>
              )}
              {confirming?.posts != null && confirming.posts > 0 && (
                <p>{t("settings.confirmDescription", { count: confirming.posts })}</p>
              )}
            </div>
          </DialogDescription>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setConfirming(null)}>
              {t("settings.cancel")}
            </Button>
            <Button disabled={saving} onClick={() => void save(true)}>
              {t("settings.applyChanges")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/**
 * Where media files are kept and whether images are processed (ADR 0023):
 * fixed in `cms.config.ts`, so only shown here, to those who manage the config.
 */
function MediaStorage() {
  const t = useTranslate(coreMessages);
  const { me } = session.useRouteContext();
  const manage = me.capabilities.includes("config:manage");
  const status = useQuery({ ...configStatusQuery, enabled: manage }).data?.media;
  if (!manage || status === undefined) return null;
  return (
    <section aria-label={t("settings.storage")} className="flex flex-col gap-1 text-sm">
      <p>
        <span className="font-medium">{t("settings.storage")}:</span> {status.storage}
      </p>
      <p className="text-muted-foreground">{t("settings.storageHelp")}</p>
      <p>
        {status.processing === "available"
          ? t("settings.processingAvailable")
          : t("settings.processingUnavailable")}
      </p>
      {status.otherStorages.map(({ storage, count }) => (
        <p key={storage} role="alert" className="text-danger">
          {t("settings.otherStorage", { count, storage })}
        </p>
      ))}
    </section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}

interface FieldInputProps {
  id: string;
  name: string;
  disabled: boolean;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}

function Field({
  settingKey,
  label,
  help,
  locked,
  errors,
  t,
  children,
}: {
  settingKey: string;
  label: string;
  help?: string;
  locked: boolean;
  errors: readonly string[];
  t: T;
  children: (field: FieldInputProps) => ReactNode;
}) {
  const id = useId();
  const notes = [help, locked ? t("settings.locked") : undefined].filter(
    (note): note is string => note !== undefined,
  );
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id} id={`${id}-label`}>
        {label}
      </Label>
      {children({
        id,
        name: settingKey,
        disabled: locked,
        ...(notes.length > 0 && { "aria-describedby": `${id}-notes` }),
        ...(errors.length > 0 && { "aria-invalid": true as const }),
      })}
      {notes.length > 0 && (
        <p id={`${id}-notes`} className="text-xs text-muted-foreground">
          {notes.join(" ")}
        </p>
      )}
      {errors.map((message) => (
        <p key={message} className="text-sm text-danger">
          {message}
        </p>
      ))}
    </div>
  );
}

/** One language for the whole site, until multilingual content (phase 6, ADR 0012). */
function SiteLanguage({
  value,
  onChange,
  t,
  ...field
}: FieldInputProps & { value: string; onChange: (locale: string) => void; t: T }) {
  const adminLanguage = useLocale();
  return (
    <Combobox
      {...field}
      options={languageOptions(adminLanguage, value)}
      value={value}
      onChange={onChange}
      emptyText={t("settings.noLanguage")}
    />
  );
}

const PERMALINK_LABELS = {
  name: "settings.permalinkName",
  date: "settings.permalinkDate",
  month: "settings.permalinkMonth",
  blog: "settings.permalinkBlog",
  custom: "settings.permalinkCustom",
} as const satisfies Record<PermalinkChoice, string>;

const KEY_LABELS = {
  slug: "settings.keySlug",
  year: "settings.keyYear",
  month: "settings.keyMonth",
  day: "settings.keyDay",
  id: "settings.keyId",
} as const satisfies Record<(typeof PERMALINK_KEYS)[number], string>;

/** The latest published post, to show permalinks with; `null` without one (or without posts). */
/**
 * The collections whose URL pattern follows a plugin's setting (ADR 0047),
 * each with the setting's key: their permalinks are chosen here.
 */
function PatternSettings({
  t,
  children,
}: {
  site: SiteResponse;
  t: T;
  children: (key: string, collection: BoundCollection) => ReactNode;
}) {
  const { data } = useQuery(collectionsQuery);
  const bound = (data?.items ?? []).flatMap((item): BoundCollection[] => {
    const routing = item.definition.routing;
    if (item.owner === null || routing === undefined || routing === false) return [];
    if (routing.setting === undefined) return [];
    return [
      {
        slug: item.definition.slug,
        label: item.definition.labels.plural,
        hierarchical: item.definition.supports?.hierarchical === true,
        key: pluginSettingKey(item.owner, routing.setting),
      },
    ];
  });
  if (data === undefined) return null;
  if (bound.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("settings.noPermalinks")}</p>;
  }
  return (
    <>
      {bound.map((collection) => (
        <div key={collection.key}>{children(collection.key, collection)}</div>
      ))}
    </>
  );
}

interface BoundCollection {
  slug: string;
  /** Its plural label, as declared. */
  label: string;
  hierarchical: boolean;
  key: string;
}

function useLatestEntry(collection: string) {
  return useQuery({
    queryKey: ["settings", "permalink-sample", collection],
    queryFn: async () => {
      try {
        const page = await cms.request(api.entries.list, {
          params: { collection },
          query: { status: "published", limit: 1, orderBy: "publishedAt", direction: "desc" },
        });
        return page.items[0] ?? null;
      } catch {
        return null;
      }
    },
  });
}

/**
 * The posts' permalink (ADR 0016): presets in plain language, each with an
 * address of this site, or a custom pattern built with keys.
 */
function Permalink({
  settingKey,
  value,
  onChange,
  locked,
  errors,
  site,
  collection,
  t,
}: {
  settingKey: string;
  value: string;
  onChange: (pattern: string) => void;
  locked: boolean;
  errors: readonly string[];
  site: SiteResponse;
  collection: BoundCollection;
  t: T;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [custom, setCustom] = useState(() => permalinkChoice(value) === "custom");
  const latest = useLatestEntry(collection.slug).data;
  const sample: PermalinkSample =
    latest == null
      ? { id: "1", slug: t("settings.sampleSlug"), date: new Date() }
      : {
          id: latest.id,
          slug: latest.slug,
          date: new Date(latest.publishedAt ?? Date.now()),
        };
  const url = (pattern: string) => `${site.url}${examplePath(pattern, sample)}`;
  const choice: PermalinkChoice = custom ? "custom" : permalinkChoice(value);
  const problems = custom ? permalinkProblems(value, collection.hierarchical) : [];
  const shown = [...new Set([...problems, ...errors])];
  const notes = locked ? t("settings.locked") : null;

  function insert(key: string) {
    const element = input.current;
    const start = element?.selectionStart ?? value.length;
    const end = element?.selectionEnd ?? value.length;
    const next = insertText(value, start, end, `:${key}`);
    onChange(next.text);
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(next.caret, next.caret);
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor={id}>{t("settings.permalinkOf", { name: collection.label })}</Label>
        <select
          id={id}
          disabled={locked}
          aria-describedby={notes !== null ? `${id}-notes` : undefined}
          className="h-9 rounded-md border border-border bg-surface px-3 text-sm"
          value={choice}
          onChange={(e) => {
            const next = e.target.value as PermalinkChoice;
            setCustom(next === "custom");
            const preset = PERMALINK_PRESETS.find((p) => p.id === next);
            if (preset !== undefined) onChange(preset.pattern);
          }}
        >
          {PERMALINK_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {`${t(PERMALINK_LABELS[preset.id])} — ${examplePath(preset.pattern, sample)}`}
            </option>
          ))}
          <option value="custom">{t(PERMALINK_LABELS.custom)}</option>
        </select>
        {notes !== null && (
          <p id={`${id}-notes`} className="text-xs text-muted-foreground">
            {notes}
          </p>
        )}
      </div>
      {custom && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-custom`}>{t("settings.customPattern")}</Label>
          <Input
            ref={input}
            id={`${id}-custom`}
            name={settingKey}
            disabled={locked}
            spellCheck={false}
            autoComplete="off"
            value={value}
            aria-describedby={`${id}-preview`}
            {...(shown.length > 0 && { "aria-invalid": true })}
            onChange={(e) => onChange(e.target.value)}
          />
          {/* biome-ignore lint/a11y/useSemanticElements: a group of buttons, not a set of form controls. */}
          <div role="group" aria-label={t("settings.insertKeys")} className="flex flex-wrap gap-2">
            {PERMALINK_KEYS.map((key) => (
              <Button
                key={key}
                size="sm"
                variant="secondary"
                disabled={locked}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(key)}
              >
                {t(KEY_LABELS[key])}
                <code className="text-xs text-muted-foreground">:{key}</code>
              </Button>
            ))}
          </div>
          {shown.map((message) => (
            <p key={message} className="text-sm text-danger">
              {message}
            </p>
          ))}
        </div>
      )}
      {!custom &&
        errors.map((message) => (
          <p key={message} className="text-sm text-danger">
            {message}
          </p>
        ))}
      <p id={`${id}-preview`} aria-live="polite" className="text-sm text-muted-foreground">
        {problems.length === 0 && t("settings.preview", { url: url(value) })}
      </p>
    </div>
  );
}

const MIME_LABELS = {
  "image/jpeg": "settings.mimeJpeg",
  "image/png": "settings.mimePng",
  "image/gif": "settings.mimeGif",
  "image/webp": "settings.mimeWebp",
  "image/avif": "settings.mimeAvif",
  "application/pdf": "settings.mimePdf",
} as const satisfies Record<MediaMimeType, string>;

/** The types the server supports, each a checkbox; the list keeps their order. */
function MediaTypes({
  value,
  onChange,
  locked,
  errors,
  t,
}: {
  value: readonly string[];
  onChange: (types: string[]) => void;
  locked: boolean;
  errors: readonly string[];
  t: T;
}) {
  const id = useId();
  return (
    <fieldset
      className="flex flex-col gap-2"
      disabled={locked}
      aria-describedby={locked ? `${id}-notes` : undefined}
    >
      <legend className="mb-2 text-sm font-medium">{t("settings.allowedMimeTypes")}</legend>
      {MEDIA_MIME_TYPES.map((mime) => (
        <label key={mime} className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            checked={value.includes(mime)}
            onChange={(e) =>
              onChange(
                MEDIA_MIME_TYPES.filter((type) =>
                  type === mime ? e.target.checked : value.includes(type),
                ),
              )
            }
          />
          <span className="flex flex-col">
            <span>{t(MIME_LABELS[mime])}</span>
            <span className="text-xs text-muted-foreground">{mime}</span>
          </span>
        </label>
      ))}
      {locked && (
        <p id={`${id}-notes`} className="text-xs text-muted-foreground">
          {t("settings.locked")}
        </p>
      )}
      {errors.map((message) => (
        <p key={message} className="text-sm text-danger">
          {message}
        </p>
      ))}
    </fieldset>
  );
}

function NumberInput({
  value,
  onChange,
  max,
  ...field
}: FieldInputProps & { value: number; max: number; onChange: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  return (
    <Input
      {...field}
      type="number"
      min={0}
      max={max}
      step="any"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(Number(e.target.value));
      }}
    />
  );
}

function InaccessibleSecrets({ settings, t }: { settings: readonly Setting[]; t: T }) {
  const broken = inaccessibleSecrets(settings);
  if (broken.length === 0) return null;
  return (
    <div role="alert" className="rounded-md border border-danger p-4 text-sm">
      <h2 className="font-medium">{t("settings.inaccessibleTitle")}</h2>
      <p className="text-muted-foreground">{t("settings.inaccessibleDescription")}</p>
      <ul className="mt-2 list-disc pl-5">
        {broken.map((setting) => (
          <li key={setting.key}>
            <code>{setting.key}</code>: {setting.secret?.error}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Secrets({
  data,
  onStored,
  t,
}: {
  data: SettingsResponse;
  onStored: (response: SettingsResponse) => void;
  t: T;
}) {
  const secrets = data.settings.filter((setting) => setting.secret !== null);
  return (
    <Section title={t("settings.secrets")}>
      {secrets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("settings.secretsNone")}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {data.encryption.available ? t("settings.secretBackup") : t("settings.secretNoKey")}
          </p>
          {secrets.map((setting) => (
            <SecretRow
              key={setting.key}
              setting={setting}
              encryption={data.encryption.available}
              onStored={onStored}
            />
          ))}
        </>
      )}
    </Section>
  );
}

export const SettingsRoute = createLazyRoute("/session/settings/$section")({
  component: Settings,
});
