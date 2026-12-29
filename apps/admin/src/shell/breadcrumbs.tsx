import { useTranslate } from "@coreleaf/admin-ui";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { coreMessages } from "../messages.ts";

/** A step of the breadcrumbs: a screen above this one, or this one, without `to`. */
export interface Crumb {
  readonly label: string;
  readonly to?: string;
}

const Context = createContext<{
  crumbs: readonly Crumb[];
  set(crumbs: readonly Crumb[]): void;
}>({ crumbs: [], set: () => {} });

/** Holds the screen's breadcrumbs for the top bar. */
export function BreadcrumbsProvider({ children }: { children: ReactNode }) {
  const [crumbs, set] = useState<readonly Crumb[]>([]);
  return <Context value={{ crumbs, set }}>{children}</Context>;
}

/**
 * Shows these breadcrumbs in the top bar while the screen is shown: only
 * second-level screens have them (Settings › General); a first-level one, none.
 */
export function useBreadcrumbs(crumbs: readonly Crumb[]) {
  const { set } = useContext(Context);
  const key = JSON.stringify(crumbs);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the crumbs' content is the key.
  useEffect(() => {
    set(crumbs);
    return () => set([]);
  }, [key, set]);
}

/** The top bar's breadcrumbs; nothing on a first-level screen. */
export function Breadcrumbs() {
  const t = useTranslate(coreMessages);
  const { crumbs } = useContext(Context);
  if (crumbs.length === 0) return null;
  return (
    <nav aria-label={t("breadcrumbs.label")} className="min-w-0">
      <ol className="flex items-center gap-1.5 text-sm">
        {crumbs.map((crumb, at) => (
          <li
            key={`${crumb.to ?? ""} ${crumb.label}`}
            className="flex min-w-0 items-center gap-1.5"
          >
            {at > 0 && (
              <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            )}
            {crumb.to === undefined || at === crumbs.length - 1 ? (
              <span
                aria-current={at === crumbs.length - 1 ? "page" : undefined}
                className="truncate font-medium text-foreground"
              >
                {crumb.label}
              </span>
            ) : (
              <Link to={crumb.to} className="truncate text-muted-foreground hover:text-foreground">
                {crumb.label}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
