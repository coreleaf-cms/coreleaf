import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  useTranslate,
} from "@coreleaf/admin-ui";
import { useQueryClient } from "@tanstack/react-query";
import { createLazyRoute, useNavigate } from "@tanstack/react-router";
import { PasswordForm } from "../account/password-form.tsx";
import { coreMessages } from "../messages.ts";
import { meQuery, signOut } from "../session.ts";

/**
 * An admin set the user's password: nothing else opens until the user
 * chooses their own (D5 of phase 2 task 10). Signing out stays possible.
 */
function ChangePassword() {
  const t = useTranslate(coreMessages);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{t("account.forcedTitle")}</CardTitle>
          <CardDescription>{t("account.forcedDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <PasswordForm
            onChanged={async () => {
              await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
              await navigate({ to: "/", replace: true });
            }}
          />
          <Button
            variant="ghost"
            className="self-start"
            onClick={async () => {
              await signOut();
              queryClient.clear();
              await navigate({ to: "/sign-in", replace: true });
            }}
          >
            {t("signOut")}
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}

export const ChangePasswordRoute = createLazyRoute("/change-password")({
  component: ChangePassword,
});
