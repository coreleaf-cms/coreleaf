import { Button, Input, Label, useTranslate } from "@coreleaf/admin-ui";
import { ChangeOwnPasswordInputSchema } from "@coreleaf/schema";
import { api, fieldErrors } from "@coreleaf/sdk";
import { type FormEvent, useId, useState } from "react";
import { cms } from "../client.ts";
import { coreMessages } from "../messages.ts";

type Field = "currentPassword" | "newPassword" | "repeat";

/**
 * Changes one's own password with the current one (D6 of phase 2 task 10).
 * The server ends the other sessions and renews this one.
 */
export function PasswordForm({ onChanged }: { onChanged(): Promise<void> | void }) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const input = {
      currentPassword: String(data.get("currentPassword") ?? ""),
      newPassword: String(data.get("newPassword") ?? ""),
    };
    const next: Partial<Record<Field, string>> = {};
    const parsed = ChangeOwnPasswordInputSchema.safeParse(input);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if ((field === "currentPassword" || field === "newPassword") && next[field] === undefined) {
          next[field] = issue.message;
        }
      }
    }
    if (input.newPassword !== String(data.get("repeat") ?? "")) {
      next.repeat = t("account.passwordsDiffer");
    }
    setErrors(next);
    setFormError(null);
    if (Object.keys(next).length > 0) return;
    setBusy(true);
    try {
      await cms.request(api.account.changePassword, { body: input });
      form.reset();
      await onChanged();
    } catch (error) {
      const found = fieldErrors(error);
      const fromServer: Partial<Record<Field, string>> = {};
      for (const name of ["currentPassword", "newPassword"] as const) {
        const message = found.fields[name]?.[0]?.message;
        if (message !== undefined) fromServer[name] = message;
      }
      setErrors(fromServer);
      setFormError(found.form[0]?.message ?? null);
    } finally {
      setBusy(false);
    }
  }

  const field = (name: Field, label: string, autoComplete: string) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`${id}-${name}`}>{label}</Label>
      <Input
        id={`${id}-${name}`}
        name={name}
        type="password"
        autoComplete={autoComplete}
        aria-describedby={errors[name] !== undefined ? `${id}-${name}-error` : undefined}
        {...(errors[name] !== undefined && { "aria-invalid": true })}
      />
      {errors[name] !== undefined && (
        <p id={`${id}-${name}-error`} className="text-sm text-danger">
          {errors[name]}
        </p>
      )}
    </div>
  );

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      {field("currentPassword", t("account.currentPassword"), "current-password")}
      {field("newPassword", t("account.newPassword"), "new-password")}
      {field("repeat", t("account.repeatPassword"), "new-password")}
      {formError !== null && (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      )}
      <Button type="submit" className="self-start" disabled={busy}>
        {busy ? t("account.changingPassword") : t("account.changePassword")}
      </Button>
    </form>
  );
}
