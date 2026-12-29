import { useTranslate } from "@coreleaf/admin-ui";
import type { ConfigStatusResponse } from "@coreleaf/sdk";
import { coreMessages } from "../messages.ts";

/** Required secrets the server cannot read: the dashboard shows them too. */
export function MissingSecrets({ status }: { status: ConfigStatusResponse }) {
  const t = useTranslate(coreMessages);
  const missing = status.secrets.filter((secret) => secret.required && !secret.available);
  if (missing.length === 0) return null;
  return (
    <div role="alert" className="rounded-md border border-danger p-4 text-sm">
      <h2 className="font-medium">{t("configFiles.missingSecrets")}</h2>
      <ul className="mt-2 list-disc pl-5">
        {missing.map((secret) => (
          <li key={secret.key}>
            <code>{secret.key}</code>
            {secret.env !== null && <> · {t("settings.secretFromEnv", { env: secret.env })}</>}
            {secret.error !== null && <>: {secret.error}</>}
          </li>
        ))}
      </ul>
    </div>
  );
}
