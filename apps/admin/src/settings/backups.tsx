import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  registerMessages,
  useFormat,
  useTranslate,
} from "@coreleaf/admin-ui";
import { ApiError, type BackupsStatusResponse } from "@coreleaf/sdk";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX, KeyRound, Loader } from "lucide-react";
import { useState } from "react";
import { cms } from "../client.ts";

/** Settings › Backups' texts: loaded with the screen, never in the boot. */
export const backupsMessages = registerMessages("backups", {
  en: {
    "backups.key":
      "The backup does not include the encryption key. Keep it somewhere else: without it, a restore leaves out the secrets.",
    "backups.schedule": "Schedule",
    "backups.scheduleHelp":
      "Set in cms.config.ts, with the bucket's credentials in environment variables. Read-only here.",
    "backups.none":
      "Your site makes no scheduled backups. Make one now on the server with cms backup <file.tar.gz>, or add backups to cms.config.ts with a private bucket of their own:",
    "backups.postgres":
      "cms.config.ts sets backups, but this site's database is Postgres: scheduled backups are for SQLite. Back up Postgres with pg_dump, as the production guide shows.",
    "backups.every": "Every",
    "backups.everyValue": "{count} hours",
    "backups.keep": "Keeps",
    "backups.keepValue": "the newest {count}",
    "backups.where": "Bucket",
    "backups.bucketMedia": "Media bucket",
    "backups.bucketMediaYes": "Copied into each backup",
    "backups.bucketMediaNo": "Not copied: back that bucket up on its own",
    "backups.last": "Last backup",
    "backups.lastNone": "No backup made yet.",
    "backups.lastGood": "Last good backup: {date}, {size}.",
    "backups.lastFailed": "The last attempt, {date}, failed:",
    "backups.next": "Next: {date}.",
    "backups.running": "Making a backup…",
    "backups.ok": "Up to date",
    "backups.failed": "Failing",
    "backups.run": "Back up now",
    "backups.started": "The backup started. This page shows when it is done.",
  },
  es: {
    "backups.key":
      "La copia no incluye la clave de cifrado. Guárdala en otro lugar: sin ella, una restauración deja fuera los secretos.",
    "backups.schedule": "Programación",
    "backups.scheduleHelp":
      "Se define en cms.config.ts, con las credenciales del bucket en variables de entorno. Aquí es de solo lectura.",
    "backups.none":
      "Tu sitio no hace copias programadas. Haz una ahora en el servidor con cms backup <archivo.tar.gz>, o añade backups a cms.config.ts con un bucket privado propio:",
    "backups.postgres":
      "cms.config.ts define backups, pero la base de datos de este sitio es Postgres: las copias programadas son para SQLite. Haz la copia de Postgres con pg_dump, como indica la guía de producción.",
    "backups.every": "Cada",
    "backups.everyValue": "{count} horas",
    "backups.keep": "Conserva",
    "backups.keepValue": "las {count} más recientes",
    "backups.where": "Bucket",
    "backups.bucketMedia": "Bucket de medios",
    "backups.bucketMediaYes": "Se copia en cada copia",
    "backups.bucketMediaNo": "No se copia: haz una copia aparte de ese bucket",
    "backups.last": "Última copia",
    "backups.lastNone": "Todavía no se ha hecho ninguna copia.",
    "backups.lastGood": "Última copia correcta: {date}, {size}.",
    "backups.lastFailed": "El último intento, {date}, falló:",
    "backups.next": "Siguiente: {date}.",
    "backups.running": "Haciendo una copia…",
    "backups.ok": "Al día",
    "backups.failed": "Con fallos",
    "backups.run": "Hacer una copia ahora",
    "backups.started": "La copia empezó. Esta página muestra cuándo termina.",
  },
});

const EXAMPLE = `backups: {
  storage: {
    driver: "s3",
    id: "backups",
    endpoint: "https://<account>.r2.cloudflarestorage.com",
    region: "auto",
    bucket: "my-site-backups",
    accessKeyId: { $env: "CMS_BACKUP_ACCESS_KEY_ID" },
    secretAccessKey: { $env: "CMS_BACKUP_SECRET_ACCESS_KEY" },
  },
  keep: 7,
},`;

