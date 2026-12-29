import { themeLabel, useLocale, useTranslate } from "@coreleaf/admin-ui";
import type { AdminSlot } from "@coreleaf/schema";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo } from "react";
import { pluginMessages } from "../plugin-messages.ts";
import { pluginApi } from "./api.ts";
import { PluginModule } from "./module.tsx";
import { pluginAdminQuery } from "./queries.ts";

/** One plugin's module in a slot, with what every module gets and what the slot adds. */
export function SlotModule({
  plugin,
  url,
  props,
}: {
  plugin: string;
  url: string;
  props: Record<string, unknown>;
}) {
  const t = useTranslate(pluginMessages);
  const locale = useLocale();
  const api = useMemo(() => pluginApi(plugin), [plugin]);
  return (
    <PluginModule
      url={url}
      props={{ ...props, plugin, api, locale }}
      fallback={<p className="text-sm text-muted-foreground">{t("plugins.page.loading")}</p>}
      failed={
        <p role="alert" className="text-sm text-danger">
          {t("plugins.slot.failed", { plugin })}
        </p>
      }
    />
  );
}

/**
 * The running plugins' modules for `slot` (ADR 0037), each loaded when first
 * shown and isolated: one failing shows its notice, the rest go on. `only`
 * narrows them to one plugin; `collection`, the entry sidebar's.
 */
export function PluginSlots({
  slot,
  props = {},
  only,
  collection,
  wrap = (_label, children) => children,
}: {
  slot: AdminSlot;
  props?: Record<string, unknown>;
  only?: string;
  collection?: string;
  /** Around each plugin's module: its label, for a panel's title. */
  wrap?: (label: string, children: ReactNode, key: string) => ReactNode;
}) {
  const locale = useLocale();
  const plugins = useQuery(pluginAdminQuery).data?.plugins ?? [];
  return (
    <>
      {plugins
        .filter((plugin) => only === undefined || plugin.name === only)
        .flatMap((plugin) =>
          plugin.slots
            .filter(
              (entry) =>
                entry.slot === slot &&
                (entry.collections === undefined ||
                  (collection !== undefined && entry.collections.includes(collection))),
            )
            .map((entry) => {
              const key = `${plugin.name} ${entry.url}`;
              return (
                <div key={key}>
                  {wrap(
                    themeLabel(plugin.label, locale),
                    <SlotModule plugin={plugin.name} url={entry.url} props={props} />,
                    key,
                  )}
                </div>
              );
            }),
        )}
    </>
  );
}

/** Whether a plugin has a module for `slot`. */
export function useHasSlot(plugin: string, slot: AdminSlot): boolean {
  const plugins = useQuery(pluginAdminQuery).data?.plugins ?? [];
  return plugins.some(
    (entry) => entry.name === plugin && entry.slots.some((item) => item.slot === slot),
  );
}
