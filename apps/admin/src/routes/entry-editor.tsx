import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  useLocale,
  useTranslate,
} from "@coreleaf/admin-ui";
import type { Collection, Field, Values } from "@coreleaf/schema";
import { emptyValues, fieldPlacement, resolveSlugSource } from "@coreleaf/schema";
import { ApiError, api, type EntryResponse, StaleVersionDetailsSchema } from "@coreleaf/sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { cms } from "../client.ts";
import {
  type EntryAction,
  type EntryState,
  entryActions,
  type SaveKey,
  trashActions,
} from "../form/actions.ts";
import {
  type DeleteDependents,
  DeleteDependentsNotes,
  deleteDependents,
} from "../form/delete-dependents.tsx";
import { GeneratedFields } from "../form/fields.tsx";
import { type Merge, mergeByField } from "../form/merge.ts";
import { type GeneratedForm, useGeneratedForm } from "../form/use-generated-form.ts";
import { toFormValues, toRequestValues } from "../form/values.ts";
import { coreMessages } from "../messages.ts";
import { PluginSlots } from "../plugin-admin/slots.tsx";
import { entriesTreeQuery, entryQuery } from "../queries.ts";
import { definitionMessages } from "../settings/definition-messages.ts";
import { StatusBadge } from "../status-badge.tsx";
import {
  EntryUrl,
  Panel,
  ParentChoice,
  PreviewButton,
  TemplateChoice,
  TermsChoice,
} from "./entry-sidebar.tsx";
import { FormScreen } from "./form-screen.tsx";
import { Revisions, revisionsKey } from "./revisions.tsx";
import { AlsoShows, TextHidden } from "./template-reads.tsx";

const session = getRouteApi("/session");

/** The slug takes part in the merge like a field; no field may be named so. */
const SLUG = "slug";
/** So does the named template, under a key no field name can take (camelCase only). */
const TEMPLATE = "$template";

/** A `409 conflict` because the entry changed since this form read it. */
const isStale = (error: unknown): boolean =>
  error instanceof ApiError &&
  error.code === "conflict" &&
  StaleVersionDetailsSchema.safeParse(error.details).success;

/** What the conflict dialog shows, and what it can do. */
interface Conflict {
  latest: EntryResponse;
  /** Who saved the latest version, when the entry keeps revisions. */
  who: string | null;
  merge: Merge;
  statusChanged: boolean;
  /** The button that met the conflict, to retry it after a merge. */
  action: EntryAction;
}

/**
 * The columns of the form: the title first, then the other fields of the main
 * column in their order; the fields marked `sidebar` go to the side (ADR 0003).
 */
export function formColumns(definition: Collection): { main: Field[]; side: Field[] } {
  const title = resolveSlugSource(definition);
  const main = definition.fields.filter((field) => fieldPlacement(field) === "main");
  const first = main.filter((field) => field.name === title);
  return {
    main: [...first, ...main.filter((field) => field.name !== title)],
    side: definition.fields.filter((field) => fieldPlacement(field) === "sidebar"),
  };
}

const sameTerms = (a: Record<string, string[]>, b: Record<string, string[]>) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Field values, the slug and the template, as one set of keys for the merge. */
function comparable(
  form: GeneratedForm,
  values: Values,
  slug: string,
  template: string | null,
): Values {
  return {
    ...toRequestValues(form.fields, toFormValues(form.fields, values)),
    [SLUG]: slug,
    [TEMPLATE]: template,
  };
}

