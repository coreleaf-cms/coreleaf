import { themeLabel, useLocale } from "@coreleaf/admin-ui";
import { useQuery } from "@tanstack/react-query";
import { Puzzle } from "lucide-react";
import { SidebarLink } from "../shell/sidebar-link.tsx";
import { pluginAdminQuery } from "./queries.ts";

/**
 * The links to the running plugins' pages the user may open (ADR 0037), as
 * items of the sidebar's Manage group (the redesign's R-2); loaded after the
 * first render.
 */
export default function PluginNav({ collapsed }: { collapsed: boolean }) {
  const locale = useLocale();
  const plugins = useQuery(pluginAdminQuery).data?.plugins ?? [];
  return plugins
    .flatMap((plugin) => plugin.pages.map((page) => ({ plugin: plugin.name, ...page })))
    .map((page) => (
      <li key={`${page.plugin} ${page.name}`}>
        <SidebarLink
          to={`/plugins/${page.plugin}/${page.name}`}
          label={themeLabel(page.label, locale)}
          icon={Puzzle}
          collapsed={collapsed}
        />
      </li>
    ));
}
