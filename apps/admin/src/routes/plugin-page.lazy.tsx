import { useLocale, useTranslate } from "@coreleaf/admin-ui";
import { useQuery } from "@tanstack/react-query";
import { createLazyRoute, useParams } from "@tanstack/react-router";
import { useMemo } from "react";
import { pluginApi } from "../plugin-admin/api.ts";
import { PluginModule } from "../plugin-admin/module.tsx";
import { pluginAdminQuery } from "../plugin-admin/queries.ts";
import { pluginMessages } from "../plugin-messages.ts";

/** `@acme/reports/members` → the package `@acme/reports` and its page `members`. */
export function splitPluginPath(splat: string): { plugin: string; page: string } | null {
  const at = splat.lastIndexOf("/");
  if (at <= 0 || at === splat.length - 1) return null;
  return { plugin: splat.slice(0, at), page: splat.slice(at + 1) };
}

/** A plugin's admin page (ADR 0037): its module, isolated, with the plugin's API client. */
function PluginPageScreen() {
  const t = useTranslate(pluginMessages);
  const locale = useLocale();
  const { _splat: splat = "" } = useParams({ strict: false }) as { _splat?: string };
  const where = splitPluginPath(splat);
  const query = useQuery(pluginAdminQuery);
  const found = query.data?.plugins
    .find((plugin) => plugin.name === where?.plugin)
    ?.pages.find((page) => page.name === where?.page);
  const api = useMemo(() => pluginApi(where?.plugin ?? ""), [where?.plugin]);
  const loading = <p className="text-sm text-muted-foreground">{t("plugins.page.loading")}</p>;
  if (query.isPending) return loading;
  if (where === null || found === undefined) {
    return <p role="alert">{t("plugins.page.missing")}</p>;
  }
  return (
    <PluginModule
      url={found.url}
      props={{ plugin: where.plugin, page: where.page, api, locale }}
      fallback={loading}
      failed={<p role="alert">{t("plugins.page.failed", { plugin: where.plugin })}</p>}
    />
  );
}

export const PluginPageRoute = createLazyRoute("/session/plugins/$")({
  component: PluginPageScreen,
});