export function EntryEditor({
  definition,
  entry,
}: {
  definition: Collection;
  entry: EntryResponse | null;
}) {
  const t = useTranslate(coreMessages);
  const locale = useLocale();
  const { me } = session.useRouteContext();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const form = useGeneratedForm(definition.fields, entry?.values ?? emptyValues(definition.fields));
  /** The version the form started from: the base of a merge. */
  const [current, setCurrent] = useState(entry);
  const [slug, setSlug] = useState(entry?.slug ?? "");
  const [terms, setTerms] = useState<Record<string, string[]>>(entry?.terms ?? {});
  const [template, setTemplate] = useState<string | null>(entry?.template ?? null);
  /** The parent of a new entry; an existing one moves from the side column. */
  const [parent, setParent] = useState<string | null>(null);
  const columns = formColumns(definition);
  const td = useTranslate(definitionMessages);
  // A plugin's collection while the plugin does not run: editable, not published (ADR 0044).
  const described = useQuery({
    queryKey: ["schema", "collections", definition.slug, "described"],
    queryFn: () => cms.request(api.schema.collections.get, { params: { slug: definition.slug } }),
  });
  const heldBy =
    described.data?.source === "plugin" && !described.data.served ? described.data.owner : null;
  const tree = useQuery({
    ...entriesTreeQuery(definition.slug),
    enabled: definition.supports.hierarchical && entry === null,
  });
  const parentPath =
    parent === null ? null : (tree.data?.find((item) => item.id === parent)?.route?.path ?? null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [dialog, setDialog] = useState<"conflict" | "delete" | null>(null);
  /** What a permanent delete changes besides the entry, once the server asked to confirm. */
  const [dependents, setDependents] = useState<DeleteDependents | null>(null);
  const state: EntryState | null =
    current === null
      ? null
      : {
          status: current.status,
          ownedByMe: current.author?.id === me.id,
          trashed: current.deletedAt !== null,
        };
  const actions = entryActions(me.capabilities, definition.slug, state);
  const trash = state === null ? null : trashActions(me.capabilities, definition.slug, state);
  const slugChanged = slug !== (current?.slug ?? "");
  const termsChanged = !sameTerms(terms, current?.terms ?? {});
  const templateChanged = template !== (current?.template ?? null);
  const stale = conflict !== null;
  const cacheEntry = (saved: EntryResponse) =>
    queryClient.setQueryData(entryQuery(definition.slug, saved.id).queryKey, saved);

  function showSaved(saved: EntryResponse) {
    cacheEntry(saved);
    void queryClient.invalidateQueries({ queryKey: revisionsKey(definition.slug, saved.id) });
    form.reset(saved.values);
    setCurrent(saved);
    setSlug(saved.slug);
    setTerms(saved.terms);
    setTemplate(saved.template);
  }

  async function openConflict(base: EntryResponse, action: EntryAction) {
    const params = { collection: definition.slug, id: base.id };
    const latest = await cms.request(api.entries.get, { params });
    const revision = await cms
      .request(api.entries.revisions, { params, query: { limit: 1 } })
      .then((page) => page.items[0] ?? null)
      .catch(() => null);
    const keys = [...definition.fields.map((field) => field.name), SLUG, TEMPLATE];
    setConflict({
      latest,
      who: revision?.author?.name ?? null,
      merge: mergeByField(
        keys,
        comparable(form, base.values, base.slug, base.template),
        {
          ...form.values(),
          [SLUG]: slug.trim() === "" ? base.slug : slug.trim(),
          [TEMPLATE]: template,
        },
        comparable(form, latest.values, latest.slug, latest.template),
      ),
      statusChanged: latest.status !== base.status,
      action,
    });
    setDialog("conflict");
  }

  /**
   * `side`: the slug and template to send instead of this render's state, as
   * a merge sets them just before saving again.
   */
  async function run(
    action: EntryAction,
    base = current,
    side: { slug: string; template: string | null } = { slug, template },
  ) {
    setBusy(true);
    setSaved(false);
    let createdId: string | null = null;
    let staleBase: EntryResponse | null = null;
    const ok = await form.submit(
      action.mode,
      async (values: Values) => {
        const status = action.status === undefined ? {} : { status: action.status };
        const typed = side.slug.trim();
        const slugInput = typed !== "" && typed !== (base?.slug ?? "") ? { slug: typed } : {};
        const termsInput = sameTerms(terms, base?.terms ?? {}) ? {} : { terms };
        const templateInput =
          side.template === (base?.template ?? null) ? {} : { template: side.template };
        if (base === null) {
          const created = await cms.request(api.entries.create, {
            params: { collection: definition.slug },
            body: {
              values,
              ...status,
              ...slugInput,
              ...termsInput,
              ...templateInput,
              ...(parent !== null && { parent }),
            },
          });
          cacheEntry(created);
          form.reset(created.values);
          createdId = created.id;
          return;
        }
        showSaved(
          await cms.request(api.entries.update, {
            params: { collection: definition.slug, id: base.id },
            // Always: a stale version is a conflict, never an overwrite.
            body: {
              values,
              expectedVersion: base.version,
              ...status,
              ...slugInput,
              ...termsInput,
              ...templateInput,
            },
          }),
        );
      },
      (error) => {
        if (base === null || !isStale(error)) return false;
        staleBase = base;
        return true;
      },
    );
    if (staleBase !== null) await openConflict(staleBase, action);
    setBusy(false);
    setSaved(ok);
    if (ok) setConflict(null);
    if (ok && createdId !== null) {
      // The new entry has its own address; its form is already saved.
      await navigate({
        to: "/content/$collection/$id",
        params: { collection: definition.slug, id: createdId },
        replace: true,
        ignoreBlocker: true,
      });
    }
  }

  /** The latest version in the form; my changes are dropped. */
  function loadLatest(latest: EntryResponse) {
    showSaved(latest);
    setConflict(null);
    setDialog(null);
  }

  /** The latest version with my changes on top, then the same save again. */
  async function mergeAndSave({ latest, merge, action }: Conflict) {
    setDialog(null);
    form.reset(latest.values);
    const mine = toFormValues(form.fields, merge.merged);
    for (const key of merge.mine) {
      if (key !== SLUG && key !== TEMPLATE) form.form.setFieldValue(key, mine[key]);
    }
    setCurrent(latest);
    // This render's state is still the old one: `run` gets the merged values.
    const merged = merge.merged[TEMPLATE];
    const side = {
      slug: merge.mine.includes(SLUG) ? String(merge.merged[SLUG] ?? "") : latest.slug,
      template: merge.mine.includes(TEMPLATE)
        ? typeof merged === "string"
          ? merged
          : null
        : latest.template,
    };
    setSlug(side.slug);
    setTemplate(side.template);
    await run(action, latest, side);
  }

  async function changeTrash(kind: "trash" | "restore") {
    if (current === null) return;
    setBusy(true);
    try {
      const params = { collection: definition.slug, id: current.id };
      showSaved(
        await cms.request(kind === "trash" ? api.entries.trash : api.entries.restore, { params }),
      );
    } catch (error) {
      form.errors.setAll({ fields: {}, form: [toIssue(error)] }, {});
    } finally {
      setBusy(false);
    }
  }

  async function deleteForGood() {
    if (current === null) return;
    setDialog(null);
    setBusy(true);
    try {
      await cms.request(api.entries.delete, {
        params: { collection: definition.slug, id: current.id },
        query: dependents !== null ? { confirm: "true" } : {},
      });
      queryClient.removeQueries({ queryKey: entryQuery(definition.slug, current.id).queryKey });
      await navigate({
        to: "/content/$collection",
        params: { collection: definition.slug },
        search: { trashed: "only" },
        ignoreBlocker: true,
      });
    } catch (error) {
      setBusy(false);
      const found = deleteDependents(error);
      if (found !== null) {
        // Something depends on the entry (a Reading setting, menus): ask again, saying what.
        setDependents(found);
        setDialog("delete");
        return;
      }
      form.errors.setAll({ fields: {}, form: [toIssue(error)] }, {});
    }
  }

  const labels: Record<SaveKey, string> = {
    saveDraft: t("entry.saveDraft"),
    save: t("entry.save"),
    submitReview: t("entry.submitReview"),
    returnToDraft: t("entry.returnToDraft"),
    publish: t("entry.publish"),
    update: t("entry.update"),
    unpublish: t("entry.unpublish"),
  };
  const labelOf = (key: string) =>
    key === SLUG
      ? t("entry.slug")
      : key === TEMPLATE
        ? t("entry.template")
        : (definition.fields.find((field) => field.name === key)?.label ?? key);
  const list = (keys: readonly string[]) =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(keys.map(labelOf));
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(iso),
    );
  const changedByThem =
    conflict === null
      ? []
      : [
          ...conflict.merge.theirs.map(labelOf),
          ...(conflict.statusChanged ? [t("conflict.status")] : []),
        ];

  const actionButtons = actions.map((action, i) => (
    <Button
      key={action.key}
      type="button"
      variant={i === actions.length - 1 ? "primary" : "secondary"}
      disabled={busy || stale}
      onClick={() => void run(action)}
    >
      {busy ? t("entry.saving") : labels[action.key]}
    </Button>
  ));
  const trashButtons = trash !== null && (trash.trash || trash.restore) && (
    <div className="flex flex-wrap gap-2 border-t border-border pt-3">
      {trash.trash && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => void changeTrash("trash")}
        >
          {t("entry.trash")}
        </Button>
      )}
      {trash.restore && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => void changeTrash("restore")}
        >
          {t("entry.restore")}
        </Button>
      )}
      {trash.deletePermanently && (
        <Button
          type="button"
          variant="danger"
          size="sm"
          disabled={busy}
          onClick={() => setDialog("delete")}
        >
          {t("entry.deletePermanently")}
        </Button>
      )}
    </div>
  );
  const editable = actions.length > 0;
  // Between the title and the body: what else the page shows, and a notice when its text is never shown.
  const text = columns.main.find((field) => field.type === "richText")?.name;
  const after = columns.main[0]?.name;
  // The route needs permission to edit: a read-only view never asks.
  const around =
    current === null || !editable
      ? undefined
      : {
          after:
            after === undefined || after === text
              ? {}
              : {
                  [after]: (
                    <AlsoShows
                      collection={definition.slug}
                      id={current.id}
                      template={current.template}
                    />
                  ),
                },
          before:
            text === undefined
              ? {}
              : {
                  [text]: (
                    <>
                      {after === text && (
                        <AlsoShows
                          collection={definition.slug}
                          id={current.id}
                          template={current.template}
                        />
                      )}
                      <TextHidden
                        collection={definition.slug}
                        id={current.id}
                        template={current.template}
                      />
                    </>
                  ),
                },
        };

  return (
    <>
      <FormScreen
        form={form}
        parents={[{ label: definition.labels.plural, to: `/content/${definition.slug}` }]}
        title={
          current === null
            ? t("entry.newTitle", { label: definition.labels.singular })
            : current.slug
        }
        notice={
          state?.trashed === true
            ? t("entry.trashed")
            : actions.length === 0
              ? t("entry.readOnly")
              : heldBy !== null
                ? td("entries.pluginInactive", { plugin: heldBy })
                : undefined
        }
        banner={
          stale && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger p-3 text-sm"
            >
              <span>{t("conflict.banner")}</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => current !== null && void openConflict(current, conflict.action)}
              >
                {t("conflict.review")}
              </Button>
            </div>
          )
        }
        extraDirty={
          (slugChanged && !(current === null && slug === "")) ||
          termsChanged ||
          templateChanged ||
          (current === null && parent !== null)
        }
        saved={saved}
        actions={actionButtons}
        badge={current !== null && <StatusBadge status={current.status} />}
        fields={columns.main}
        around={around}
        aside={{
          label: t("entry.publishing"),
          content: (
            <>
              <Panel title={t("entry.statusTitle")}>
                <p className="text-sm">
                  {current === null ? t("status.draft") : t(`status.${current.status}`)}
                </p>
                <PreviewButton
                  definition={definition}
                  form={form}
                  current={current}
                  slug={slug}
                  template={template}
                />
                {saved && (
                  <p role="status" className="text-sm text-muted-foreground">
                    {t("entry.saved")}
                  </p>
                )}
                {trashButtons}
              </Panel>
              <EntryUrl
                definition={definition}
                form={form}
                current={current}
                slug={slug}
                onSlugChange={setSlug}
                parentPath={parentPath}
              />
              <Panel title={t("entry.author")}>
                <p className="text-sm">
                  {current === null ? me.name : (current.author?.name ?? t("entry.authorNone"))}
                </p>
              </Panel>
              {definition.supports.hierarchical && (
                <ParentChoice
                  definition={definition}
                  current={current}
                  value={parent}
                  onChange={setParent}
                  disabled={!editable || stale}
                  onMoved={(moved) => {
                    cacheEntry(moved);
                    // Only its place changed: the fields being edited stay.
                    setCurrent(moved);
                  }}
                />
              )}
              <TemplateChoice
                form={form}
                collection={definition.slug}
                value={template}
                onChange={setTemplate}
                disabled={!editable || stale}
              />
              {definition.supports.taxonomies.length > 0 && (
                <TermsChoice
                  taxonomies={definition.supports.taxonomies}
                  value={terms}
                  onChange={(taxonomy, ids) =>
                    setTerms((current) => ({ ...current, [taxonomy]: ids }))
                  }
                />
              )}
              {columns.side.length > 0 && (
                <Panel title={t("entry.details")}>
                  <GeneratedFields only={columns.side} />
                </Panel>
              )}
              <PluginSlots
                slot="entry.sidebar"
                collection={definition.slug}
                props={{ collection: definition.slug, entry: current }}
                wrap={(label, children) => <Panel title={label}>{children}</Panel>}
              />
            </>
          ),
        }}
      />
      {current !== null && definition.supports.revisions && (
        <Revisions
          collection={definition.slug}
          entry={current}
          canRestore={actions.length > 0 && !stale}
          dirty={form.dirty || slugChanged}
          onRestored={(restored) => {
            showSaved(restored);
            setConflict(null);
          }}
        />
      )}
      <Dialog
        open={dialog === "conflict" && conflict !== null}
        onOpenChange={(open) => !open && setDialog(null)}
      >
        {conflict !== null && (
          <DialogContent>
            <DialogTitle>{t("conflict.title")}</DialogTitle>
            <DialogDescription>
              {conflict.who === null
                ? t("conflict.whoUnknown", { when: when(conflict.latest.updatedAt) })
                : t("conflict.who", { name: conflict.who, when: when(conflict.latest.updatedAt) })}
            </DialogDescription>
            <p className="text-sm">
              {changedByThem.length === 0
                ? t("conflict.theirsNone")
                : t("conflict.theirs", {
                    fields: new Intl.ListFormat(locale, { type: "conjunction" }).format(
                      changedByThem,
                    ),
                  })}
            </p>
            <p className="text-sm">
              {conflict.merge.overlap.length > 0
                ? t("conflict.overlap", { fields: list(conflict.merge.overlap) })
                : t("conflict.canMerge")}
            </p>
            <DialogFooter>
              <Button variant="secondary" onClick={() => setDialog(null)}>
                {t("conflict.cancel")}
              </Button>
              <Button
                variant={conflict.merge.overlap.length > 0 ? "primary" : "secondary"}
                onClick={() => loadLatest(conflict.latest)}
              >
                {t("conflict.load")}
              </Button>
              {conflict.merge.overlap.length === 0 && (
                <Button onClick={() => void mergeAndSave(conflict)}>{t("conflict.merge")}</Button>
              )}
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
      <Dialog open={dialog === "delete"} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent>
          <DialogTitle>{t("entry.deleteTitle")}</DialogTitle>
          <DialogDescription>{t("entry.deleteDescription")}</DialogDescription>
          {dependents !== null && <DeleteDependentsNotes dependents={dependents} />}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              {t("entry.cancel")}
            </Button>
            <Button variant="danger" onClick={() => void deleteForGood()}>
              {t("entry.deletePermanently")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** An error of an action outside the form's own save, for the form's error list. */
function toIssue(error: unknown) {
  return error instanceof ApiError
    ? { code: error.code, message: error.message }
    : { code: "unknown", message: String(error) };
}
