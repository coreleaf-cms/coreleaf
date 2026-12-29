// The Forms page (`forms:manage`): the site's forms, each one's editor, and
// the webhook's secret.
import {
  Badge,
  Button,
  EmptyState,
  MoveButtons,
  type PluginApiClient,
  type PluginPageProps,
  RowActions,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useTranslate,
} from "@coreleaf/admin-ui";
import { useCallback, useEffect, useId, useState } from "react";
import {
  checkDraft,
  type Draft,
  type DraftField,
  emptyDraft,
  FIELD_TYPES,
  type FormResponse,
  LIMITS,
  newField,
  newKey,
  notifyList,
  type Problems,
  replyToFields,
  serverProblems,
  toDefinition,
  toDraft,
  withLabel,
  withType,
} from "./draft.ts";
import { SuccessPage } from "./success-page.tsx";
import { texts } from "./texts.ts";
import {
  Alert,
  CheckField,
  Confirm,
  errorStatus,
  errorText,
  OffIcon,
  OnIcon,
  SelectField,
  Status,
  styles,
  TextField,
} from "./ui.tsx";
import { WebhookSecret } from "./webhook-secret.tsx";

const SUBMISSIONS_PAGE = "/admin/plugins/@coreleaf/plugin-forms/submissions";

export default function FormsPage({ api }: PluginPageProps) {
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  if (editing !== null) {
    return (
      <Editor
        api={api}
        id={editing.id}
        onBack={(message) => {
          setEditing(null);
          setStatus(message);
        }}
        onCreated={(id) => setEditing({ id })}
      />
    );
  }
  return (
    <FormList
      api={api}
      status={status}
      onStatus={setStatus}
      onEdit={(id) => {
        setStatus(null);
        setEditing({ id });
      }}
    />
  );
}

