import { Button, useFormat, useTranslate } from "@coreleaf/admin-ui";
import { api, type PageCacheStatus, type SystemStatusResponse } from "@coreleaf/sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { cms } from "../client.ts";
import { coreMessages } from "../messages.ts";
import { hookEventsQuery, systemStatusQuery } from "../queries.ts";
import { formDropMessages } from "./form-drop-messages.ts";
import { hookErrorText } from "./hook-errors.ts";
import { migrationCopyMessages } from "./migration-copy-messages.ts";
import { NOTICE_TEXT, noticeMessages } from "./notice-messages.ts";
import { isThemeNotice, THEME_NOTICE_TEXT } from "./notice-text.ts";
import { SampleContentSection } from "./sample-content.tsx";

// Plugins' parts of System load with it, not with the dashboard that shares
// the theme notices' texts: the initial chunk keeps its budget.
const PluginCopiesSection = lazy(() =>
  import("./system-plugins.tsx").then((m) => ({ default: m.PluginCopiesSection })),
);
const JobsSection = lazy(() =>
  import("./system-plugins.tsx").then((m) => ({ default: m.JobsSection })),
);
const SafeModeNotice = lazy(() =>
  import("./system-plugins.tsx").then((m) => ({ default: m.SafeModeNotice })),
);
const LostSecretActions = lazy(() =>
  import("./system-plugins.tsx").then((m) => ({ default: m.LostSecretActions })),
);
const ThemeRollback = lazy(() =>
  import("./system-plugins.tsx").then((m) => ({ default: m.ThemeRollback })),
);

const PAGE_NOTICE_TEXT = {
  media_missing: "system.pageNotice.media_missing",
  not_rich_text: "system.pageNotice.not_rich_text",
  limit_cut: "system.pageNotice.limit_cut",
  order_unavailable: "system.pageNotice.order_unavailable",
  filter_unavailable: "system.pageNotice.filter_unavailable",
  paginate_ignored: "system.pageNotice.paginate_ignored",
  island_props_invalid: "system.pageNotice.island_props_invalid",
  island_props_too_large: "system.pageNotice.island_props_too_large",
  theme_setting_ignored: "system.pageNotice.theme_setting_ignored",
  block_fallback: "system.pageNotice.block_fallback",
  block_private_layout: "system.pageNotice.block_private_layout",
} as const satisfies Record<SystemStatusResponse["pageNotices"][number]["code"], string>;

/**
 * The state of the site (phase 3 task 2): its theme and notices, content
 * without a component and template errors, then the plugins whose hooks the
 * circuit breaker switched off (D8 of phase 2 task 10, ADR 0008). Read-only,
 * but for emptying the page cache (ADR 0028).
 * Errors are shown as plain text, trimmed by the server, never as markup.
 */
