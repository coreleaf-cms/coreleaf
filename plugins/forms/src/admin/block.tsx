// The Form block's editor: choosing one of the site's forms. The block keeps
// only its id; a form deleted since says so here, and shows nothing on the site.
import { type PluginBlockEditorProps, useTranslate } from "@coreleaf/admin-ui";
import { useEffect, useId, useState } from "react";
import type { FormChoice } from "./draft.ts";
import { texts } from "./texts.ts";
import { errorText, SelectField, styles } from "./ui.tsx";

const FORMS_PAGE = "/admin/plugins/@coreleaf/plugin-forms/forms";

export default function FormBlockEditor({ api, attrs, onChange, issues }: PluginBlockEditorProps) {
  const t = useTranslate(texts);
  const base = useId();
  const [forms, setForms] = useState<readonly FormChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ items: FormChoice[] }>("/form-choices").then(
      (body) => setForms(body.items),
      (failure) => setError(t("failed", { message: errorText(failure) })),
    );
  }, [api, t]);

  const chosen = typeof attrs["form"] === "string" ? attrs["form"] : "";
  const form = forms?.find((f) => f.id === chosen);
  const gone = forms !== null && chosen !== "" && form === undefined;
  const messages = issues["form"] ?? [];

  if (error !== null) return <p style={styles.danger}>{error}</p>;
  if (forms === null) return <p style={styles.muted}>{t("loading")}</p>;
  return (
    <div style={styles.stack}>
      {gone && (
        <p role="status" style={styles.danger}>
          {t("block.gone")}
        </p>
      )}
      {forms.length === 0 ? (
        <p>
          {t("block.none")} <a href={FORMS_PAGE}>{t("block.open")}</a>
        </p>
      ) : (
        <SelectField
          id={`${base}-form`}
          label={t("block.form")}
          placeholder={t("block.choose")}
          value={gone ? "" : chosen}
          options={forms.map((f) => ({
            value: f.id,
            label: f.enabled ? f.title : t("block.off", { title: f.title }),
          }))}
          onChange={(id) => onChange({ ...attrs, form: id === "" ? undefined : id })}
        />
      )}
      {form !== undefined && !form.enabled && <p style={styles.muted}>{t("block.offNote")}</p>}
      {messages.map((message) => (
        <p key={message} role="alert" style={styles.danger}>
          {message}
        </p>
      ))}
    </div>
  );
}