const statusQuery = queryOptions({
  queryKey: ["system", "backups"],
  queryFn: async (): Promise<BackupsStatusResponse> =>
    cms.request((await import("@coreleaf/sdk/status")).backupsStatus),
  // While one runs, the page follows it.
  refetchInterval: (query) =>
    query.state.data?.configured === true && query.state.data.running ? 3000 : false,
});

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:gap-4">
      <dt className="text-muted-foreground sm:w-40 sm:shrink-0">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Settings › Backups (ADR 0060): the schedule read-only, the last and next backups, and Back up now. */
export function BackupsSettings() {
  const t = useTranslate(backupsMessages);
  const format = useFormat();
  const client = useQueryClient();
  const status = useQuery(statusQuery).data;
  const [starting, setStarting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  if (status === undefined) return null;
  const when = (at: string) =>
    format.date(new Date(at), { dateStyle: "medium", timeStyle: "short" });
  const size = (bytes: number) =>
    format.number(bytes / 1024 / 1024, {
      style: "unit",
      unit: "megabyte",
      maximumFractionDigits: 1,
    });

  async function run() {
    setStarting(true);
    setResult(null);
    try {
      await cms.request((await import("@coreleaf/sdk/status")).runBackup);
      setResult({ ok: true, text: t("backups.started") });
    } catch (error) {
      setResult({ ok: false, text: error instanceof ApiError ? error.message : String(error) });
    } finally {
      setStarting(false);
      void client.invalidateQueries({ queryKey: ["system"] });
    }
  }

  const keyNote = (
    <p className="flex items-start gap-2 rounded-md border border-warning p-3">
      <KeyRound aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{t("backups.key")}</span>
    </p>
  );

  if (!status.configured) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("backups.schedule")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {status.problem === "postgres" ? (
            <p role="alert">{t("backups.postgres")}</p>
          ) : (
            <>
              <p>{t("backups.none")}</p>
              <pre className="overflow-x-auto rounded-md border border-border p-3 font-mono text-xs">
                {EXAMPLE}
              </pre>
            </>
          )}
          {keyNote}
        </CardContent>
      </Card>
    );
  }

  const failing = status.lastError !== null;
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            {t("backups.last")}
            {status.lastAttemptAt !== null && (
              <Badge tone={failing ? "danger" : "success"} icon={failing ? CircleX : CircleCheck}>
                {failing ? t("backups.failed") : t("backups.ok")}
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {status.lastSuccessAt === null || status.lastBytes === null ? (
            <p>{t("backups.lastNone")}</p>
          ) : (
            <p>
              {t("backups.lastGood", {
                date: when(status.lastSuccessAt),
                size: size(status.lastBytes),
              })}
            </p>
          )}
          {failing && status.lastAttemptAt !== null && (
            <div role="alert" className="flex flex-col gap-1">
              <p>{t("backups.lastFailed", { date: when(status.lastAttemptAt) })}</p>
              <p className="whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground">
                {status.lastError}
              </p>
            </div>
          )}
          {status.running ? (
            <p role="status" className="flex items-center gap-2">
              <Loader aria-hidden="true" className="size-4 animate-spin" />
              {t("backups.running")}
            </p>
          ) : (
            <p className="text-muted-foreground">
              {t("backups.next", { date: when(status.nextAt) })}
            </p>
          )}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Button
              type="button"
              className="self-start"
              disabled={starting || status.running}
              onClick={() => void run()}
            >
              {t("backups.run")}
            </Button>
            {result !== null && (
              <p role={result.ok ? "status" : "alert"} className={result.ok ? "" : "text-danger"}>
                {result.text}
              </p>
            )}
          </div>
          {keyNote}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("backups.schedule")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-muted-foreground">{t("backups.scheduleHelp")}</p>
          <dl className="flex flex-col gap-3">
            <Row label={t("backups.every")}>
              {t("backups.everyValue", { count: status.everyHours })}
            </Row>
            <Row label={t("backups.keep")}>{t("backups.keepValue", { count: status.keep })}</Row>
            <Row label={t("backups.where")}>
              <code>{status.storage}</code>
            </Row>
            <Row label={t("backups.bucketMedia")}>
              {status.includeBucketMedia ? t("backups.bucketMediaYes") : t("backups.bucketMediaNo")}
            </Row>
          </dl>
        </CardContent>
      </Card>
    </>
  );
}
