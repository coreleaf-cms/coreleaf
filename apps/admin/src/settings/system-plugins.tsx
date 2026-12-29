import { Button, useFormat, useTranslate } from "@coreleaf/admin-ui";
import { api, type Job, pluginsApi, statusApi, themeUploadsApi } from "@coreleaf/sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useState } from "react";
import { cms } from "../client.ts";
import { pluginMessages } from "../plugin-messages.ts";
import { pluginsQuery } from "../plugin-queries.ts";
import { appearanceThemesQuery } from "../queries.ts";
import { noticeMessages } from "./notice-messages.ts";

/** `CMS_SAFE_MODE` (ADR 0033): only the bundled plugins are loaded. */
export function SafeModeNotice() {
  const t = useTranslate(pluginMessages);
  return (
    <p role="alert" className="rounded-md border border-warning p-3">
      {t("plugins.safeMode")}
    </p>
  );
}

const session = getRouteApi("/session");

/**
 * The copies of plugins' tables (ADR 0035, ADR 0044): the two newest per
 * plugin are kept; an admin may delete one by hand. Needs `plugins:manage`.
 */
export function PluginCopiesSection() {
  const t = useTranslate(pluginMessages);
  const format = useFormat();
  const queryClient = useQueryClient();
  const { me } = session.useRouteContext();
  const manages = me.capabilities.includes("plugins:manage");
  const copies = useQuery({ ...pluginsQuery, enabled: manages }).data?.snapshots;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!manages || copies === undefined) return null;

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      const next = await cms.request(pluginsApi.deleteSnapshot, { body: { id } });
      queryClient.setQueryData(pluginsQuery.queryKey, next);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="system-plugin-copies" className="flex flex-col gap-2">
      <h2 id="system-plugin-copies" className="text-lg font-semibold">
        {t("system.pluginCopies")}
      </h2>
      <p className="text-muted-foreground">{t("system.pluginCopiesHelp")}</p>
      {error !== null && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {copies.length === 0 ? (
        <p>{t("system.noPluginCopies")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          {copies.map((copy) => {
            const text = t(`system.pluginCopy.${copy.kind}`, {
              plugin: copy.plugin,
              version: copy.version ?? "?",
              date: format.date(new Date(copy.takenAt), {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            });
            return (
              <li key={copy.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span>{text}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  aria-label={`${t("system.deletePluginCopy")}: ${text}`}
                  onClick={() => void remove(copy.id)}
                >
                  {t("system.deletePluginCopy")}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const jobsQuery = {
  queryKey: ["system", "jobs"],
  queryFn: () => cms.request(api.system.jobs),
} as const;

/**
 * Plugins' scheduled jobs (ADR 0041): waiting, running and dead, with the
 * last error of each, and "Retry" for a dead one. Errors are plain text,
 * trimmed by the server.
 */
export function JobsSection() {
  const t = useTranslate(pluginMessages);
  const format = useFormat();
  const queryClient = useQueryClient();
  // Refreshed while some job waits or runs: its state changes on its own.
  const jobs = useQuery({
    ...jobsQuery,
    refetchInterval: (query) =>
      query.state.data?.items.some((job) => job.status !== "dead") === true ? 3000 : false,
  }).data?.items;
  const [error, setError] = useState<string | null>(null);
  const [retried, setRetried] = useState(false);
  const [busy, setBusy] = useState(false);
  if (jobs === undefined) return null;

  async function retry(id: string) {
    setBusy(true);
    setError(null);
    setRetried(false);
    try {
      await cms.request(api.system.retryJob, { params: { id } });
      setRetried(true);
      await queryClient.invalidateQueries({ queryKey: jobsQuery.queryKey });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  const describe = (job: Job) => {
    // The core's mail jobs (ADR 0059) carry their plugin's name: what they are, in words.
    const names = {
      plugin: job.plugin,
      name: job.name === "cms:mail" ? t("system.jobMail") : job.name,
    };
    if (job.status === "dead") return t("system.job.dead", { ...names, count: job.attempts });
    if (job.status === "running") return t("system.job.running", names);
    const date = format.date(new Date(job.runAt), { dateStyle: "medium", timeStyle: "short" });
    return t("system.job.pending", { ...names, date });
  };

  return (
    <section aria-labelledby="system-jobs" className="flex flex-col gap-2">
      <h2 id="system-jobs" className="text-lg font-semibold">
        {t("system.jobs")}
      </h2>
      <p className="text-muted-foreground">{t("system.jobsHelp")}</p>
      {retried && <p role="status">{t("system.jobRetried")}</p>}
      {error !== null && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {jobs.length === 0 ? (
        <p>{t("system.noJobs")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          {jobs.map((job) => (
            <li key={job.id} className="flex items-start justify-between gap-3 px-3 py-2">
              <div className="flex flex-col gap-1">
                <span>
                  {describe(job)}
                  {job.recurring && ` · ${t("system.jobRecurring")}`}
                </span>
                {job.lastError !== null && (
                  <>
                    {job.status !== "dead" && (
                      <span className="text-muted-foreground">
                        {t("system.jobAttempts", { attempts: job.attempts, max: job.maxAttempts })}
                      </span>
                    )}
                    <span className="whitespace-pre-wrap break-words font-mono text-xs">
                      {job.lastError}
                    </span>
                  </>
                )}
              </div>
              {job.status === "dead" && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  aria-label={`${t("system.jobRetry")}: ${describe(job)}`}
                  onClick={() => void retry(job.id)}
                >
                  {t("system.jobRetry")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * On the notice of a theme that cannot be used (ADR 0044): "Return to x.y.z"
 * when an older version of it is kept. Needs `theme:manage` and
 * `plugins:install`: it runs that version.
 */
export function ThemeRollback(props: { subject: string }) {
  const t = useTranslate(noticeMessages);
  const queryClient = useQueryClient();
  const { me } = session.useRouteContext();
  const allowed = ["theme:manage", "plugins:install"].every((c) => me.capabilities.includes(c));
  const name = props.subject.startsWith("theme:") ? props.subject.slice("theme:".length) : null;
  const themes = useQuery({ ...appearanceThemesQuery, enabled: allowed && name !== null }).data;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const target = themes?.themes.find((theme) => theme.name === name)?.versions.rollback ?? null;
  if (!allowed || name === null || target === null) return null;

  async function rollback(theme: string) {
    setBusy(true);
    setError(null);
    try {
      await cms.request(themeUploadsApi.rollback, { body: { theme, confirm: true } });
      await Promise.all(
        [["appearance"], ["system"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 flex flex-col gap-1">
      <Button
        size="sm"
        variant="secondary"
        className="self-start"
        disabled={busy}
        onClick={() => void rollback(name)}
      >
        {t("system.themeRollback", { version: target })}
      </Button>
      {error !== null && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * A secret a restore without the key left out (ADR 0060): a link to where it
 * is written and, for one its plugin made again, the button that dismisses
 * the notice once its new value went where the old one was.
 */
export function LostSecretActions(props: {
  code: "secret_lost" | "secret_regenerated";
  subject: string;
}) {
  const t = useTranslate(noticeMessages);
  const queryClient = useQueryClient();
  const { me } = session.useRouteContext();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = props.subject.startsWith("setting:") ? props.subject.slice("setting:".length) : null;
  if (key === null) return null;
  // `plugin.<package>.<name>`: the package is everything between the first and the last dot.
  const plugin = key.startsWith("plugin.")
    ? key.slice("plugin.".length, key.lastIndexOf("."))
    : null;

  async function dismiss(setting: string) {
    setBusy(true);
    setError(null);
    try {
      await cms.request(statusApi.dismissLostSecret, { body: { key: setting } });
      await queryClient.invalidateQueries({ queryKey: ["system"] });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {plugin !== null && me.capabilities.includes("plugins:manage") && (
        <Link
          to="/plugins"
          search={{ settings: plugin }}
          className="text-sm underline underline-offset-2"
        >
          {t("system.secretSettings")}
        </Link>
      )}
      {props.code === "secret_regenerated" && (
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => void dismiss(key)}>
          {t("system.secretDismiss")}
        </Button>
      )}
      {error !== null && (
        <p role="alert" className="w-full text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
