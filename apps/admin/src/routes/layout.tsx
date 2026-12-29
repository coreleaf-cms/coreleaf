import { useTranslate } from "@coreleaf/admin-ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Outlet, useNavigate } from "@tanstack/react-router";
import { ExternalLink, Menu } from "lucide-react";
import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { coreMessages } from "../messages.ts";
import { siteQuery } from "../queries.ts";
import { meQuery, signOut } from "../session.ts";
import { Breadcrumbs, BreadcrumbsProvider } from "../shell/breadcrumbs.tsx";
import { initialsOf } from "../shell/initials.ts";
import { Sidebar } from "../shell/sidebar.tsx";
import { ThemeSwitch } from "../shell/theme-switch.tsx";

const route = getRouteApi("/session");

const AccountMenu = lazy(() => import("./account-menu.tsx"));
const NavDrawer = lazy(() => import("../shell/nav-drawer.tsx"));

/** The sidebar's collapsed state, kept in `localStorage` (the redesign's R-2). */
export const SIDEBAR_KEY = "cms-admin-sidebar";

function keptCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === "collapsed";
  } catch {
    return false;
  }
}

function keepCollapsed(collapsed: boolean) {
  try {
    if (collapsed) localStorage.setItem(SIDEBAR_KEY, "collapsed");
    else localStorage.removeItem(SIDEBAR_KEY);
  } catch {
    // Storage is off: the state holds until the page is left.
  }
}

/**
 * The admin's shell (the redesign's R-2): the sidebar, a rail when collapsed
 * and a drawer below 1024 px, and the top bar with the breadcrumbs, the site,
 * the theme and the user's menu.
 */
export function Layout() {
  const t = useTranslate(coreMessages);
  const { me } = route.useRouteContext();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const site = useQuery(siteQuery).data;
  const [collapsed, setCollapsed] = useState(keptCollapsed);
  const [drawer, setDrawer] = useState<"closed" | "open" | "loaded">("closed");
  const opener = useRef<HTMLButtonElement>(null);
  const closeDrawer = useCallback(() => setDrawer((d) => (d === "open" ? "loaded" : d)), []);

  async function leave() {
    await signOut();
    queryClient.setQueryData(meQuery.queryKey, null);
    queryClient.removeQueries({ queryKey: siteQuery.queryKey });
    await navigate({ to: "/sign-in", search: {} });
  }

  return (
    <BreadcrumbsProvider>
      <div className="flex min-h-screen">
        <aside
          className={`sticky top-0 hidden h-screen shrink-0 border-r border-border lg:block ${collapsed ? "w-16" : "w-60"}`}
        >
          <Sidebar
            me={me}
            rail
            collapsed={collapsed}
            onCollapse={(next) => {
              setCollapsed(next);
              keepCollapsed(next);
            }}
          />
        </aside>
        {drawer !== "closed" && (
          <Suspense>
            <NavDrawer
              me={me}
              open={drawer === "open"}
              onClose={closeDrawer}
              opener={opener.current}
            />
          </Suspense>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 items-center gap-3 border-b border-border px-4">
            <button
              ref={opener}
              type="button"
              aria-label={t("nav.open")}
              aria-expanded={drawer === "open"}
              onClick={() => setDrawer("open")}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:hidden"
            >
              <Menu aria-hidden className="size-5" />
            </button>
            <div className="min-w-0 flex-1">
              <Breadcrumbs />
            </div>
            {site !== undefined && (
              <a
                href={site.url}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="hidden sm:inline">{t("nav.viewSite")}</span>
                <span className="sr-only sm:hidden">{t("nav.viewSite")}</span>
                <ExternalLink aria-hidden className="size-4" />
              </a>
            )}
            <ThemeSwitch />
            {/* The name shows at once; the menu arrives with its chunk. */}
            <Suspense
              fallback={
                <span className="flex items-center gap-2 px-2 text-sm font-medium">
                  <span
                    aria-hidden
                    className="inline-flex size-8 items-center justify-center rounded-full bg-muted text-xs"
                  >
                    {initialsOf(me.name)}
                  </span>
                  {me.name}
                </span>
              }
            >
              <AccountMenu me={me} onSignOut={() => void leave()} />
            </Suspense>
          </header>
          <main className="p-6">
            <Outlet />
          </main>
        </div>
      </div>
    </BreadcrumbsProvider>
  );
}
