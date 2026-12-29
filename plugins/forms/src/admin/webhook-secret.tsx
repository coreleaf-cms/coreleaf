// The webhook's secret: shown on request, copied, and made again after a
// confirmation, since the receiver needs the new one.
import { Button, type PluginApiClient, useTranslate } from "@coreleaf/admin-ui";
import { useEffect, useId, useState } from "react";
import { texts } from "./texts.ts";
import { Alert, Confirm, errorStatus, errorText, Status, styles } from "./ui.tsx";

interface SecretResponse {
  readonly secret: string | null;
  readonly source: "env" | "encrypted" | null;
}

export function WebhookSecret({ api }: { readonly api: PluginApiClient }) {
  const t = useTranslate(texts);
  const base = useId();
  const [state, setState] = useState<SecretResponse | null>(null);
  const [shown, setShown] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<SecretResponse>("/webhook-secret")
      .then(setState, (failure) => setError(t("failed", { message: errorText(failure) })));
  }, [api, t]);

  async function renew() {
    setBusy(true);
    try {
      setState(await api.post<SecretResponse>("/webhook-secret", { confirm: true }));
      setShown(true);
      setStatus(t("webhook.made"));
    } catch (failure) {
      // Refused: the site has no encryption key to keep it with.
      setError(
        errorStatus(failure) === 409
          ? t("webhook.missing")
          : t("failed", { message: errorText(failure) }),
      );
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }

  return (
    <section style={styles.box} aria-labelledby={`${base}-title`}>
      <h2 id={`${base}-title`} style={styles.subheading}>
        {t("webhook.title")}
      </h2>
      <p style={styles.muted}>{t("webhook.help")}</p>
      {state !== null && state.secret === null && (
        <div style={styles.stack}>
          <p style={{ margin: 0 }}>{t("webhook.none")}</p>
          <div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void renew()}
            >
              {t("webhook.make")}
            </Button>
          </div>
        </div>
      )}
      {state?.secret != null && (
        <div style={styles.stack}>
          <p style={{ fontWeight: 600, fontSize: "0.875rem", margin: 0 }}>{t("webhook.secret")}</p>
          <p style={styles.code}>{shown ? state.secret : "•".repeat(24)}</p>
          <div style={styles.row}>
            <Button type="button" size="sm" variant="secondary" onClick={() => setShown(!shown)}>
              {shown ? t("webhook.hide") : t("webhook.show")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                const secret = state.secret ?? "";
                navigator.clipboard.writeText(secret).then(
                  () => setStatus(t("webhook.copied")),
                  (failure) => setError(t("failed", { message: errorText(failure) })),
                );
              }}
            >
              {t("webhook.copy")}
            </Button>
            {state.source === "encrypted" && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(true)}>
                {t("webhook.new")}
              </Button>
            )}
          </div>
          {state.source === "env" && <p style={styles.muted}>{t("webhook.fromEnv")}</p>}
        </div>
      )}
      {error !== null && <Alert>{error}</Alert>}
      <Status message={status} />
      <Confirm
        open={asking}
        title={t("webhook.newTitle")}
        body={t("webhook.newBody")}
        confirm={t("webhook.new")}
        busy={busy}
        onClose={() => setAsking(false)}
        onConfirm={() => void renew()}
      />
    </section>
  );
}
