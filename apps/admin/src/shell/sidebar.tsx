import { useTranslate } from "@coreleaf/admin-ui";
import { PRODUCT_NAME } from "@coreleaf/schema";
import { useQuery } from "@tanstack/react-query";
import {
  File,
  Image,
  LayoutDashboard,
  Library,
  ListTree,
  type LucideIcon,
  Newspaper,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTop,
  Plug,
  Settings,
  Shapes,
  Tag,
  Users,
} from "lucide-react";
import { useId } from "react";
import { Logo, LogoMark } from "../logo.tsx";
import { coreMessages } from "../messages.ts";
import {
  DASHBOARD,
  type NavGroupId,
  type NavIcon,
  type NavLink,
  sidebarGroups,
} from "../navigation.ts";
import { PluginsLater } from "../plugins-later.tsx";
import { collectionsQuery, singletonsQuery, siteQuery, taxonomiesQuery } from "../queries.ts";
import type { Me } from "../session.ts";
import { SidebarLink } from "./sidebar-link.tsx";

const ICONS: Record<NavIcon, LucideIcon> = {
  dashboard: LayoutDashboard,
  pages: File,
  posts: Newspaper,
  collection: Library,
  singleton: PanelTop,
  media: Image,
  taxonomy: Tag,
  menus: ListTree,
  structure: Shapes,
  users: Users,
  plugins: Plug,
  appearance: Palette,
  settings: Settings,
};

const GROUP_LABELS = {
  content: "nav.content",
  manage: "nav.groupManage",
  admin: "nav.groupAdmin",
} as const satisfies Record<NavGroupId, string>;

/**
 * The sidebar (the redesign's R-2): the site, the dashboard, the Content, Manage
 * and Admin groups, and at the bottom the button that collapses it and the CMS's
 * version. `rail` is the desktop's, which collapses to its icons; the drawer's
 * is never collapsed.
 */
export function Sidebar(props: {
  me: Me;
  rail: boolean;
  collapsed: boolean;
  onCollapse?: (collapsed: boolean) => void;
}) {
  const { me, rail, onCollapse } = props;
  const collapsed = rail && props.collapsed;
  const t = useTranslate(coreMessages);
  const caps = me.capabilities;
  const editor = caps.some((c) => c === "content:edit" || c.startsWith("content:edit:"));
  const site = useQuery(siteQuery).data;
  const collections = useQuery({ ...collectionsQuery, enabled: editor }).data?.items ?? [];
  const singletons = useQuery({ ...singletonsQuery, enabled: editor }).data?.items ?? [];
  const taxonomies =
    useQuery({ ...taxonomiesQuery, enabled: caps.includes("terms:manage") }).data?.items ?? [];
  const groups = sidebarGroups({
    capabilities: caps,
    collections: collections.map(({ definition }) => ({
      slug: definition.slug,
      label: definition.labels.plural,
    })),
    singletons: singletons.map(({ definition }) => ({
      slug: definition.slug,
      label: definition.label,
    })),
    taxonomies: taxonomies.map(({ definition }) => ({
      slug: definition.slug,
      label: definition.labels.plural,
    })),
  });
  const id = useId();
  const labelOf = (item: NavLink) => ("key" in item.label ? t(item.label.key) : item.label.text);
  const linkOf = (item: NavLink) => (
    <li key={item.id}>
      <SidebarLink
        to={item.to}
        label={labelOf(item)}
        icon={ICONS[item.icon]}
        exact={item.exact}
        collapsed={collapsed}
      />
    </li>
  );
  const siteName = site === undefined ? "" : (site.name ?? new URL(site.url).host);

  return (
    <div className="flex h-full flex-col gap-4 p-3">
      {collapsed ? (
        <div className="flex h-9 items-center justify-center">
          <LogoMark className="h-7 w-auto shrink-0" />
          <p className="sr-only">{siteName}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-1 px-2">
          <Logo className="h-7 w-auto self-start" />
          <p className="truncate text-xs text-muted-foreground">{siteName}</p>
        </div>
      )}
      <nav
        aria-label={t("nav.label")}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto"
      >
        <ul className="flex flex-col gap-0.5">{linkOf(DASHBOARD)}</ul>
        {groups.map((group) => (
          // A group without items is not shown; Manage waits for the plugins' pages.
          <div key={group.id} className="hidden flex-col gap-1 has-[li]:flex">
            <p
              id={`${id}-${group.id}`}
              className={
                collapsed
                  ? "sr-only"
                  : "px-3 text-xs font-medium tracking-wide text-muted-foreground uppercase"
              }
            >
              {t(GROUP_LABELS[group.id])}
            </p>
            {collapsed && <hr aria-hidden className="mx-2 border-border" />}
            <ul aria-labelledby={`${id}-${group.id}`} className="flex flex-col gap-0.5">
              {group.items.map(linkOf)}
              {group.id === "manage" && <PluginsLater collapsed={collapsed} />}
            </ul>
          </div>
        ))}
      </nav>
      <div className={`flex items-center gap-2 ${collapsed ? "flex-col" : "justify-between"}`}>
        <p className={collapsed ? "sr-only" : "truncate px-2 text-xs text-muted-foreground"}>
          {t("nav.version", { product: PRODUCT_NAME, version: me.version })}
        </p>
        {rail && onCollapse !== undefined && (
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-label={t(collapsed ? "nav.expand" : "nav.collapse")}
            onClick={() => onCollapse(!collapsed)}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {collapsed ? (
              <PanelLeftOpen aria-hidden className="size-4" />
            ) : (
              <PanelLeftClose aria-hidden className="size-4" />
            )}
          </button>
        )}
      </div>
    </div>
  );
}
