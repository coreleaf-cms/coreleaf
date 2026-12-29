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
import { ApiError } from "@coreleaf/sdk";
import { useQueryClient } from "@tanstack/react-query";
import { createLazyRoute, getRouteApi, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useId, useState } from "react";
import { Logo } from "../logo.tsx";
import { coreMessages } from "../messages.ts";
import { meQuery, signIn } from "../session.ts";

const route = getRouteApi("/sign-in");

/**
 * Where to go after signing in: a path of the admin's router (without `/admin`).
 * Anything else, such as `//other.example` or a full URL, goes to the dashboard.
 */
export function safeRedirect(redirect: string | undefined): string {
  if (redirect === undefined || !redirect.startsWith("/") || redirect.startsWith("//")) return "/";
  if (redirect.includes("\\")) return "/";
  return redirect;
}

export function SignIn() {
  const t = useTranslate(coreMessages);
  const search = route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSubmitting(true);
    setError(null);
    try {
      await signIn(String(data.get("email")), String(data.get("password")));
      // Fetch the session now: the protected routes read it from the cache.
      await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
      await navigate({ href: safeRedirect(search.redirect), replace: true });
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.status === 429
          ? t("signIn.rateLimited")
          : t("signIn.failed"),
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-4">
      <Logo className="h-12 w-auto" />
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{t("signIn.title")}</CardTitle>
          <CardDescription>{t("signIn.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-email`}>{t("signIn.email")}</Label>
              <Input
                id={`${id}-email`}
                name="email"
                type="email"
                autoComplete="username"
                required
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-password`}>{t("signIn.password")}</Label>
              <Input
                id={`${id}-password`}
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </div>
            {error !== null && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <Button type="submit" disabled={submitting}>
              {submitting ? t("signIn.submitting") : t("signIn.submit")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}

export const SignInRoute = createLazyRoute("/sign-in")({ component: SignIn });
