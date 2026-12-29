import {
  Button,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  themeLabel,
  useLocale,
  useTranslate,
} from "@coreleaf/admin-ui";
import { type Field, pluginOfSettingKey, pluginSettingKey } from "@coreleaf/schema";
import { ApiError, api, type PluginView, type Setting, type SettingsResponse } from "@coreleaf/sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { cms } from "../client.ts";
import { FormErrors, GeneratedFields, RequiredWording } from "../form/fields.tsx";
import { GeneratedFormContext, useGeneratedForm } from "../form/use-generated-form.ts";
import { PluginSlots } from "../plugin-admin/slots.tsx";
import { pluginMessages } from "../plugin-messages.ts";
import { settingsQuery } from "../queries.ts";
import { contentChanges } from "../settings-form.ts";
import { SecretRow } from "./secret-row.tsx";

/**
 * A plugin's settings and secrets (ADR 0039), with the form generated from
 * their declaration in `plugin.json`. They are the site's settings: stored,
 * locked by `cms.config.ts` and exported as the core's are, whether the
 * plugin runs or not.
 */
export function PluginSettingsDialog({
  plugin,
  name,
  onClose,
}: {
  plugin: PluginView;
  /** Its name in the admin's language. */
  name: string;
  onClose(): void;
}) {
  const t = useTranslate(pluginMessages);
  const { data } = useQuery(settingsQuery);
  return (
    <DialogContent className="max-h-[90vh] overflow-y-auto">
      <DialogTitle>{t("plugins.settingsTitle", { name })}</DialogTitle>
      <DialogDescription>{t("plugins.settingsHelp")}</DialogDescription>
      {data === undefined ? (
        <p className="text-sm text-muted-foreground">{t("plugins.loading")}</p>
      ) : (
        <PluginSettingsForm plugin={plugin} data={data} onClose={onClose} />
      )}
    </DialogContent>
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function PluginSettingsForm({
  plugin,
  data,
  onClose,
}: {
  plugin: PluginView;
  data: SettingsResponse;
  onClose(): void;
}) {
  const t = useTranslate(pluginMessages);
  const locale = useLocale();
  const queryClient = useQueryClient();
  const byKey = useMemo(
    () => new Map<string, Setting>(data.settings.map((setting) => [setting.key, setting])),
    [data],
  );
  const stored = (name: string) => byKey.get(pluginSettingKey(plugin.name, name));
  const labelOf = (name: string, label: string) =>
    themeLabel({ label, translations: plugin.settingLabels[name] ?? {} }, locale);
  const descriptionOf = (name: string, description: string | undefined) =>
    description === undefined
      ? undefined
      : themeLabel(
          { label: description, translations: plugin.settingDescriptions[name] ?? {} },
          locale,
        );

  const locked = plugin.settings.filter((setting) => stored(setting.name)?.locked === true);
  // Read once: the form keeps what is typed while the settings refresh.
  // biome-ignore lint/correctness/useExhaustiveDependencies: built from the first response only.
  const [fields, initial] = useMemo(() => {
    const editable = plugin.settings.filter((setting) => stored(setting.name)?.locked !== true);
    return [
      editable.map((setting): Field => {
        const description = descriptionOf(setting.name, setting.description);
        return {
          ...setting,
          label: labelOf(setting.name, setting.label),
          ...(description !== undefined && { description }),
        };
      }),
      Object.fromEntries(
        editable.map((setting) => [setting.name, stored(setting.name)?.value ?? null]),
      ),
    ] as const;
  }, [plugin, locale]);
  const form = useGeneratedForm(fields, initial);
  // Published entries whose address the change moves (ADR 0047): saved only once confirmed.
  // The confirmation holds for the changes it counted, not for others typed since.
  const [moves, setMoves] = useState<{ count: number; changes: string } | null>(null);

  const save = () =>
    void form.submit("publish", async (values) => {
      const changed = Object.fromEntries(
        Object.entries(values)
          .filter(([name, value]) => !same(value, initial[name]))
          .map(([name, value]) => [pluginSettingKey(plugin.name, name), value]),
      );
      const changes = JSON.stringify(changed);
      const confirm = moves?.changes === changes;
      if (Object.keys(changed).length > 0) {
        try {
          queryClient.setQueryData(
            settingsQuery.queryKey,
            await cms.request(api.settings.update, {
              body: { values: changed, ...(confirm && { confirm }) },
            }),
          );
        } catch (error) {
          const pending = contentChanges(error)?.posts ?? null;
          if (pending !== null) {
            setMoves({ count: pending, changes });
            return;
          }
          throw withFieldNames(error, plugin.name);
        }
      }
      onClose();
    });

  return (
    <>
      {fields.length > 0 && (
        <GeneratedFormContext.Provider value={form}>
          <RequiredWording.Provider value="always">
            <FormErrors />
            <GeneratedFields />
          </RequiredWording.Provider>
        </GeneratedFormContext.Provider>
      )}
      {locked.length > 0 && (
        <dl className="flex flex-col gap-2 text-sm">
          {locked.map((setting) => (
            <div key={setting.name}>
              <dt className="font-medium">{labelOf(setting.name, setting.label)}</dt>
              <dd className="text-muted-foreground">
                <code>{JSON.stringify(stored(setting.name)?.value ?? null)}</code> ·{" "}
                {t("plugins.settingsLocked")}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {plugin.secrets.length > 0 && (
        <section className="flex flex-col gap-4">
          <h3 className="font-medium">{t("plugins.secrets")}</h3>
          {plugin.secrets.map((secret) => {
            const setting = stored(secret.name);
            return setting === undefined ? null : (
              <SecretRow
                key={secret.name}
                setting={setting}
                label={labelOf(secret.name, secret.label)}
                description={secret.description}
                encryption={data.encryption.available}
                onStored={(response) => queryClient.setQueryData(settingsQuery.queryKey, response)}
              />
            );
          })}
        </section>
      )}
      {moves !== null && (
        <p role="alert" className="text-sm font-medium">
          {t("plugins.settingsMoves", { count: moves.count })}
        </p>
      )}
      {/* The plugin's own section (ADR 0037), below what its declaration generates. */}
      <PluginSlots slot="plugin.settings" only={plugin.name} />
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t("plugins.cancel")}
        </Button>
        {fields.length > 0 && (
          <Button type="button" onClick={save}>
            {moves === null ? t("plugins.save") : t("plugins.settingsConfirm")}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

/**
 * The server names a setting by its key (`values.plugin.<name>.<setting>`);
 * the form, by the setting's name. Issues of this plugin's settings move to
 * their field; the rest stay where they are.
 */
function withFieldNames(error: unknown, plugin: string): unknown {
  if (!(error instanceof ApiError) || error.issues.length === 0) return error;
  return error.issues.map((issue) => {
    const [location, values, key, ...rest] = issue.path;
    const owner = typeof key === "string" ? pluginOfSettingKey(key) : null;
    return location === "body" && values === "values" && owner?.plugin === plugin
      ? { ...issue, path: ["body", "values", owner.name, ...rest] }
      : issue;
  });
}
