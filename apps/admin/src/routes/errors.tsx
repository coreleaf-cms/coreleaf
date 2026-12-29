import { Button, useTranslate } from "@coreleaf/admin-ui";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { coreMessages } from "../messages.ts";

export function ErrorPage({ reset }: ErrorComponentProps) {
  const t = useTranslate(coreMessages);
  return (
    <main role="alert" className="flex min-h-screen flex-col items-center justify-center gap-4 p-4">
      <h1 className="text-xl font-semibold">{t("error.title")}</h1>
      <Button variant="secondary" onClick={reset}>
        {t("error.retry")}
      </Button>
    </main>
  );
}

export function NotFoundPage() {
  const t = useTranslate(coreMessages);
  return <p className="p-6 text-muted-foreground">{t("notFound")}</p>;
}
