import { Button, Input, Label, useTranslate } from "@coreleaf/admin-ui";
import { api, fieldErrors, type Setting, type SettingsResponse } from "@coreleaf/sdk";
import { type ReactNode, useId, useState } from "react";
import { cms } from "../client.ts";
import { useIssueText } from "../issues.ts";
import { coreMessages } from "../messages.ts";

/**
 * A secret setting (ADR 0025): where its value comes from, and a field to
 * store a new one encrypted, or remove it. The value is never shown.
 */
export function SecretRow({
  setting,
  encryption,
  onStored,
  label,
  description,
}: {
  setting: Setting;
  encryption: boolean;
  onStored: (response: SettingsResponse) => void;
  /** What it is called; its key by default. */
  label?: ReactNode;
  description?: string | undefined;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const [value, setValue] = useState("");
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const issueText = useIssueText();
  const status = setting.secret;
  if (status === null) return null;

  const state =
    status.source === "env" && status.env !== null
      ? t("settings.secretFromEnv", { env: status.env })
      : status.available
        ? t("settings.secretSet")
        : t("settings.secretNotSet");
  const editable = encryption && !setting.locked;

  async function store(next: string | null) {
    setBusy(true);
    setErrors([]);
    try {
      onStored(
        await cms.request(api.settings.update, { body: { values: { [setting.key]: next } } }),
      );
      setValue("");
    } catch (caught) {
      const found = fieldErrors(caught);
      setErrors([
        ...new Set(
          [...(found.fields[`values.${setting.key}`] ?? []), ...found.form].map(issueText),
        ),
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4 first:border-0 first:pt-0">
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={id}>{label ?? <code>{setting.key}</code>}</Label>
        <span className="text-xs text-muted-foreground">
          {state}
          {setting.locked && ` · ${t("settings.locked")}`}
        </span>
      </div>
      {description !== undefined && <p className="text-sm text-muted-foreground">{description}</p>}
      {status.error !== null && <p className="text-sm text-danger">{status.error}</p>}
      <div className="flex gap-2">
        <Input
          id={id}
          type="password"
          autoComplete="off"
          placeholder={t("settings.secretValue")}
          disabled={!editable || busy}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button
          type="button"
          variant="secondary"
          disabled={!editable || busy || value === ""}
          onClick={() => void store(value)}
        >
          {t("settings.secretSave")}
          <span className="sr-only">: {label ?? setting.key}</span>
        </Button>
        {status.source === "encrypted" && (
          <Button
            type="button"
            variant="ghost"
            disabled={setting.locked || busy}
            onClick={() => void store(null)}
          >
            {t("settings.secretRemove")}
            <span className="sr-only">: {label ?? setting.key}</span>
          </Button>
        )}
      </div>
      {errors.map((message) => (
        <p key={message} role="alert" className="text-sm text-danger">
          {message}
        </p>
      ))}
    </div>
  );
}
