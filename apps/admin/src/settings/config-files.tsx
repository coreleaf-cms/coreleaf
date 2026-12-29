import { Button, useFormat, useTranslate } from "@coreleaf/admin-ui";
import {
  ApiError,
  api,
  type ConfigExportResponse,
  ConfigImportResponseSchema,
  ConfigInvalidDetailsSchema,
  type ConfigStatusResponse,
} from "@coreleaf/sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { cms } from "../client.ts";
import { coreMessages } from "../messages.ts";
import { configStatusQuery } from "../queries.ts";
import { type ImportPlan, importPlan, shortValue } from "./import-plan.ts";
import { MissingSecrets } from "./missing-secrets.tsx";

/** Where the copy of the database taken before an import is, as a person reads it. */
function snapshotPlace(snapshot: unknown): string | null {
  if (snapshot === null || typeof snapshot !== "object") return null;
  const s = snapshot as { dialect?: unknown; file?: unknown; schema?: unknown };
  if (s.dialect === "sqlite" && typeof s.file === "string") return s.file;
  if (s.dialect === "postgres" && typeof s.schema === "string") return `schema ${s.schema}`;
  return null;
}

/**
 * The config files (D7 of phase 2 task 10, ADR 0010): whether the database
 * drifted from them, an export, and an import planned, reviewed and applied
 * by its hash.
 */
export function ConfigFiles() {
  const status = useQuery(configStatusQuery).data;
  return (
    <div className="flex flex-col gap-8">
      {status !== undefined && <Status status={status} />}
      <Export />
      <Import />
    </div>
  );
}

function Status({ status }: { status: ConfigStatusResponse }) {
  const t = useTranslate(coreMessages);
  const format = useFormat();
  const last = status.lastSync;
  return (
    <section aria-labelledby="config-status" className="flex flex-col gap-2 text-sm">
      <h2 id="config-status" className="text-lg font-semibold">
        {t("configFiles.status")}
      </h2>
      <MissingSecrets status={status} />
      <p>
        {last === null
          ? t("configFiles.neverSynced")
          : t(last.action === "export" ? "configFiles.lastExport" : "configFiles.lastImport", {
              date: format.date(new Date(last.at), { dateStyle: "medium", timeStyle: "short" }),
            })}
      </p>
      <p className={status.drift ? "font-medium" : "text-muted-foreground"}>
        {status.drift ? `⚠ ${t("configFiles.drift")}` : t("configFiles.inSync")}
      </p>
    </section>
  );
}

