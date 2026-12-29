import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
  EmptyState,
  Input,
  Label,
  RowActions,
  Sheet,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useTranslate,
} from "@coreleaf/admin-ui";
import type { Taxonomy } from "@coreleaf/schema";
import { ApiError, api, type TermResponse } from "@coreleaf/sdk";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createLazyRoute, getRouteApi, useNavigate } from "@tanstack/react-router";
import { Plus, Tags } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import { cms } from "../client.ts";
import { termRows, withDescendants } from "../form/term-tree.ts";
import { coreMessages } from "../messages.ts";
import { PageHeader } from "../page-header.tsx";
import { taxonomyQuery, termsQuery } from "../queries.ts";

const session = getRouteApi("/session");
const route = getRouteApi("/session/taxonomies/$taxonomy");

const SELECT = "h-9 w-full rounded-md border border-border bg-surface px-3 text-sm";

const messageOf = (failure: unknown) =>
  failure instanceof Error ? failure.message : String(failure);

/**
 * The terms of a taxonomy (task 8) on the table pattern (the redesign's R-5):
 * a tree when it is hierarchical, searched by name or slug (`?q=`, among the
 * terms already loaded), created in a dialog, changed in a panel, deleted
 * after saying what loses the term (ADR 0013). The taxonomy itself is edited
 * in Structure, from the header's "…" menu.
 */