export function System() {
  const t = useTranslate(coreMessages);
  const tn = useTranslate(noticeMessages);
  const tf = useTranslate(formDropMessages);
  const tm = useTranslate(migrationCopyMessages);
  const format = useFormat();
  const status = useQuery(systemStatusQuery).data;
  const data = useQuery(hookEventsQuery).data;
  if (data === undefined || status === undefined) return null;
  const when = (at: string) =>
    format.date(new Date(at), { dateStyle: "medium", timeStyle: "medium" });
  return (
    <div className="flex flex-col gap-8 text-sm">
      {status.safeMode && (
        <Suspense fallback={null}>
          <SafeModeNotice />
        </Suspense>
      )}
      <SampleContentSection />
      <ThemeSection status={status} />
      <section aria-labelledby="system-notices" className="flex flex-col gap-2">
        <h2 id="system-notices" className="text-lg font-semibold">
          {t("system.notices")}
        </h2>
        {status.notices.length === 0 ? (
          <p className="text-muted-foreground">{t("system.noNotices")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {status.notices.map((notice) => (
              <li
                key={`${notice.code}:${notice.subject}`}
                className="rounded-md border border-border p-3"
              >
                <p>
                  {isThemeNotice(notice.code)
                    ? t(THEME_NOTICE_TEXT[notice.code])
                    : tn(NOTICE_TEXT[notice.code], { count: notice.count ?? 0 })}{" "}
                  <code>{notice.subject}</code>
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground">
                  {notice.message}
                </p>
                {(notice.code === "secret_lost" || notice.code === "secret_regenerated") && (
                  <Suspense fallback={null}>
                    <LostSecretActions code={notice.code} subject={notice.subject} />
                  </Suspense>
                )}
                {notice.code === "theme_fallback" && (
                  <Suspense fallback={null}>
                    <ThemeRollback subject={notice.subject} />
                  </Suspense>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-muted-foreground">{t("system.since", { date: when(status.since) })}</p>
      {status.pageCache !== null && <PageCacheSection cache={status.pageCache} />}
      <Suspense fallback={null}>
        <JobsSection />
        <PluginCopiesSection />
      </Suspense>
      <section aria-labelledby="system-render-errors" className="flex flex-col gap-2">
        <h2 id="system-render-errors" className="text-lg font-semibold">
          {t("system.renderErrors")}
        </h2>
        <p className="text-muted-foreground">{t("system.renderErrorsHelp")}</p>
        {status.renderErrors.length === 0 ? (
          <p>{t("system.noRenderErrors")}</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {status.renderErrors.map((error) => (
              <li key={`${error.at}:${error.path}`} className="rounded-md border border-border p-3">
                <p>
                  {t("system.renderError", {
                    date: when(error.at),
                    path: error.path,
                    template: error.template,
                  })}
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words font-mono text-xs">
                  {hookErrorText(error.message)}
                </p>
              </li>
            ))}
          </ol>
        )}
      </section>
      <section aria-labelledby="system-form-drops" className="flex flex-col gap-2">
        <h2 id="system-form-drops" className="text-lg font-semibold">
          {tf("system.formDrops")}
        </h2>
        <p className="text-muted-foreground">{tf("system.formDropsHelp")}</p>
        {status.formDrops.length === 0 ? (
          <p>{tf("system.noFormDrops")}</p>
        ) : (
          <ul className="list-disc pl-5">
            {status.formDrops.map((drop) => (
              <li key={`${drop.plugin}:${drop.form}`}>
                {tf("system.formDrop", {
                  plugin: drop.plugin,
                  form: drop.form,
                  honeypot: drop.honeypot,
                  antispam: drop.antispam,
                  date: when(drop.last),
                })}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="system-migration-copy" className="flex flex-col gap-2">
        <h2 id="system-migration-copy" className="text-lg font-semibold">
          {tm("system.migrationCopy")}
        </h2>
        <p className="text-muted-foreground">{tm("system.migrationCopyHelp")}</p>
        {status.migrationCopy === null ? (
          <p>{tm("system.noMigrationCopy")}</p>
        ) : (
          <>
            <p>
              {tm("system.migrationCopyWhen", {
                date: when(status.migrationCopy.at),
                from: status.migrationCopy.from,
                to: status.migrationCopy.to,
                count: status.migrationCopy.migrations.length,
              })}
            </p>
            <p className="break-all font-mono text-sm">
              {tm("system.migrationCopyFile", { file: status.migrationCopy.file })}
            </p>
          </>
        )}
      </section>
      <section aria-labelledby="system-unknown" className="flex flex-col gap-2">
        <h2 id="system-unknown" className="text-lg font-semibold">
          {t("system.unknownTypes")}
        </h2>
        <p className="text-muted-foreground">{t("system.unknownTypesHelp")}</p>
        {status.unknownTypes.length === 0 ? (
          <p>{t("system.noUnknownTypes")}</p>
        ) : (
          <ul className="list-disc pl-5">
            {status.unknownTypes.map((entry) => (
              <li key={`${entry.kind}:${entry.type}`}>
                {t("system.unknownType", {
                  type: entry.type,
                  kind: entry.kind,
                  count: entry.count,
                  path: entry.lastPath,
                })}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="system-page-notices" className="flex flex-col gap-2">
        <h2 id="system-page-notices" className="text-lg font-semibold">
          {t("system.pageNotices")}
        </h2>
        <p className="text-muted-foreground">{t("system.pageNoticesHelp")}</p>
        {status.pageNotices.length === 0 ? (
          <p>{t("system.noPageNotices")}</p>
        ) : (
          <ul className="list-disc pl-5">
            {status.pageNotices.map((entry) => (
              <li key={`${entry.code}:${entry.subject}`} title={entry.message}>
                {t("system.pageNotice", {
                  text: t(PAGE_NOTICE_TEXT[entry.code]),
                  subject: entry.subject,
                  count: entry.count,
                  path: entry.lastPath,
                  when: format.date(new Date(entry.lastAt), {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }),
                })}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="system-hooks" className="flex flex-col gap-2">
        <h2 id="system-hooks" className="text-lg font-semibold">
          {t("system.hooks")}
        </h2>
        <p className="text-muted-foreground">{t("system.hooksHelp")}</p>
        {data.disabledOwners.length === 0 ? (
          <p>{t("system.noneDisabled")}</p>
        ) : (
          <ul aria-label={t("system.disabled")} className="list-disc pl-5">
            {data.disabledOwners.map((owner) => (
              <li key={owner}>
                <code>{owner}</code>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="system-events" className="flex flex-col gap-2">
        <h2 id="system-events" className="text-lg font-semibold">
          {t("system.events")}
        </h2>
        {data.events.length === 0 ? (
          <p className="text-muted-foreground">{t("system.noEvents")}</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {[...data.events].reverse().map((event) => (
              <li
                key={`${event.owner}:${event.at}`}
                className="rounded-md border border-border p-3"
              >
                <p>
                  {t("system.tripped", {
                    owner: event.owner,
                    count: event.failures,
                    date: when(event.at),
                  })}
                </p>
                <p className="mt-1 text-muted-foreground">{t("system.lastError")}</p>
                {/* Plain text: React escapes it; never markup. */}
                <p className="whitespace-pre-wrap break-words font-mono text-xs">
                  {hookErrorText(event.lastError)}
                </p>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function ThemeSection({ status }: { status: SystemStatusResponse }) {
  const t = useTranslate(coreMessages);
  const { theme } = status;
  return (
    <section aria-labelledby="system-theme" className="flex flex-col gap-2">
      <h2 id="system-theme" className="text-lg font-semibold">
        {t("system.theme")}
      </h2>
      {theme.active === null ? (
        <p role="alert" className="rounded-md border border-danger p-3">
          {t("system.themeNone")}
        </p>
      ) : (
        <p>{t("system.themeActive", { name: theme.active.name, version: theme.active.version })}</p>
      )}
      {theme.active !== null && theme.active.name !== theme.requested && (
        <p>{t("system.themeRequested", { name: theme.requested })}</p>
      )}
      {theme.restartRequired && <p role="status">{t("system.restartRequired")}</p>}
      <h3 className="font-medium">{t("system.themes")}</h3>
      <ul className="flex flex-col gap-1">
        {theme.available.map((item) => (
          <li key={item.source}>
            <code>{item.name ?? item.source}</code>
            {item.version !== null && ` ${item.version}`}
            {item.base && ` (${t("system.themeBase")})`}
            {item.problem !== null && (
              <span className="block text-muted-foreground">
                {t("system.themeRefused", {
                  field: item.problem.field,
                  message: item.problem.message,
                })}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function PageCacheSection({ cache }: { cache: PageCacheStatus }) {
  const t = useTranslate(coreMessages);
  const format = useFormat();
  const queryClient = useQueryClient();
  const [cleared, setCleared] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const size = (bytes: number) =>
    format.number(bytes / (1024 * 1024), {
      style: "unit",
      unit: "megabyte",
      maximumFractionDigits: 1,
    });
  const lookups = cache.hits + cache.misses;

  async function clear() {
    setBusy(true);
    setError(null);
    try {
      setCleared((await cms.request(api.system.clearCache)).cleared);
      await queryClient.invalidateQueries({ queryKey: systemStatusQuery.queryKey });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="system-page-cache" className="flex flex-col gap-2">
      <h2 id="system-page-cache" className="text-lg font-semibold">
        {t("system.pageCache")}
      </h2>
      <p className="text-muted-foreground">{t("system.pageCacheHelp")}</p>
      {!cache.enabled ? (
        <p>{t("system.pageCacheOff")}</p>
      ) : (
        <>
          <p>
            {t("system.pageCacheEntries", {
              count: cache.entries,
              used: size(cache.bytes),
              max: size(cache.maxBytes),
            })}
          </p>
          <p>
            {lookups === 0
              ? t("system.pageCacheNoVisits")
              : t("system.pageCacheHitRate", {
                  rate: format.number(cache.hits / lookups, {
                    style: "percent",
                    maximumFractionDigits: 1,
                  }),
                })}
          </p>
          <Button className="self-start" disabled={busy} onClick={() => void clear()}>
            {t("system.pageCacheClear")}
          </Button>
        </>
      )}
      {cleared !== null && <p role="status">{t("system.pageCacheCleared", { count: cleared })}</p>}
      {error !== null && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