function Export() {
  const t = useTranslate(coreMessages);
  const queryClient = useQueryClient();
  const [result, setResult] = useState<ConfigExportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setResult(await cms.request(api.config.export));
      await queryClient.invalidateQueries({ queryKey: configStatusQuery.queryKey });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="config-export" className="flex flex-col gap-3 text-sm">
      <h2 id="config-export" className="text-lg font-semibold">
        {t("configFiles.export")}
      </h2>
      <p className="text-muted-foreground">{t("configFiles.exportHelp")}</p>
      <Button className="self-start" disabled={busy} onClick={() => void run()}>
        {t("configFiles.exportRun")}
      </Button>
      {result !== null && (
        <div role="status" className="flex flex-col gap-1">
          <p>
            {t("configFiles.exported", {
              written: result.written.length,
              removed: result.removed.length,
            })}
          </p>
          {result.kept.length > 0 && (
            <p className="text-muted-foreground">
              {t("configFiles.kept")} {result.kept.join(", ")}
            </p>
          )}
          {result.notices.map((notice) => (
            <p key={notice} className="text-muted-foreground">
              {notice}
            </p>
          ))}
        </div>
      )}
      {error !== null && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

function Import() {
  const t = useTranslate(coreMessages);
  const translate = t as unknown as (key: string, values?: Record<string, unknown>) => string;
  const queryClient = useQueryClient();
  const id = useId();
  const [prune, setPrune] = useState(false);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<{ file: string; messages: string[] }[]>([]);
  const [busy, setBusy] = useState(false);

  /** A plan from an answer or from an error's details; false when it is neither. */
  function settle(value: unknown): boolean {
    // An error's details carry the new plan with the error's own status.
    const plan =
      value !== null && typeof value === "object" ? { ...value, status: "planned" } : value;
    const parsed = ConfigImportResponseSchema.safeParse(plan);
    if (!parsed.success) return false;
    setPlan(importPlan(parsed.data));
    setConfirmed(false);
    return true;
  }

  function failed(failure: unknown) {
    if (failure instanceof ApiError) {
      if (failure.code === "plan_changed" && settle(failure.details)) {
        setNotice(t("configFiles.planChanged"));
        return;
      }
      if (failure.code === "migration_needs_confirmation" && settle(failure.details)) return;
      const files = ConfigInvalidDetailsSchema.safeParse(failure.details);
      if (failure.code === "config_invalid" && files.success) {
        setPlan(null);
        setInvalid(
          files.data.files.map(({ file, issues }) => ({
            file,
            messages: issues.map((issue) =>
              issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`,
            ),
          })),
        );
        return;
      }
    }
    setError(failure instanceof Error ? failure.message : String(failure));
  }

  async function review() {
    setBusy(true);
    setNotice(null);
    setError(null);
    setInvalid([]);
    try {
      const response = await cms.request(api.config.import, {
        query: { dryRun: "true", ...(prune && { prune: "true" }) },
      });
      settle(response);
    } catch (failure) {
      failed(failure);
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (plan === null) return;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const response = await cms.request(api.config.import, {
        query: {
          expectedPlanHash: plan.hash,
          ...(prune && { prune: "true" }),
          ...(confirmed && { confirm: "true" }),
        },
      });
      setPlan(null);
      const place = snapshotPlace(response.snapshot);
      setNotice(
        response.status === "unchanged"
          ? t("configFiles.nothingToImport")
          : place === null
            ? t("configFiles.imported")
            : t("configFiles.importedSnapshot", { place }),
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["definitions"] }),
        queryClient.invalidateQueries({ queryKey: ["settings"] }),
        queryClient.invalidateQueries({ queryKey: ["site"] }),
        queryClient.invalidateQueries({ queryKey: configStatusQuery.queryKey }),
      ]);
    } catch (failure) {
      failed(failure);
    } finally {
      setBusy(false);
    }
  }

  const empty = plan !== null && plan.items.length === 0 && plan.settings.length === 0;
  return (
    <section aria-labelledby="config-import" className="flex flex-col gap-3 text-sm">
      <h2 id="config-import" className="text-lg font-semibold">
        {t("configFiles.import")}
      </h2>
      <p className="text-muted-foreground">{t("configFiles.importHelp")}</p>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={prune}
          onChange={(e) => {
            setPrune(e.target.checked);
            setPlan(null);
          }}
        />
        {t("configFiles.prune")}
      </label>
      <Button
        variant="secondary"
        className="self-start"
        disabled={busy}
        onClick={() => void review()}
      >
        {t("configFiles.review")}
      </Button>
      {invalid.length > 0 && (
        <div role="alert" className="flex flex-col gap-1 text-danger">
          <p>{t("configFiles.invalid")}</p>
          <ul className="list-disc pl-5">
            {invalid.map(({ file, messages }) => (
              <li key={file}>
                <code>{file}</code>: {messages.join("; ")}
              </li>
            ))}
          </ul>
        </div>
      )}
      {plan !== null && (
        <section
          aria-label={t("configFiles.plan")}
          className="flex flex-col gap-3 rounded-md border border-border p-4"
        >
          {empty ? (
            <p>{t("configFiles.nothingToImport")}</p>
          ) : (
            <>
              <ul className="flex flex-col gap-2">
                {plan.items.map((item) => (
                  <li key={`${item.kind}:${item.slug}`}>
                    <p className="font-medium">
                      {translate(`configFiles.action.${item.action}`, {
                        kind: translate(`configFiles.kind.${item.kind}`),
                        slug: item.slug,
                      })}
                    </p>
                    <ul className="pl-4">
                      {item.lines.map((line) => (
                        <li
                          key={`${line.message}:${JSON.stringify(line.values)}`}
                          className={line.tone === "change" ? "" : "text-danger"}
                        >
                          {line.tone === "change" ? "" : "⚠ "}
                          {translate(line.message, line.values)}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
                {plan.settings.map((setting) => (
                  <li key={setting.key} className={setting.destructive ? "text-danger" : ""}>
                    {setting.destructive ? "⚠ " : ""}
                    {t("configFiles.setting", {
                      key: setting.key,
                      from: shortValue(setting.from),
                      to: shortValue(setting.to),
                    })}
                  </li>
                ))}
              </ul>
              {plan.notices.map((text) => (
                <p key={text} className="text-muted-foreground">
                  {text}
                </p>
              ))}
              {plan.ignored.length > 0 && (
                <p className="text-muted-foreground">
                  {t("configFiles.ignored")} {plan.ignored.join(", ")}
                </p>
              )}
              {plan.destructive && (
                <label className="flex items-center gap-2" htmlFor={`${id}-confirm`}>
                  <input
                    id={`${id}-confirm`}
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  {t("structure.confirmLoss")}
                </label>
              )}
              <Button
                className="self-start"
                disabled={busy || plan.blocked || (plan.destructive && !confirmed)}
                onClick={() => void apply()}
              >
                {t("configFiles.apply")}
              </Button>
            </>
          )}
        </section>
      )}
      {notice !== null && <p role="status">{notice}</p>}
      {error !== null && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