function Terms() {
  const t = useTranslate(coreMessages);
  const { taxonomy: slug } = route.useParams();
  const { q = "" } = route.useSearch();
  const { me } = session.useRouteContext();
  const navigate = useNavigate();
  const taxonomy = useSuspenseQuery(taxonomyQuery(slug)).data;
  const terms = useSuspenseQuery(termsQuery(slug)).data;
  const manage = me.capabilities.includes("terms:manage");
  const structure = me.capabilities.includes("collections:manage");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<TermResponse | null>(null);
  const [deleting, setDeleting] = useState<TermResponse | null>(null);
  const rows = termRows(terms);
  const query = q.trim().toLocaleLowerCase();
  const shown =
    query === ""
      ? rows
      : rows.filter(
          ({ term }) => term.name.toLocaleLowerCase().includes(query) || term.slug.includes(query),
        );

  const create = manage ? (
    <Button onClick={() => setCreating(true)}>
      <Plus aria-hidden="true" />
      {t("terms.new", { label: taxonomy.labels.singular })}
    </Button>
  ) : undefined;
  const more = structure ? (
    <RowActions
      label={t("terms.more", { label: taxonomy.labels.plural })}
      actions={[
        {
          label: t("terms.editTaxonomy"),
          onSelect: () =>
            void navigate({
              to: "/structure/$kind/$slug",
              params: { kind: "taxonomies", slug: taxonomy.slug },
            }),
        },
      ]}
    />
  ) : undefined;

  return (
    <section className="flex flex-col gap-6">
      <PageHeader
        title={taxonomy.labels.plural}
        {...((create !== undefined || more !== undefined) && {
          actions: (
            <>
              {/* With no terms, the empty state has it: one button, not two. */}
              {rows.length > 0 && create}
              {more}
            </>
          ),
        })}
      />
      {rows.length === 0 ? (
        <EmptyState icon={Tags} title={t("terms.empty")} {...(create && { action: create })} />
      ) : (
        <>
          <Search label={t("list.searchLabel", { label: taxonomy.labels.plural })} value={q} />
          {shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("terms.noMatch")}</p>
          ) : (
            <Table aria-label={taxonomy.labels.plural}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("terms.name")}</TableHead>
                  {manage && (
                    <TableHead>
                      <span className="sr-only">{t("list.actions")}</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map(({ term, depth }) => (
                  <TableRow key={term.id} aria-label={term.name}>
                    <TableCell>
                      <div
                        className="flex flex-col"
                        style={{ paddingLeft: `${query === "" ? depth * 1.5 : 0}rem` }}
                      >
                        <span className="font-medium">{term.name}</span>
                        <span className="text-muted-foreground">{term.slug}</span>
                      </div>
                    </TableCell>
                    {manage && (
                      <TableCell className="w-10 text-right">
                        <RowActions
                          label={t("list.actionsFor", { title: term.name })}
                          actions={[
                            { label: t("list.edit"), onSelect: () => setEditing(term) },
                            {
                              label: t("terms.delete"),
                              danger: true,
                              onSelect: () => setDeleting(term),
                            },
                          ]}
                        />
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </>
      )}
      {creating && (
        <CreateTerm taxonomy={taxonomy} terms={terms} onClose={() => setCreating(false)} />
      )}
      {editing !== null && (
        <EditTerm
          key={editing.id}
          taxonomy={taxonomy}
          terms={terms}
          term={editing}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting !== null && (
        <DeleteTerm taxonomy={taxonomy} term={deleting} onClose={() => setDeleting(null)} />
      )}
    </section>
  );
}

/** The search box: sent on submit, kept in the URL as `?q=`. */
function Search({ label, value }: { label: string; value: string }) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const navigate = useNavigate();
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  return (
    <search>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const next = typed.trim();
          void navigate({
            to: ".",
            search: next === "" ? {} : { q: next },
            replace: true,
          });
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={id}>{label}</Label>
          <Input
            id={id}
            type="search"
            className="w-64"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </div>
        <Button type="submit" variant="secondary">
          {t("list.search")}
        </Button>
      </form>
    </search>
  );
}

interface Draft {
  name: string;
  slug: string;
  parent: string;
}

const draftOf = (term: TermResponse | null): Draft => ({
  name: term?.name ?? "",
  slug: term?.slug ?? "",
  parent: term?.parent ?? "",
});

/** Creates the term, or changes it, and loads again what shows terms. */
function useSaveTerm(taxonomy: Taxonomy) {
  const queryClient = useQueryClient();
  return async (term: TermResponse | null, draft: Draft) => {
    const body = {
      name: draft.name,
      ...(draft.slug.trim() !== "" && { slug: draft.slug.trim() }),
      ...(taxonomy.hierarchical && { parent: draft.parent === "" ? null : draft.parent }),
    };
    if (term === null) {
      await cms.request(api.terms.create, { params: { taxonomy: taxonomy.slug }, body });
    } else {
      await cms.request(api.terms.update, {
        params: { taxonomy: taxonomy.slug, id: term.id },
        body,
      });
    }
    await queryClient.invalidateQueries({ queryKey: ["terms", taxonomy.slug] });
    await queryClient.invalidateQueries({ queryKey: ["choices", "terms", taxonomy.slug] });
  };
}

/** A term's fields: name, slug and, in a tree, the parent (never itself nor its children). */
function TermFields({
  taxonomy,
  terms,
  term,
  draft,
  onChange,
}: {
  taxonomy: Taxonomy;
  terms: readonly TermResponse[];
  term: TermResponse | null;
  draft: Draft;
  onChange(draft: Draft): void;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const excluded = term === null ? new Set<string>() : withDescendants(terms, term.id);
  const parents = termRows(terms).filter(({ term: item }) => !excluded.has(item.id));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-name`}>{t("terms.name")}</Label>
        <Input
          id={`${id}-name`}
          value={draft.name}
          required
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-slug`}>{t("terms.slug")}</Label>
        <Input
          id={`${id}-slug`}
          value={draft.slug}
          placeholder={t("terms.slugHint")}
          onChange={(e) => onChange({ ...draft, slug: e.target.value })}
        />
      </div>
      {taxonomy.hierarchical && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-parent`}>{t("tree.parent")}</Label>
          <select
            id={`${id}-parent`}
            className={SELECT}
            value={draft.parent}
            onChange={(e) => onChange({ ...draft, parent: e.target.value })}
          >
            <option value="">{t("tree.topLevel")}</option>
            {parents.map(({ term: item, depth }) => (
              <option key={item.id} value={item.id}>
                {`${"— ".repeat(depth)}${item.name}`}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

/** A new term, in a dialog: Cancel on the left, Add on the right. */
function CreateTerm({
  taxonomy,
  terms,
  onClose,
}: {
  taxonomy: Taxonomy;
  terms: readonly TermResponse[];
  onClose(): void;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const save = useSaveTerm(taxonomy);
  const [draft, setDraft] = useState(draftOf(null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await save(null, draft);
      onClose();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{t("terms.new", { label: taxonomy.labels.singular })}</DialogTitle>
        <form id={`${id}-form`} noValidate onSubmit={(event) => void submit(event)}>
          <TermFields
            taxonomy={taxonomy}
            terms={terms}
            term={null}
            draft={draft}
            onChange={setDraft}
          />
        </form>
        {error !== null && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t("entry.cancel")}
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={busy || draft.name.trim() === ""}>
            {t("terms.add")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A term's changes, in a panel over the list; closing with unsaved changes asks first. */
function EditTerm({
  taxonomy,
  terms,
  term,
  onClose,
}: {
  taxonomy: Taxonomy;
  terms: readonly TermResponse[];
  term: TermResponse;
  onClose(): void;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const save = useSaveTerm(taxonomy);
  const [draft, setDraft] = useState(draftOf(term));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const saved = draftOf(term);
  const dirty =
    draft.name !== saved.name || draft.slug !== saved.slug || draft.parent !== saved.parent;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await save(term, draft);
      onClose();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }

  const close = () => (dirty ? setAsking(true) : onClose());
  return (
    <>
      <Sheet
        open
        onOpenChange={(open) => !open && close()}
        title={t("terms.editLabel", { name: term.name })}
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              {t("entry.cancel")}
            </Button>
            <Button
              type="submit"
              form={`${id}-form`}
              disabled={busy || !dirty || draft.name.trim() === ""}
            >
              {t("terms.save")}
            </Button>
          </>
        }
      >
        <form id={`${id}-form`} noValidate onSubmit={(event) => void submit(event)}>
          <TermFields
            taxonomy={taxonomy}
            terms={terms}
            term={term}
            draft={draft}
            onChange={setDraft}
          />
        </form>
        {error !== null && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </Sheet>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t("users.discardTitle")}
        description={t("terms.discardDescription")}
        confirmLabel={t("users.discard")}
        onConfirm={() => {
          setAsking(false);
          onClose();
        }}
      />
    </>
  );
}

/** Asks before deleting, saying how many entries lose the term and where its children go. */
function DeleteTerm({
  taxonomy,
  term,
  onClose,
}: {
  taxonomy: Taxonomy;
  term: TermResponse;
  onClose(): void;
}) {
  const t = useTranslate(coreMessages);
  const queryClient = useQueryClient();
  const usage = useQuery({
    queryKey: ["terms", taxonomy.slug, term.id, "usage"],
    queryFn: () =>
      cms.request(api.terms.usage, { params: { taxonomy: taxonomy.slug, id: term.id } }),
    staleTime: 0,
  }).data;
  const entries = usage?.entries;
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setError(null);
    try {
      await cms.request(api.terms.delete, {
        params: { taxonomy: taxonomy.slug, id: term.id },
        query: entries !== undefined && entries > 0 ? { confirm: "true" } : {},
      });
      await queryClient.invalidateQueries({ queryKey: ["terms", taxonomy.slug] });
      await queryClient.invalidateQueries({ queryKey: ["choices", "terms", taxonomy.slug] });
      // Entries lose the term: their lists and forms load again.
      await queryClient.invalidateQueries({ queryKey: ["entries"] });
      onClose();
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.code === "conflict"
          ? t("terms.usageChanged")
          : messageOf(failure),
      );
      await queryClient.invalidateQueries({
        queryKey: ["terms", taxonomy.slug, term.id, "usage"],
      });
    }
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("terms.deleteTitle", { name: term.name })}
      description={`${
        entries === undefined
          ? t("form.loading")
          : entries > 0
            ? t("terms.inUse", { count: entries })
            : t("terms.notInUse")
      }${taxonomy.hierarchical ? ` ${t("terms.childrenMove")}` : ""}`}
      confirmLabel={t("terms.delete")}
      pending={entries === undefined}
      onConfirm={remove}
    >
      {error !== null && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </ConfirmDialog>
  );
}

export const TermsRoute = createLazyRoute("/session/taxonomies/$taxonomy")({ component: Terms });
