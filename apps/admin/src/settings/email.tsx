import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  registerMessages,
  useTranslate,
} from "@coreleaf/admin-ui";
import { ApiError, type MailStatusResponse } from "@coreleaf/sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleCheck, CircleX } from "lucide-react";
import { useState } from "react";
import { cms } from "../client.ts";

/** Settings › Email's texts: loaded with the screen, never in the boot. */
export const emailMessages = registerMessages("email", {
  en: {
    "email.server": "Mail server",
    "email.serverHelp":
      "Set in cms.config.ts, with its credentials in environment variables. Read-only here.",
    "email.none":
      "Your site has no mail server, so it sends no email: a form's notifications are not sent, and its submissions are kept as usual. Add mail to cms.config.ts:",
    "email.host": "Server",
    "email.security": "Security",
    "email.tls": "TLS from the start",
    "email.starttls": "STARTTLS, always required",
    "email.from": "Sent from",
    "email.credentials": "Credentials",
    "email.credentialsNone": "None",
    "email.credentialsSet": "Set",
    "email.credentialsMissing": "Missing",
    "email.limit": "Limit",
    "email.limitValue": "{count} messages an hour per plugin",
    "email.queue": "Queue",
    "email.pending": "Waiting to be sent: {count}",
    "email.dead": "Not sent after every attempt: {count}",
    "email.queueHelp": "Failed messages are listed in System, with their plugin.",
    "email.system": "Open System",
    "email.test": "Test message",
    "email.testHelp": "Sends a message now to your own address, {email}. At most 5 an hour.",
    "email.send": "Send a test email",
    "email.sending": "Sending…",
    "email.sent": "Sent to {email}. Check your inbox, and its spam folder.",
  },
  es: {
    "email.server": "Servidor de correo",
    "email.serverHelp":
      "Se define en cms.config.ts, con sus credenciales en variables de entorno. Aquí es de solo lectura.",
    "email.none":
      "Tu sitio no tiene servidor de correo, así que no envía correos: las notificaciones de un formulario no salen y sus envíos se guardan igual. Añade mail a cms.config.ts:",
    "email.host": "Servidor",
    "email.security": "Seguridad",
    "email.tls": "TLS desde el inicio",
    "email.starttls": "STARTTLS, siempre obligatorio",
    "email.from": "Se envía desde",
    "email.credentials": "Credenciales",
    "email.credentialsNone": "Ninguna",
    "email.credentialsSet": "Definidas",
    "email.credentialsMissing": "Faltan",
    "email.limit": "Límite",
    "email.limitValue": "{count} correos por hora por plugin",
    "email.queue": "Cola",
    "email.pending": "Esperando envío: {count}",
    "email.dead": "Sin enviar tras todos los intentos: {count}",
    "email.queueHelp": "Los correos que fallan aparecen en Sistema, con su plugin.",
    "email.system": "Abrir Sistema",
    "email.test": "Correo de prueba",
    "email.testHelp":
      "Envía ahora un correo a tu propia dirección, {email}. Como mucho 5 por hora.",
    "email.send": "Enviar un correo de prueba",
    "email.sending": "Enviando…",
    "email.sent": "Enviado a {email}. Revisa tu bandeja de entrada y la de spam.",
  },
});

const EXAMPLE = `mail: {
  transport: "smtp",
  host: "smtp.example.com",
  auth: { user: { $env: "SMTP_USER" }, pass: { $env: "SMTP_PASS" } },
  from: { address: "hello@example.com" },
},`;

const statusQuery = {
  queryKey: ["mail", "status"],
  queryFn: async (): Promise<MailStatusResponse> =>
    cms.request((await import("@coreleaf/sdk/mail")).mailStatus),
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:gap-4">
      <dt className="text-muted-foreground sm:w-40 sm:shrink-0">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Settings › Email (ADR 0059): the transport read-only, the queue, a test message. */
export function EmailSettings({ email, siteName }: { email: string; siteName: string | null }) {
  const t = useTranslate(emailMessages);
  const client = useQueryClient();
  const status = useQuery(statusQuery).data;
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  if (status === undefined) return null;
  const { transport, queue } = status;

  async function sendTest() {
    setSending(true);
    setResult(null);
    try {
      const sent = await cms.request((await import("@coreleaf/sdk/mail")).sendTestMail);
      setResult({ ok: true, text: t("email.sent", { email: sent.sentTo }) });
    } catch (error) {
      setResult({
        ok: false,
        text: error instanceof ApiError ? error.message : String(error),
      });
    } finally {
      setSending(false);
      void client.invalidateQueries({ queryKey: statusQuery.queryKey });
    }
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{t("email.server")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {transport === null ? (
            <>
              <p>{t("email.none")}</p>
              <pre className="overflow-x-auto rounded-md border border-border p-3 font-mono text-xs">
                {EXAMPLE}
              </pre>
            </>
          ) : (
            <>
              <p className="text-muted-foreground">{t("email.serverHelp")}</p>
              <dl className="flex flex-col gap-3">
                <Row label={t("email.host")}>
                  <code>
                    {transport.host}:{transport.port}
                  </code>
                </Row>
                <Row label={t("email.security")}>
                  {transport.secure ? t("email.tls") : t("email.starttls")}
                </Row>
                <Row label={t("email.from")}>
                  {transport.from.name ?? siteName ?? ""} &lt;{transport.from.address}&gt;
                </Row>
                <Row label={t("email.credentials")}>
                  {transport.auth === null ? (
                    t("email.credentialsNone")
                  ) : (
                    <span className="flex flex-wrap items-center gap-2">
                      <code>{transport.auth.user}</code>
                      <code>{transport.auth.password}</code>
                      <Badge
                        tone={transport.auth.set ? "success" : "danger"}
                        icon={transport.auth.set ? CircleCheck : CircleX}
                      >
                        {transport.auth.set
                          ? t("email.credentialsSet")
                          : t("email.credentialsMissing")}
                      </Badge>
                    </span>
                  )}
                </Row>
                <Row label={t("email.limit")}>
                  {t("email.limitValue", { count: transport.maxPerHour })}
                </Row>
              </dl>
            </>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("email.queue")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <p>{t("email.pending", { count: queue.pending })}</p>
          <p>{t("email.dead", { count: queue.dead })}</p>
          <p className="text-muted-foreground">
            {t("email.queueHelp")}{" "}
            <Link to="/settings/$section" params={{ section: "system" }} className="underline">
              {t("email.system")}
            </Link>
          </p>
        </CardContent>
      </Card>
      {transport !== null && (
        <Card>
          <CardHeader>
            <CardTitle>{t("email.test")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-muted-foreground">{t("email.testHelp", { email })}</p>
              <Button type="button" disabled={sending} onClick={() => void sendTest()}>
                {sending ? t("email.sending") : t("email.send")}
              </Button>
            </div>
            {result !== null && (
              <p role={result.ok ? "status" : "alert"} className={result.ok ? "" : "text-danger"}>
                {result.text}
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}
