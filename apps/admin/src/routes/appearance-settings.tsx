import { Button, themeLabel, useLocale, useTranslate } from "@coreleaf/admin-ui";
import type { Field } from "@coreleaf/schema";
import { type AppearanceSettingsResponse, api } from "@coreleaf/sdk";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { cms } from "../client.ts";
import { FormErrors, GeneratedFields, RequiredWording } from "../form/fields.tsx";
import { GeneratedFormContext, useGeneratedForm } from "../form/use-generated-form.ts";
import { coreMessages } from "../messages.ts";
import { appearanceSettingsQuery } from "../queries.ts";
import { LeaveGuard } from "./form-screen.tsx";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Appearance › Theme settings (ADR 0058): the form `theme.json` declares,
 * generated as an entry's fields are. A setting set in `cms.config.ts` is
 * read-only, and says so.
 */
export function ThemeSettings() {
  const { data } = useSuspenseQuery(appearanceSettingsQuery);
  // A new form when the theme changes, so nothing typed for another stays.
  return <ThemeSettingsForm key={data.theme} data={data} />;
}

function ThemeSettingsForm({ data }: { data: AppearanceSettingsResponse }) {
  const t = useTranslate(coreMessages);
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState<string | null>(null);
  const labelOf = (name: string, label: string) =>
    themeLabel({ label, translations: data.settingLabels[name] ?? {} }, locale);
  const descriptionOf = (name: string, description: string | undefined) =>
    description === undefined
      ? undefined
      : themeLabel(
          { label: description, translations: data.settingDescriptions[name] ?? {} },
          locale,
        );

  const locked = data.settings.filter((entry) => entry.locked);
  const ignored = data.settings.filter((entry) => entry.ignored);
  // Read once: the form keeps what is typed while the settings refresh.
  // biome-ignore lint/correctness/useExhaustiveDependencies: built from the first response only.
  const [fields, initial] = useMemo(() => {
    const editable = data.settings.filter((entry) => !entry.locked);
    return [
      editable.map(({ setting }): Field => {
        const description = descriptionOf(setting.name, setting.description);
        return {
          ...setting,
          label: labelOf(setting.name, setting.label),
          ...(description !== undefined && { description }),
        } as Field;
      }),
      Object.fromEntries(editable.map((entry) => [entry.setting.name, entry.value ?? null])),
    ] as const;
  }, [locale]);
  const form = useGeneratedForm(fields, initial);
  const [baseline, setBaseline] = useState<Record<string, unknown>>(initial);

  const save = () =>
    void form.submit("publish", async (values) => {
      setSaved(null);
      const changed = Object.fromEntries(
        Object.entries(values).filter(([name, value]) => !same(value, baseline[name])),
      );
      if (Object.keys(changed).length === 0) return;
      const response = await cms.request(api.appearance.updateSettings, {
        body: { values: changed },
      });
      queryClient.setQueryData(appearanceSettingsQuery.queryKey, response);
      setBaseline(values);
      form.reset(values);
      setSaved(t("appearance.saved"));
    });

  if (data.settings.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("appearance.settingsNone")}</p>;
  }
  return (
    <section className="flex flex-col gap-6" aria-labelledby="theme-settings-title">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="theme-settings-title" className="text-lg font-semibold">
            {t("appearance.sectionSettings")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("appearance.settingsAbout")}</p>
        </div>
        <p role="status" className="text-sm text-muted-foreground">
          {saved}
        </p>
      </div>
      {ignored.length > 0 && (
        <div role="note" className="rounded-md border border-border bg-warning-subtle p-3 text-sm">
          <p>{t("appearance.settingsIgnored")}</p>
          <ul className="list-disc pl-5">
            {ignored.map(({ setting }) => (
              <li key={setting.name}>{labelOf(setting.name, setting.label)}</li>
            ))}
          </ul>
        </div>
      )}
      {fields.length > 0 && (
        <form
          className="flex flex-col gap-6"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <GeneratedFormContext.Provider value={form}>
            <RequiredWording.Provider value="always">
              <FormErrors />
              <GeneratedFields />
            </RequiredWording.Provider>
          </GeneratedFormContext.Provider>
          <div>
            <Button type="submit">{t("appearance.settingsSave")}</Button>
          </div>
        </form>
      )}
      {locked.length > 0 && (
        <dl className="flex flex-col gap-2 text-sm">
          {locked.map(({ setting, value }) => (
            <div key={setting.name}>
              <dt className="font-medium">{labelOf(setting.name, setting.label)}</dt>
              <dd className="text-muted-foreground">
                <code>{JSON.stringify(value ?? null)}</code> · {t("appearance.settingsLocked")}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <LeaveGuard dirty={form.dirty} />
    </section>
  );
}
