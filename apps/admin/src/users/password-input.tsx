import { Button, Input, Label, useTranslate } from "@coreleaf/admin-ui";
import { useId, useState } from "react";
import { generatePassword } from "../account/generate-password.ts";
import { coreMessages } from "../messages.ts";

export interface PasswordValue {
  value: string;
  /** Made by "Generate": shown in clear, to copy before it is sent. */
  generated: boolean;
}

export const NO_PASSWORD: PasswordValue = { value: "", generated: false };

/**
 * A password an admin sets for another user, typed or generated (D5 of
 * phase 2 task 10). A generated one is shown once, with Copy; the form clears
 * it after sending, and the user replaces it at the next sign-in.
 */
export function PasswordInput({
  value,
  onChange,
  error,
  label,
}: {
  value: PasswordValue;
  onChange(value: PasswordValue): void;
  error: string | undefined;
  label: string;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`${id}-password`}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={`${id}-password`}
          type={value.generated ? "text" : "password"}
          autoComplete="new-password"
          className={value.generated ? "font-mono" : undefined}
          value={value.value}
          onChange={(e) => {
            setCopied(false);
            onChange({ value: e.target.value, generated: false });
          }}
          aria-describedby={error !== undefined ? `${id}-error` : undefined}
          {...(error !== undefined && { "aria-invalid": true })}
        />
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setCopied(false);
            onChange({ value: generatePassword(), generated: true });
          }}
        >
          {t("users.generate")}
        </Button>
        {value.generated && (
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              void navigator.clipboard.writeText(value.value).then(() => setCopied(true))
            }
          >
            {t("users.copy")}
          </Button>
        )}
      </div>
      {value.generated && (
        <p className="text-sm text-muted-foreground" role="status">
          {copied ? t("users.copied") : t("users.generatedOnce")}
        </p>
      )}
      {error !== undefined && (
        <p id={`${id}-error`} className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
