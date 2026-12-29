import {
  Button,
  Card,
  CardHeader,
  CardTitle,
  useFormat,
  useLocale,
  useTranslate,
} from "@coreleaf/admin-ui";
import type { Collection, EntryStatus } from "@coreleaf/schema";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus, Upload } from "lucide-react";
import { can } from "../form/can.ts";
import { entryLabel } from "../form/entry-label.ts";
import { coreMessages } from "../messages.ts";
import { holds, sortCollections } from "../navigation.ts";
import { PageHeader } from "../page-header.tsx";
import { PluginsLater } from "../plugins-later.tsx";
import {
  collectionsQuery,
  configStatusQuery,
  entryCountsQuery,
  hookEventsQuery,
  mediaTotalQuery,
  recentEntriesQuery,
  systemStatusQuery,
  usersTotalQuery,
} from "../queries.ts";
import { relativeTime } from "../relative-time.ts";
import { MissingSecrets } from "../settings/missing-secrets.tsx";
import { isThemeNotice, THEME_NOTICE_TEXT } from "../settings/notice-text.ts";
import { SampleContentStatus } from "../settings/sample-content.tsx";
import { StatusBadge } from "../status-badge.tsx";

const session = getRouteApi("/session");
const dashboard = getRouteApi("/session/");

export function Dashboard() {
  const t = useTranslate(coreMessages);
  const { me } = session.useRouteContext();
  const { welcome } = dashboard.useSearch();
  const definitions = (useQuery(collectionsQuery).data?.items ?? []).map((item) => item.definition);
  return (
    <section className="flex flex-col gap-6">
      <PageHeader
        title={t("dashboard.title")}
        description={t("dashboard.welcome", { name: me.name })}
        actions={<QuickActions definitions={definitions} />}
      />
      {welcome === true && (
        <p role="status" className="rounded-lg border border-border bg-surface p-4 text-sm">
          {t("dashboard.installed")}
        </p>
      )}
      {me.capabilities.includes("settings:manage") && (
        <SampleContentStatus welcome={welcome === true} />
      )}
      <Alerts />
      <Overview />
      <div className="grid gap-6 lg:grid-cols-2">
        <ContentCard definitions={definitions} />
        <RecentActivity definitions={definitions} />
      </div>
      <PluginsLater dashboard />
    </section>
  );
}

/** "+ <collection>" for the collections of the front page and of the index the user can create in; "Upload media". */
function QuickActions({ definitions }: { definitions: readonly Collection[] }) {
  const t = useTranslate(coreMessages);
  const { me } = session.useRouteContext();
  const creatable = definitions.filter(
    (definition) =>
      (definition.frontPage === true || definition.index === true) &&
      can(me.capabilities, "content:create", definition.slug),
  );
  const ordered = sortCollections(
    creatable.map((definition) => ({ slug: definition.slug, label: definition.labels.plural })),
  );
  return (
    <>
      {ordered.map(({ slug }) => {
        const definition = creatable.find((item) => item.slug === slug);
        return (
          <Button key={slug} asChild variant="secondary">
            <Link to="/content/$collection/new" params={{ collection: slug }}>
              <Plus aria-hidden="true" className="size-4" />
              {t("content.new", { label: definition?.labels.singular ?? slug })}
            </Link>
          </Button>
        );
      })}
      {holds(me.capabilities, "media:upload") && (
        <Button asChild variant="secondary">
          <Link to="/media">
            <Upload aria-hidden="true" className="size-4" />
            {t("dashboard.upload")}
          </Link>
        </Button>
      )}
    </>
  );
}

