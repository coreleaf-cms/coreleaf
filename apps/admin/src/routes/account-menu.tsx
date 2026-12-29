import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  useTranslate,
} from "@coreleaf/admin-ui";
import { Link } from "@tanstack/react-router";
import { coreMessages } from "../messages.ts";
import type { Me } from "../session.ts";
import { initialsOf } from "../shell/initials.ts";

/**
 * The user's menu: their initials, name and role; inside, their account and sign out. Its own chunk: the menu's
 * positioning and focus code is about 28 KB gzip, more than the shell needs
 * for its first paint (ADR 0018, bundle budget).
 */
export default function AccountMenu({ me, onSignOut }: { me: Me; onSignOut(): void }) {
  const t = useTranslate(coreMessages);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-10 gap-2 px-2">
          {/* Its name holds its visible text (WCAG 2.5.3): "Account of" + name + role. */}
          <span className="sr-only">{t("account.of")}</span>
          <span
            aria-hidden
            className="inline-flex size-8 items-center justify-center rounded-full bg-muted text-xs font-medium"
          >
            {initialsOf(me.name)}
          </span>
          <span className="sr-only flex-col items-start leading-tight md:not-sr-only md:flex">
            <span className="text-sm font-medium">{me.name}</span>
            <span className="text-xs font-normal text-muted-foreground">
              {t(`role.${me.role}`)}
            </span>
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>
          <span className="block">{me.name}</span>
          <span className="block text-xs font-normal text-muted-foreground">
            {t(`role.${me.role}`)} · {me.email}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/account">{t("account.myAccount")}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onSignOut}>{t("signOut")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