function FormList({
  api,
  status,
  onStatus,
  onEdit,
}: {
  api: PluginApiClient;
  status: string | null;
  onStatus: (message: string | null) => void;
  onEdit: (id: string | null) => void;
}) {
  const t = useTranslate(texts);
  const [forms, setForms] = useState<readonly FormResponse[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<{ form: FormResponse; count: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setForms((await api.get<{ items: FormResponse[] }>("/forms")).items);
      setError(null);
    } catch (failure) {
      setError(t("failed", { message: errorText(failure) }));
    }
  }, [api, t]);
  useEffect(() => {
    void load();
  }, [load]);

  async function remove(form: FormResponse, confirmed: boolean) {
    setBusy(true);
    try {
      const path = `/forms/${form.id}${confirmed ? "?confirm=true" : ""}`;
      const result = await api.delete<{ status: string; submissions: number }>(path);
      if (result.status === "needsConfirmation") {
        // The server's count: submissions may have come since the list was read.
        setDeleting({ form, count: result.submissions });
        return;
      }
      setDeleting(null);
      onStatus(t("delete.done", { title: form.definition.title }));
      await load();
    } catch (failure) {
      setDeleting(null);
      setError(t("failed", { message: errorText(failure) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section style={styles.page} aria-labelledby="forms-title">
      <div style={{ ...styles.row, justifyContent: "space-between" }}>
        <h1 id="forms-title" style={styles.heading}>
          {t("forms.title")}
        </h1>
        {/* With none, the empty state offers it. */}
        {forms !== null && forms.length > 0 && (
          <Button onClick={() => onEdit(null)}>{t("forms.new")}</Button>
        )}
      </div>
      <p style={styles.muted}>{t("forms.intro")}</p>
      <Status message={status} />
      {error !== null && <Alert>{error}</Alert>}
      {forms === null ? (
        error === null && <p>{t("loading")}</p>
      ) : forms.length === 0 ? (
        <EmptyState
          title={t("forms.none")}
          action={<Button onClick={() => onEdit(null)}>{t("forms.new")}</Button>}
        />
      ) : (
        // #region table
        <Table aria-label={t("forms.title")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("forms.colTitle")}</TableHead>
              <TableHead>{t("forms.colStatus")}</TableHead>
              <TableHead numeric>{t("forms.colSubmissions")}</TableHead>
              <TableHead>
                <span style={styles.hidden}>{t("forms.colActions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {forms.map((form) => {
              const title = form.definition.title;
              return (
                <TableRow key={form.id}>
                  <TableCell>
                    <button type="button" style={styles.link} onClick={() => onEdit(form.id)}>
                      {title}
                    </button>
                  </TableCell>
                  <TableCell>
                    {form.definition.enabled ? (
                      <Badge tone="success" icon={OnIcon}>
                        {t("forms.on")}
                      </Badge>
                    ) : (
                      <Badge icon={OffIcon}>{t("forms.off")}</Badge>
                    )}
                  </TableCell>
                  <TableCell numeric>
                    <a href={`${SUBMISSIONS_PAGE}?form=${form.id}`}>
                      {t("submissions.count", { count: form.submissions })}
                    </a>
                  </TableCell>
                  <TableCell style={{ width: "2.5rem", textAlign: "right" }}>
                    <RowActions
                      label={t("forms.actionsOf", { title })}
                      actions={[
                        { label: t("forms.edit"), onSelect: () => onEdit(form.id) },
                        {
                          label: t("delete.confirm"),
                          danger: true,
                          disabled: busy,
                          onSelect: () =>
                            form.submissions > 0
                              ? void remove(form, false)
                              : setDeleting({ form, count: 0 }),
                        },
                      ]}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        // #endregion table
      )}
      <Confirm
        open={deleting !== null}
        title={t("delete.title", { title: deleting?.form.definition.title ?? "" })}
        body={
          (deleting?.count ?? 0) === 0
            ? t("delete.empty")
            : t("delete.withSubmissions", { count: deleting?.count ?? 0 })
        }
        confirm={t("delete.confirm")}
        busy={busy}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting !== null && void remove(deleting.form, true)}
      />
      <WebhookSecret api={api} />
    </section>
  );
}

function Editor({
  api,
  id,
  onBack,
  onCreated,
}: {
  api: PluginApiClient;
  id: string | null;
  onBack: (message: string | null) => void;
  onCreated: (id: string) => void;
}) {
  const t = useTranslate(texts);
  const base = useId();
  const [form, setForm] = useState<FormResponse | null>(null);
  const [draft, setDraft] = useState<Draft | null>(id === null ? emptyDraft() : null);
  const [problems, setProblems] = useState<Problems>({});
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (id === null) return;
    try {
      const read = await api.get<FormResponse>(`/forms/${id}`);
      setForm(read);
      setDraft(toDraft(read.definition));
      setProblems({});
      setConflict(false);
      setError(null);
    } catch (failure) {
      setError(t("failed", { message: errorText(failure) }));
    }
  }, [api, id, t]);
  useEffect(() => {
    void load();
  }, [load]);

  if (draft === null) {
    return (
      <section style={styles.page}>
        <Button variant="secondary" onClick={() => onBack(null)}>
          {t("forms.back")}
        </Button>
        {error !== null ? <Alert>{error}</Alert> : <p>{t("loading")}</p>}
      </section>
    );
  }

  const change = (next: Partial<Draft>) => setDraft({ ...draft, ...next });
  const changeField = (key: string, update: (field: DraftField) => DraftField) =>
    change({ fields: draft.fields.map((field) => (field.key === key ? update(field) : field)) });
  const taken = () => new Set(draft.fields.map((field) => field.id));

  async function save() {
    if (draft === null) return;
    setStatus(null);
    setError(null);
    const found = checkDraft(draft);
    setProblems(found);
    if (Object.keys(found).length > 0) {
      setError(t("editor.invalid"));
      return;
    }
    setSaving(true);
    try {
      const definition = toDefinition(draft);
      if (form === null) {
        const created = await api.post<FormResponse>("/forms", definition);
        setForm(created);
        setStatus(t("editor.created"));
        onCreated(created.id);
      } else {
        const saved = await api.put<FormResponse>(`/forms/${form.id}`, {
          definition,
          expectedVersion: form.version,
        });
        setForm(saved);
        setStatus(t("editor.saved"));
      }
    } catch (failure) {
      const code = errorStatus(failure);
      if (code === 409) {
        setConflict(true);
      } else if (code === 400) {
        setProblems(serverProblems((failure as { body?: unknown }).body, draft));
        setError(t("editor.invalid"));
      } else {
        setError(t("failed", { message: errorText(failure) }));
      }
    } finally {
      setSaving(false);
    }
  }

  const title = form?.definition.title;
  return (
    <section style={styles.page} aria-labelledby={`${base}-title`}>
      <div>
        <Button variant="secondary" onClick={() => onBack(null)}>
          {t("forms.back")}
        </Button>
      </div>
      <h1 id={`${base}-title`} style={styles.heading}>
        {title === undefined ? t("forms.newTitle") : t("forms.editTitle", { title })}
      </h1>
      <form
        noValidate
        style={styles.section}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <TextField
          id={`${base}-form-title`}
          label={t("editor.title")}
          help={t("editor.titleHelp")}
          problem={problems["title"]}
          value={draft.title}
          maxLength={LIMITS.title}
          required
          onChange={(value) => change({ title: value })}
        />
        <CheckField
          id={`${base}-enabled`}
          label={t("editor.enabled")}
          checked={draft.enabled}
          onChange={(checked) => change({ enabled: checked })}
        />

        <fieldset style={{ ...styles.section, border: 0, padding: 0, margin: 0 }}>
          <legend style={{ ...styles.subheading, marginBottom: "0.5rem" }}>
            {t("editor.fields")}
          </legend>
          {problems["fields"] !== undefined && <Alert>{t("problem.required")}</Alert>}
          <ol style={{ ...styles.section, listStyle: "none", margin: 0, padding: 0 }}>
            {draft.fields.map((field, index) => (
              <FieldEditor
                key={field.key}
                field={field}
                index={index}
                count={draft.fields.length}
                problems={problems}
                onChange={(update) => changeField(field.key, update)}
                onLabel={(label) =>
                  changeField(field.key, (current) => withLabel(current, label, draft.fields))
                }
                onMove={(from, to) => {
                  const fields = [...draft.fields];
                  const [moved] = fields.splice(from, 1);
                  if (moved !== undefined) fields.splice(to, 0, moved);
                  change({ fields });
                }}
                onRemove={() =>
                  change({ fields: draft.fields.filter((other) => other.key !== field.key) })
                }
              />
            ))}
          </ol>
          <div>
            <Button
              type="button"
              variant="secondary"
              disabled={draft.fields.length >= LIMITS.fields}
              onClick={() => change({ fields: [...draft.fields, newField("text", taken())] })}
            >
              {t("editor.addField")}
            </Button>
          </div>
        </fieldset>

        <CheckField
          id={`${base}-consent`}
          label={t("editor.consent")}
          help={t("editor.consentHelp")}
          checked={draft.consent}
          onChange={(checked) => change({ consent: checked })}
        />
        {draft.consent && (
          <TextField
            id={`${base}-consent-text`}
            label={t("editor.consentText")}
            problem={problems["consentText"]}
            value={draft.consentText}
            maxLength={LIMITS.consent}
            multiline
            required
            onChange={(value) => change({ consentText: value })}
          />
        )}
        <TextField
          id={`${base}-submit`}
          label={t("editor.submitLabel")}
          help={t("editor.submitLabelHelp")}
          problem={problems["submitLabel"]}
          value={draft.submitLabel}
          maxLength={LIMITS.submitLabel}
          onChange={(value) => change({ submitLabel: value })}
        />
        <TextField
          id={`${base}-success`}
          label={t("editor.successMessage")}
          problem={problems["successMessage"]}
          value={draft.successMessage}
          maxLength={LIMITS.successMessage}
          multiline
          required
          onChange={(value) => change({ successMessage: value })}
        />
        <SuccessPage
          entry={draft.successEntry}
          // The path the server resolved, while the entry is the one saved.
          path={
            form !== null && form.definition.successEntry === draft.successEntry
              ? form.successPath
              : undefined
          }
          onChange={(entry) => change({ successEntry: entry })}
        />
        <TextField
          id={`${base}-notify`}
          label={t("editor.notify")}
          help={t("editor.notifyHelp")}
          problem={problems["notify"]}
          value={draft.notify}
          multiline
          onChange={(value) => change({ notify: value })}
        />
        {notifyList(draft.notify).length > 0 && (
          <SelectField
            id={`${base}-reply-to`}
            label={t("editor.replyTo")}
            help={t("editor.replyToHelp")}
            problem={problems["replyTo"]}
            value={
              replyToFields(draft).some((field) => field.key === draft.replyTo)
                ? (draft.replyTo ?? "")
                : ""
            }
            options={[
              { value: "", label: t("editor.replyToNone") },
              ...replyToFields(draft).map((field) => ({
                value: field.key,
                label: field.label.trim() === "" ? field.id : field.label,
              })),
            ]}
            onChange={(key) => change({ replyTo: key === "" ? null : key })}
          />
        )}

        {conflict && (
          <div role="alert" style={styles.stack}>
            <p style={styles.danger}>{t("editor.conflict")}</p>
            <div>
              <Button type="button" variant="secondary" onClick={() => void load()}>
                {t("editor.reload")}
              </Button>
            </div>
          </div>
        )}
        {error !== null && <Alert>{error}</Alert>}
        <Status message={status} />
        <div>
          <Button type="submit" disabled={saving}>
            {saving ? t("editor.saving") : t("editor.save")}
          </Button>
        </div>
      </form>
    </section>
  );
}

function FieldEditor({
  field,
  index,
  count,
  problems,
  onChange,
  onLabel,
  onMove,
  onRemove,
}: {
  field: DraftField;
  index: number;
  count: number;
  problems: Problems;
  onChange: (update: (field: DraftField) => DraftField) => void;
  onLabel: (label: string) => void;
  onMove: (from: number, to: number) => void;
  onRemove: () => void;
}) {
  const t = useTranslate(texts);
  const base = useId();
  const at = (name: string) => problems[`${field.key}.${name}`];
  const name = t("editor.field", {
    index: index + 1,
    label: field.label.trim() === "" ? t("editor.untitled") : field.label.trim(),
  });
  const typeOptions = FIELD_TYPES.map((type) => ({ value: type, label: t(`type.${type}`) }));
  return (
    <li style={styles.box} aria-label={name}>
      <div style={{ ...styles.row, justifyContent: "space-between" }}>
        <h2 style={{ ...styles.subheading, fontSize: "1rem" }}>{name}</h2>
        <div style={styles.row}>
          <MoveButtons index={index} count={count} onMove={onMove} itemLabel={name} />
          <Button type="button" size="sm" variant="ghost" disabled={count === 1} onClick={onRemove}>
            {t("editor.removeField", { index: index + 1 })}
          </Button>
        </div>
      </div>
      <SelectField
        id={`${base}-type`}
        label={t("editor.type")}
        value={field.type}
        options={typeOptions}
        onChange={(type) =>
          onChange((current) => withType(current, type as (typeof FIELD_TYPES)[number]))
        }
      />
      <TextField
        id={`${base}-label`}
        label={t("editor.label")}
        problem={at("label")}
        value={field.label}
        maxLength={LIMITS.label}
        required
        onChange={onLabel}
      />
      <TextField
        id={`${base}-id`}
        label={t("editor.id")}
        help={t("editor.idHelp")}
        problem={at("id")}
        value={field.id}
        maxLength={40}
        required
        onChange={(id) => onChange((current) => ({ ...current, id, idEdited: true }))}
      />
      <TextField
        id={`${base}-help`}
        label={t("editor.help")}
        problem={at("help")}
        value={field.help}
        maxLength={LIMITS.help}
        onChange={(help) => onChange((current) => ({ ...current, help }))}
      />
      <CheckField
        id={`${base}-required`}
        label={field.type === "checkbox" ? t("editor.requiredCheckbox") : t("editor.required")}
        checked={field.required}
        onChange={(required) => onChange((current) => ({ ...current, required }))}
      />
      {field.type !== "select" && field.type !== "checkbox" && (
        <TextField
          id={`${base}-max`}
          label={t("editor.maxLength")}
          problem={at("maxLength")}
          value={field.maxLength}
          inputMode="numeric"
          onChange={(maxLength) => onChange((current) => ({ ...current, maxLength }))}
        />
      )}
      {field.type === "select" && (
        <fieldset style={{ ...styles.stack, border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 600, fontSize: "0.875rem" }}>{t("editor.options")}</legend>
          {at("options") !== undefined && <Alert>{t("problem.required")}</Alert>}
          {field.options.map((option, n) => (
            <div key={option.key} style={{ ...styles.row, alignItems: "flex-start" }}>
              <TextField
                id={`${base}-${option.key}-value`}
                label={t("editor.optionValue", { index: n + 1 })}
                problem={problems[`${field.key}.${option.key}.value`]}
                value={option.value}
                maxLength={LIMITS.optionValue}
                required
                onChange={(value) =>
                  onChange((current) => ({
                    ...current,
                    options: current.options.map((o) =>
                      o.key === option.key ? { ...o, value } : o,
                    ),
                  }))
                }
              />
              <TextField
                id={`${base}-${option.key}-label`}
                label={t("editor.optionLabel", { index: n + 1 })}
                problem={problems[`${field.key}.${option.key}.label`]}
                value={option.label}
                maxLength={LIMITS.label}
                required
                onChange={(label) =>
                  onChange((current) => ({
                    ...current,
                    options: current.options.map((o) =>
                      o.key === option.key ? { ...o, label } : o,
                    ),
                  }))
                }
              />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                style={{ alignSelf: "flex-end" }}
                disabled={field.options.length === 1}
                onClick={() =>
                  onChange((current) => ({
                    ...current,
                    options: current.options.filter((o) => o.key !== option.key),
                  }))
                }
              >
                {t("editor.removeOption", { index: n + 1 })}
              </Button>
            </div>
          ))}
          <p style={styles.muted}>{t("editor.optionValueHelp")}</p>
          <div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={field.options.length >= LIMITS.options}
              onClick={() =>
                onChange((current) => ({
                  ...current,
                  options: [...current.options, { key: newKey(), value: "", label: "" }],
                }))
              }
            >
              {t("editor.addOption")}
            </Button>
          </div>
        </fieldset>
      )}
    </li>
  );
}
