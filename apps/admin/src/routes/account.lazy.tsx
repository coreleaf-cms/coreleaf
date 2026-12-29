import { Button, Input, Label, useTranslate } from "@coreleaf/admin-ui";
import { UpdateOwnAccountInputSchema } from "@coreleaf/schema";
import { api, fieldErrors } from "@coreleaf/sdk";
import { useQueryClient } from "@tanstack/react-query";
import { createLazyRoute, getRouteApi, useRouter } from "@tanstack/react-router";
import { type FormEvent, useId, useState } from "react";
import { PasswordForm } from "../account/password-form.tsx";
import { cms } from "../client.ts";
import { coreMessages } from "../messages.ts";
import { meQuery } from "../session.ts";

const session = getRouteApi("/session");

/** One's own account, for every role: the name and the password (D6 of phase 2 task 10). */
function Account() {
  const t = useTranslate(coreMessages);
  const { me } = session.useRouteContext();
  const queryClient = useQueryClient();
  const router = useRouter();
  const id = useId();
  const [name, setName] = useState(me.name);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameStatus, setNameStatus] = useState<string | null>(null);
  const [passwordStatus, setPasswordStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNameStatus(null);
    const parsed = UpdateOwnAccountInputSchema.safeParse({ name });
    if (!parsed.success) {
      setNameError(parsed.error.issues[0]?.message ?? null);
      return;
    }
    setNameError(null);
    setBusy(true);
    try {
      const updated = await cms.request(api.account.update, { body: parsed.data });
      queryClient.setQueryData(meQuery.queryKey, updated);
      // The layout reads the user from the route's context: load it again.
      await router.invalidate();
      setName(updated.name);
      setNameStatus(t("account.nameSaved"));
    } catch (error) {
      const found = fieldErrors(error);
      setNameError(found.fields["name"]?.[0]?.message ?? found.form[0]?.message ?? null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex max-w-xl flex-col gap-8">
      <h1 className="text-2xl font-semibold">{t("account.title")}</h1>
      <form className="flex flex-col gap-4" onSubmit={saveName} noValidate>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-name`}>{t("account.name")}</Label>
          <Input
            id={`${id}-name`}
            value={name}
            autoComplete="name"
            onChange={(e) => setName(e.target.value)}
            {...(nameError !== null && { "aria-invalid": true })}
          />
          {nameError !== null && <p className="text-sm text-danger">{nameError}</p>}
        </div>
        <div className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("account.email")}</span>
          <span>{me.email}</span>
          <span className="text-muted-foreground">{t("account.emailHelp")}</span>
        </div>
        <Button type="submit" className="self-start" disabled={busy}>
          {t("account.saveName")}
        </Button>
        {nameStatus !== null && (
          <p role="status" className="text-sm">
            {nameStatus}
          </p>
        )}
      </form>
      <section aria-labelledby={`${id}-password`} className="flex flex-col gap-4">
        <h2 id={`${id}-password`} className="text-lg font-semibold">
          {t("account.passwordTitle")}
        </h2>
        <PasswordForm
          onChanged={async () => {
            await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
            setPasswordStatus(t("account.passwordChanged"));
          }}
        />
        {passwordStatus !== null && (
          <p role="status" className="text-sm">
            {passwordStatus}
          </p>
        )}
      </section>
    </section>
  );
}

export const AccountRoute = createLazyRoute("/session/account")({ component: Account });