/** Figures in columns: the drafts the user can see, the media files and, for those who manage them, the users. */
function Overview() {
  const t = useTranslate(coreMessages);
  const { number } = useFormat();
  const { me } = session.useRouteContext();
  const counts = useQuery(entryCountsQuery).data;
  const media = useQuery({
    ...mediaTotalQuery,
    enabled: holds(me.capabilities, "media:upload"),
  }).data;
  const users = useQuery({
    ...usersTotalQuery,
    enabled: me.capabilities.includes("users:manage"),
  }).data;
  const drafts = counts?.reduce((sum, row) => sum + (row.status === "draft" ? row.count : 0), 0);
  const figures: { label: string; value: number | undefined }[] = [
    { label: t("dashboard.drafts"), value: drafts },
    ...(holds(me.capabilities, "media:upload")
      ? [{ label: t("dashboard.mediaFiles"), value: media }]
      : []),
    ...(me.capabilities.includes("users:manage")
      ? [{ label: t("dashboard.users"), value: users }]
      : []),
  ];
  return (
    <Card role="region" aria-labelledby="dashboard-overview">
      <CardHeader>
        <CardTitle id="dashboard-overview">{t("dashboard.overview")}</CardTitle>
      </CardHeader>
      <dl className="grid grid-cols-1 gap-6 sm:grid-cols-3">
        {figures.map(({ label, value }) => (
          <div key={label} className="flex flex-col gap-1">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="text-3xl font-semibold tabular-nums">
              {value === undefined ? "…" : number(value)}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

const SHOWN: readonly EntryStatus[] = ["published", "draft", "review"];

/** A row per collection the user edits: its published entries, its drafts and, when some wait, those in review. */
function ContentCard({ definitions }: { definitions: readonly Collection[] }) {
  const t = useTranslate(coreMessages);
  const { number } = useFormat();
  const { me } = session.useRouteContext();
  const counts = useQuery(entryCountsQuery).data ?? [];
  const edited = sortCollections(
    definitions
      .filter((definition) => can(me.capabilities, "content:edit", definition.slug))
      .map((definition) => ({ slug: definition.slug, label: definition.labels.plural })),
  );
  const count = (slug: string, status: EntryStatus) =>
    counts.find((row) => row.collection === slug && row.status === status)?.count ?? 0;
  return (
    <Card role="region" aria-labelledby="dashboard-content">
      <CardHeader>
        <CardTitle id="dashboard-content">{t("dashboard.content")}</CardTitle>
      </CardHeader>
      {edited.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("dashboard.contentEmpty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {edited.map(({ slug, label }) => (
            <li
              key={slug}
              aria-label={t("dashboard.collectionCounts", {
                label,
                published: count(slug, "published"),
                drafts: count(slug, "draft"),
              })}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <Link
                to="/content/$collection"
                params={{ collection: slug }}
                className="font-medium underline-offset-2 hover:underline"
              >
                {label}
              </Link>
              <span className="flex flex-wrap items-center gap-2">
                {SHOWN.filter(
                  (status) =>
                    status !== "review" ||
                    (count(slug, status) > 0 && canPublish(me.capabilities, slug)),
                ).map((status) =>
                  status === "review" ? (
                    <Link
                      key={status}
                      to="/content/$collection"
                      params={{ collection: slug }}
                      search={{ status: "review" }}
                      className="rounded-full focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <StatusBadge status={status} />{" "}
                      <span className="tabular-nums">{number(count(slug, status))}</span>
                    </Link>
                  ) : (
                    <span key={status} className="flex items-center gap-1">
                      <StatusBadge status={status} />
                      <span className="tabular-nums">{number(count(slug, status))}</span>
                    </span>
                  ),
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const canPublish = (capabilities: readonly string[], slug: string) =>
  can(capabilities, "content:publish", slug);

/** The last 10 entries edited that the user may see: their status, title, collection and when. */
function RecentActivity({ definitions }: { definitions: readonly Collection[] }) {
  const t = useTranslate(coreMessages);
  const locale = useLocale();
  const { date } = useFormat();
  const { me } = session.useRouteContext();
  const recent = useQuery(recentEntriesQuery).data;
  return (
    <Card role="region" aria-labelledby="dashboard-recent">
      <CardHeader>
        <CardTitle id="dashboard-recent">{t("dashboard.recent")}</CardTitle>
      </CardHeader>
      {recent !== undefined && recent.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("dashboard.recentEmpty")}</p>
      )}
      {recent !== undefined && recent.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {recent.map(({ collection, entry }) => {
            const definition = definitions.find((item) => item.slug === collection);
            const title = entryLabel(definition, entry);
            const updated = new Date(entry.updatedAt);
            return (
              <li key={entry.id} className="flex items-center gap-3 py-2">
                <StatusBadge status={entry.status} />
                <span className="flex min-w-0 flex-1 flex-col">
                  {can(me.capabilities, "content:edit", collection) ? (
                    <Link
                      to="/content/$collection/$id"
                      params={{ collection, id: entry.id }}
                      className="truncate font-medium underline-offset-2 hover:underline"
                    >
                      {title}
                    </Link>
                  ) : (
                    <span className="truncate font-medium">{title}</span>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {definition?.labels.plural ?? collection}
                  </span>
                </span>
                <time
                  dateTime={entry.updatedAt}
                  title={date(updated, { dateStyle: "medium", timeStyle: "short" })}
                  className="text-xs whitespace-nowrap text-muted-foreground"
                >
                  {relativeTime(locale, updated)}
                </time>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/**
 * What needs an admin's attention: required secrets the server cannot read,
 * and plugins whose hooks the circuit breaker switched off.
 */
function Alerts() {
  const t = useTranslate(coreMessages);
  const { me } = session.useRouteContext();
  const config = me.capabilities.includes("config:manage");
  const settings = me.capabilities.includes("settings:manage");
  const status = useQuery({ ...configStatusQuery, enabled: config }).data;
  const hooks = useQuery({ ...hookEventsQuery, enabled: settings }).data;
  const system = useQuery({ ...systemStatusQuery, enabled: settings }).data;
  const disabled = settings ? (hooks?.disabledOwners ?? []) : [];
  const notices = settings ? (system?.notices ?? []) : [];
  // A site without its chosen theme, or without any, is said on its own; the rest is counted.
  const urgent = notices.flatMap((notice) => (isThemeNotice(notice.code) ? [notice.code] : []));
  return (
    <>
      {config && status !== undefined && <MissingSecrets status={status} />}
      {notices.length > 0 && (
        <div role="alert" className="rounded-md border border-danger p-4 text-sm">
          {urgent.map((code) => (
            <p key={code}>{t(THEME_NOTICE_TEXT[code])}</p>
          ))}
          {notices.some((notice) => notice.code === "backup_failed") && (
            <p>
              {t("dashboard.backupFailed")}{" "}
              <Link
                to="/settings/$section"
                params={{ section: "backups" }}
                className="font-medium underline underline-offset-2"
              >
                {t("settings.sectionBackups")}
              </Link>
            </p>
          )}
          <p>
            {t("dashboard.systemNotices", { count: notices.length })}{" "}
            <Link
              to="/settings/$section"
              params={{ section: "system" }}
              className="font-medium underline underline-offset-2"
            >
              {t("dashboard.hooksLink")}
            </Link>
          </p>
        </div>
      )}
      {disabled.length > 0 && (
        <div role="alert" className="rounded-md border border-danger p-4 text-sm">
          <p>
            {t("dashboard.hooksDisabled", { owners: disabled.join(", ") })}{" "}
            <Link
              to="/settings/$section"
              params={{ section: "system" }}
              className="font-medium underline underline-offset-2"
            >
              {t("dashboard.hooksLink")}
            </Link>
          </p>
        </div>
      )}
    </>
  );
}
