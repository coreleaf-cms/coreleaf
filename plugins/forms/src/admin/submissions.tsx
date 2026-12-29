// The Submissions page (`forms:submissions`): a form's submissions, newest
// first, a page at a time; deleting one or all of them; the CSV.
import {
  Button,
  type PluginPageProps,
  RowActions,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useFormat,
  useTranslate,
} from "@coreleaf/admin-ui";
import { useCallback, useEffect, useId, useState } from "react";
import { type FormChoice, type Submission, submissionColumns } from "./draft.ts";
import { texts } from "./texts.ts";
import { Alert, Confirm, errorText, SelectField, Status, styles } from "./ui.tsx";

const ROUTES = "/api/plugins/@coreleaf/plugin-forms";

interface Page {
  readonly items: Submission[];
  readonly next: string | null;
}

export default function SubmissionsPage({ api }: PluginPageProps) {
  const t = useTranslate(texts);
  const format = useFormat();
  const base = useId();
  const [forms, setForms] = useState<readonly FormChoice[] | null>(null);
  const [form, setForm] = useState(
    () => new URLSearchParams(window.location.search).get("form") ?? "",
  );
  const [items, setItems] = useState<Submission[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Submission | null>(null);
  const [deletingAll, setDeletingAll] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const fail = useCallback(
    (failure: unknown) => setError(t("failed", { message: errorText(failure) })),
    [t],
  );

  useEffect(() => {
    api.get<{ items: FormChoice[] }>("/form-choices").then((body) => {
      setForms(body.items);
      setForm((chosen) =>
        body.items.some((f) => f.id === chosen) ? chosen : (body.items[0]?.id ?? ""),
      );
    }, fail);
  }, [api, fail]);

  const load = useCallback(async () => {
    if (form === "") return;
    try {
      const page = await api.get<Page>(`/forms/${form}/submissions`);
      setItems(page.items);
      setNext(page.next);
      setError(null);
    } catch (failure) {
      fail(failure);
    }
  }, [api, form, fail]);
  useEffect(() => {
    setItems(null);
    void load();
  }, [load]);

  async function more() {
    if (next === null) return;
    try {
      const page = await api.get<Page>(`/forms/${form}/submissions?after=${next}`);
      setItems((loaded) => [...(loaded ?? []), ...page.items]);
      setNext(page.next);
    } catch (failure) {
      fail(failure);
    }
  }

  async function removeOne(submission: Submission) {
    setBusy(true);
    try {
      await api.delete(`/forms/${form}/submissions/${submission.id}`);
      setStatus(t("submissions.deleted"));
      await load();
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  }

  async function removeAll(confirmed: boolean) {
    setBusy(true);
    try {
      const result = await api.delete<{ status: string; submissions: number }>(
        `/forms/${form}/submissions${confirmed ? "?confirm=true" : ""}`,
      );
      if (result.status === "needsConfirmation") {
        setDeletingAll(result.submissions);
        return;
      }
      setDeletingAll(null);
      setStatus(t("submissions.deletedAll", { count: result.submissions }));
      await load();
    } catch (failure) {
      setDeletingAll(null);
      fail(failure);
    } finally {
      setBusy(false);
    }
  }

  const when = (iso: string) =>
    format.date(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const title = forms?.find((f) => f.id === form)?.title ?? "";
  const columns = submissionColumns(items ?? []);
  const value = (data: Submission["data"], id: string) => {
    const v = data[id];
    return v === undefined
      ? ""
      : v === true
        ? t("submissions.yes")
        : v === false
          ? t("submissions.no")
          : v;
  };

  return (
    <section style={styles.page} aria-labelledby={`${base}-title`}>
      <h1 id={`${base}-title`} style={styles.heading}>
        {t("submissions.title")}
      </h1>
      {error !== null && <Alert>{error}</Alert>}
      <Status message={status} />
      {forms !== null && forms.length === 0 && <p>{t("submissions.noForms")}</p>}
      {forms !== null && forms.length > 0 && (
        <div style={{ ...styles.row, alignItems: "flex-end" }}>
          <SelectField
            id={`${base}-form`}
            label={t("submissions.form")}
            value={form}
            options={forms.map((f) => ({ value: f.id, label: f.title }))}
            onChange={(id) => {
              setStatus(null);
              setForm(id);
            }}
          />
          {items !== null && items.length > 0 && (
            <>
              <Button asChild variant="secondary">
                <a href={`${ROUTES}/forms/${form}/export`} download>
                  {t("submissions.download")}
                </a>
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => void removeAll(false)}>
                {t("submissions.deleteAll")}
              </Button>
            </>
          )}
        </div>
      )}
      {form !== "" && items === null && error === null && <p>{t("loading")}</p>}
      {items !== null && items.length === 0 && <p>{t("submissions.none")}</p>}
      {items !== null && items.length > 0 && (
        <Table aria-label={title}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("submissions.at")}</TableHead>
              {columns.map((column) => (
                <TableHead key={column.id}>{column.label}</TableHead>
              ))}
              <TableHead>{t("submissions.consent")}</TableHead>
              <TableHead>
                <span style={styles.hidden}>{t("submissions.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.id}>
                <TableCell style={{ whiteSpace: "nowrap" }}>
                  <time dateTime={item.at}>{when(item.at)}</time>
                </TableCell>
                {columns.map((column) => (
                  <TableCell key={column.id} style={{ whiteSpace: "pre-wrap" }}>
                    {value(item.data, column.id)}
                  </TableCell>
                ))}
                <TableCell>
                  {item.consent === null
                    ? ""
                    : t("submissions.consentAt", { date: when(item.consent.at) })}
                </TableCell>
                <TableCell style={{ width: "2.5rem", textAlign: "right" }}>
                  <RowActions
                    label={t("submissions.actionsOf", { date: when(item.at) })}
                    actions={[
                      {
                        label: t("submissions.delete"),
                        danger: true,
                        onSelect: () => setDeleting(item),
                      },
                    ]}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {next !== null && (
        <div>
          <Button variant="secondary" onClick={() => void more()}>
            {t("submissions.more")}
          </Button>
        </div>
      )}
      <Confirm
        open={deleting !== null}
        title={t("submissions.deleteOneTitle")}
        body={t("submissions.deleteOneBody", { date: deleting === null ? "" : when(deleting.at) })}
        confirm={t("submissions.delete")}
        busy={busy}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting !== null && void removeOne(deleting)}
      />
      <Confirm
        open={deletingAll !== null}
        title={t("submissions.deleteAllTitle", { title })}
        body={t("submissions.deleteAllBody", { count: deletingAll ?? 0 })}
        confirm={t("submissions.deleteAll")}
        busy={busy}
        onClose={() => setDeletingAll(null)}
        onConfirm={() => void removeAll(true)}
      />
    </section>
  );
}
