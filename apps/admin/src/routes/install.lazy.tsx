import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  useTranslate,
} from "@coreleaf/admin-ui";
import {
  api,
  type FieldErrors,
  type FieldIssue,
  fieldErrors,
  MIN_PASSWORD_LENGTH,
} from "@coreleaf/sdk";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createLazyRoute, useNavigate } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
import { cms } from "../client.ts";
import { installQuery, SITE_LOCALES, suggestedLocale, tokenFromHash } from "../install.ts";
import { useIssueText } from "../issues.ts";
import { Logo } from "../logo.tsx";
import { coreMessages } from "../messages.ts";
import { meQuery } from "../session.ts";

/** Takes the token out of the address bar; `""` when the link has none. */
function takeToken(): string {
  const value = tokenFromHash(window.location.hash);
  if (value !== "") {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  return value;
}

/** The link's token, also when the link is opened in a tab already on the installer. */
function useSetupToken(): string {
  const [token, setToken] = useState(takeToken);
  useEffect(() => {
    const update = () => {
      const value = takeToken();
      if (value !== "") setToken(value);
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return token;
}

/** The web installer (ADR 0024): the site's name and language, and the first admin. */
function Install() {
  const t = useTranslate(coreMessages);
  const { data: status } = useSuspenseQuery(installQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const id = useId();
  const linkToken = useSetupToken();
  const issueText = useIssueText();
  const [errors, setErrors] = useState<FieldErrors>({ fields: {}, form: [] });
  const [submitting, setSubmitting] = useState(false);
  if (status === null) return null;

  const defaultLocale = status.locale.locked
    ? status.locale.value
    : suggestedLocale(navigator.languages, status.locale.value);
  const locales = [...new Set([defaultLocale, ...SITE_LOCALES])];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === null) return;
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");
    setSubmitting(true);
    setErrors({ fields: {}, form: [] });
    try {
      const me = await cms.request(api.install.run, {
        body: {
          token: linkToken !== "" ? linkToken : text("token"),
          ...(!status.siteName.locked && { siteName: text("siteName") }),
          ...(!status.locale.locked && { locale: text("locale") }),
          admin: { name: text("name"), email: text("email"), password: text("password") },
          ...(status.sampleContent.available && {
            sampleContent: data.get("sampleContent") === "on",
          }),
        },
      });
      // The response signed the new admin in (ADR 0024).
      queryClient.setQueryData(meQuery.queryKey, me);
      queryClient.setQueryData(installQuery.queryKey, null);
      await navigate({ to: "/", search: { welcome: true }, replace: true });
    } catch (caught) {
      setErrors(fieldErrors(caught));
    } finally {
      setSubmitting(false);
    }
  }

  /** The installer's own words for its errors: the token, or a site installed meanwhile. */
  const formText = (issue: FieldIssue) =>
    issue.code === "forbidden"
      ? t("install.tokenInvalid")
      : issue.code === "not_found"
        ? t("install.failed")
        : issueText(issue);

  const field = (name: string, label: string, input: ReactNode, help?: string) => {
    const messages = (errors.fields[name] ?? []).map(issueText);
    return (
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-${name}`}>{label}</Label>
        {input}
        {help !== undefined && (
          <p id={`${id}-${name}-help`} className="text-xs text-muted-foreground">
            {help}
          </p>
        )}
        {messages.map((message) => (
          <p key={message} className="text-sm text-danger">
            {message}
          </p>
        ))}
      </div>
    );
  };
  const invalid = (name: string) =>
    errors.fields[name] === undefined ? {} : { "aria-invalid": true };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-4">
      <Logo className="h-12 w-auto" />
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{t("install.title")}</CardTitle>
          <CardDescription>{t("install.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="flex flex-col gap-6" onSubmit={submit} noValidate>
            {linkToken === "" &&
              field(
                "token",
                t("install.token"),
                <Input
                  id={`${id}-token`}
                  name="token"
                  autoComplete="off"
                  required
                  {...invalid("token")}
                />,
                t("install.tokenHelp"),
              )}
            <fieldset className="flex flex-col gap-4">
              <legend className="mb-2 text-sm font-medium">{t("install.site")}</legend>
              {field(
                "siteName",
                t("install.siteName"),
                <Input
                  id={`${id}-siteName`}
                  name="siteName"
                  defaultValue={status.siteName.value ?? ""}
                  disabled={status.siteName.locked}
                  required
                  {...invalid("siteName")}
                />,
                status.siteName.locked ? t("settings.locked") : undefined,
              )}
              {field(
                "locale",
                t("install.language"),
                <select
                  id={`${id}-locale`}
                  name="locale"
                  defaultValue={defaultLocale}
                  disabled={status.locale.locked}
                  className="h-9 rounded-md border border-border bg-surface px-3 text-sm"
                >
                  {locales.map((locale) => (
                    <option key={locale} value={locale}>
                      {new Intl.DisplayNames([locale], { type: "language" }).of(locale) ?? locale}
                    </option>
                  ))}
                </select>,
                status.locale.locked ? t("settings.locked") : undefined,
              )}
              {status.sampleContent.available && (
                <div className="flex flex-col gap-1">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="sampleContent"
                      defaultChecked={status.sampleContent.checked}
                      aria-describedby={`${id}-sampleContent-help`}
                    />
                    {t("install.sampleContent")}
                  </label>
                  <p id={`${id}-sampleContent-help`} className="text-xs text-muted-foreground">
                    {t("install.sampleContentHelp")}
                  </p>
                </div>
              )}
            </fieldset>
            <fieldset className="flex flex-col gap-4">
              <legend className="mb-2 text-sm font-medium">{t("install.admin")}</legend>
              {field(
                "admin.name",
                t("install.name"),
                <Input
                  id={`${id}-admin.name`}
                  name="name"
                  autoComplete="name"
                  required
                  {...invalid("admin.name")}
                />,
              )}
              {field(
                "admin.email",
                t("signIn.email"),
                <Input
                  id={`${id}-admin.email`}
                  name="email"
                  type="email"
                  autoComplete="username"
                  required
                  {...invalid("admin.email")}
                />,
              )}
              {field(
                "admin.password",
                t("signIn.password"),
                <Input
                  id={`${id}-admin.password`}
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={MIN_PASSWORD_LENGTH}
                  required
                  aria-describedby={`${id}-admin.password-help`}
                  {...invalid("admin.password")}
                />,
                t("install.passwordHelp", { min: MIN_PASSWORD_LENGTH }),
              )}
            </fieldset>
            {[...new Set(errors.form.map(formText))].map((message) => (
              <p key={message} role="alert" className="text-sm text-danger">
                {message}
              </p>
            ))}
            <Button type="submit" disabled={submitting}>
              {submitting ? t("install.submitting") : t("install.submit")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}

export const InstallRoute = createLazyRoute("/install")({ component: Install });
