import {
  Button,
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  useTranslate,
} from "@coreleaf/admin-ui";
import { useQueryClient } from "@tanstack/react-query";
import { createLazyRoute, useNavigate } from "@tanstack/react-router";
import { coreMessages } from "../messages.ts";
import { signOut } from "../session.ts";

/**
 * A signed-in user without any capability, such as a member (ADR 0009): the
 * admin has nothing for them, so it says so and offers to sign out.
 */
function NoAccess() {
  const t = useTranslate(coreMessages);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{t("noAccess.title")}</CardTitle>
          <CardDescription>{t("noAccess.description")}</CardDescription>
        </CardHeader>
        <CardFooter>
          <Button
            onClick={async () => {
              await signOut();
              queryClient.clear();
              await navigate({ to: "/sign-in", replace: true });
            }}
          >
            {t("signOut")}
          </Button>
        </CardFooter>
      </Card>
    </main>
  );
}

export const NoAccessRoute = createLazyRoute("/no-access")({ component: NoAccess });
