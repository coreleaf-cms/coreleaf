import {
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  type RowAction,
  RowActions,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useFormat,
  useLocale,
  useTranslate,
} from "@coreleaf/admin-ui";
import {
  type Collection,
  CollectionSchema,
  ENTRY_STATUSES,
  type EntryResponse,
} from "@coreleaf/schema";
import { api } from "@coreleaf/sdk";
import { useQueries, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { FileText, Plus, Trash2 } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { cms } from "../client.ts";
import { trashActions } from "../form/actions.ts";
import { can } from "../form/can.ts";
import {
  type DeleteDependents,
  DeleteDependentsNotes,
  deleteDependents,
} from "../form/delete-dependents.tsx";
import { entryLabel } from "../form/entry-label.ts";
import { coreMessages } from "../messages.ts";
import { PageHeader } from "../page-header.tsx";
import {
  authorsQuery,
  collectionQuery,
  ENTRIES_PER_PAGE,
  type EntryListSearch,
  entriesQuery,
  PAGE_SIZES,
} from "../queries.ts";
import { relativeTime } from "../relative-time.ts";
import { StatusBadge } from "../status-badge.tsx";
import { EntriesTree } from "./entries-tree.tsx";

const session = getRouteApi("/session");
const route = getRouteApi("/session/content/$collection");

const selectClass = "h-9 rounded-md border border-border bg-surface px-2 text-sm";

function Filter({
  label,
  inline = false,
  children,
}: {
  label: string;
  /** The label beside its control, as the table's footer has it. */
  inline?: boolean;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={inline ? "flex items-center gap-2" : "flex flex-col gap-1"}>
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

/**
 * The entries of a collection: search, filters, order and pages, all in the
 * URL. The trash is the same list with `trashed=only`. On the table pattern
 * (the redesign's R-5): each row's "…" menu edits, views, trashes, restores
 * or deletes for good, as the editor's buttons do; the footer says which
 * entries show and pages through them.
 */
export function EntriesList() {
  const t = useTranslate(coreMessages);
  const { me } = session.useRouteContext();
  const { collection } = route.useParams();
  const search = route.useSearch();
  const navigate = useNavigate();
  const definition = CollectionSchema.parse(useSuspenseQuery(collectionQuery(collection)).data);
  const page = useSuspenseQuery(entriesQuery(collection, search, me.id)).data;
  const [typed, setTyped] = useState(search.q ?? "");
  const canFilterAuthors = can(me.capabilities, "content:read_private", collection);
  const authors = useQuery({ ...authorsQuery, enabled: canFilterAuthors });
  const terms = useQueries({
    queries: definition.supports.taxonomies.map((taxonomy) => ({
      queryKey: ["terms", taxonomy, "filter"],
      queryFn: () => cms.request(api.terms.list, { params: { taxonomy }, query: { limit: 100 } }),
      staleTime: 60_000,
    })),
  });

  /** A new search in the URL; any change but the page goes back to page 1. */
  const update = (changes: Partial<EntryListSearch>) =>
    void navigate({
      to: "/content/$collection",
      params: { collection },
      search: (previous) => {
        const next: EntryListSearch = { ...previous, ...changes };
        if (!("page" in changes)) delete next.page;
        for (const key of Object.keys(next) as (keyof EntryListSearch)[]) {
          if (next[key] === undefined || next[key] === "") delete next[key];
        }
        return next;
      },
    });

  // A hierarchical collection shows its tree until a filter narrows the list.
  const { perPage, ...filters } = search;
  const tree =
    definition.supports.hierarchical &&
    Object.values(filters).every((value) => value === undefined);
  const size = perPage ?? ENTRIES_PER_PAGE;
  const pages = Math.max(1, Math.ceil(page.total / size));
  const current = search.page ?? 1;
  const trash = search.trashed === "only";
  const filtered = [search.q, search.status, search.author, search.term].some(
    (value) => value !== undefined,
  );
  const create = can(me.capabilities, "content:create", collection) && !trash && (
    <Button asChild>
      <Link to="/content/$collection/new" params={{ collection }}>
        <Plus aria-hidden="true" />
        {t("content.new", { label: definition.labels.singular })}
      </Link>
    </Button>
  );

  return (
    <section className="flex flex-col gap-4">
      <PageHeader
        title={
          trash
            ? t("list.trashTitle", { label: definition.labels.plural })
            : definition.labels.plural
        }
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => update({ trashed: trash ? undefined : "only" })}
            >
              {trash ? t("list.back") : t("list.trash")}
            </Button>
            {/* With no entries at all, the empty state has it: one button, not two. */}
            {(page.total > 0 || filtered || tree) && create}
          </>
        }
      />

      <form
        aria-label={t("list.search")}
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          update({ q: typed.trim() });
        }}
      >
        <Filter label={t("list.searchLabel", { label: definition.labels.plural })}>
          {(id) => (
            <span className="flex gap-2">
              <Input
                id={id}
                type="search"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
              <Button type="submit" variant="secondary">
                {t("list.search")}
              </Button>
            </span>
          )}
        </Filter>
        <Filter label={t("list.status")}>
          {(id) => (
            <select
              id={id}
              className={selectClass}
              value={search.status ?? ""}
              onChange={(e) =>
                update({ status: (e.target.value || undefined) as EntryListSearch["status"] })
              }
            >
              <option value="">{t("list.anyStatus")}</option>
              {ENTRY_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {t(`status.${status}`)}
                </option>
              ))}
            </select>
          )}
        </Filter>
        <fieldset className="flex flex-col gap-1">
          <legend className="text-xs font-medium text-muted-foreground">{t("list.author")}</legend>
          <span className="flex gap-1">
            <Button
              type="button"
              size="sm"
              variant={search.author === "me" ? "primary" : "secondary"}
              aria-pressed={search.author === "me"}
              onClick={() => update({ author: "me" })}
            >
              {t("list.mine")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={search.author === undefined ? "primary" : "secondary"}
              aria-pressed={search.author === undefined}
              onClick={() => update({ author: undefined })}
            >
              {t("list.all")}
            </Button>
          </span>
        </fieldset>
        {canFilterAuthors && (
          <Filter label={t("list.author")}>
            {(id) => (
              <select
                id={id}
                className={selectClass}
                value={search.author === "me" ? me.id : (search.author ?? "")}
                onChange={(e) => update({ author: e.target.value || undefined })}
              >
                <option value="">{t("list.anyone")}</option>
                {authors.data?.items.map((author) => (
                  <option key={author.id} value={author.id}>
                    {author.name}
                  </option>
                ))}
              </select>
            )}
          </Filter>
        )}
        {definition.supports.taxonomies.length > 0 && (
          <Filter label={t("list.term")}>
            {(id) => (
              <select
                id={id}
                className={selectClass}
                value={search.term ?? ""}
                onChange={(e) => update({ term: e.target.value || undefined })}
              >
                <option value="">{t("list.anyTerm")}</option>
                {definition.supports.taxonomies.map((taxonomy, i) => (
                  <optgroup key={taxonomy} label={taxonomy}>
                    {terms[i]?.data?.items.map((term) => (
                      <option key={term.id} value={term.id}>
                        {term.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            )}
          </Filter>
        )}
        <Filter label={t("list.order")}>
          {(id) => (
            <select
              id={id}
              className={selectClass}
              value={search.order ?? "updated"}
              onChange={(e) =>
                update({
                  order:
                    e.target.value === "updated"
                      ? undefined
                      : (e.target.value as EntryListSearch["order"]),
                })
              }
            >
              {(["updated", "created", "published", "slug"] as const).map((order) => (
                <option key={order} value={order}>
                  {t(`list.order.${order}`)}
                </option>
              ))}
            </select>
          )}
        </Filter>
      </form>

      {tree ? (
        <EntriesTree definition={definition} />
      ) : page.items.length === 0 ? (
        <EmptyState
          icon={trash ? Trash2 : FileText}
          title={
            trash
              ? t("list.trashEmpty")
              : filtered
                ? t("list.empty")
                : t("list.none", { label: definition.labels.plural })
          }
          {...(create !== false && !filtered && { action: create })}
        />
      ) : (
        <Table aria-label={definition.labels.plural}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("list.title")}</TableHead>
              <TableHead>{t("list.status")}</TableHead>
              <TableHead>{t("list.author")}</TableHead>
              <TableHead>{t("list.updated")}</TableHead>
              <TableHead>
                <span className="sr-only">{t("list.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((entry) => (
              <EntryRow key={entry.id} definition={definition} entry={entry} />
            ))}
          </TableBody>
        </Table>
      )}

      {!tree && page.total > 0 && (
        <nav
          className="flex flex-wrap items-center justify-between gap-4 text-sm"
          aria-label={t("list.open")}
        >
          <span className="text-muted-foreground">
            {t("list.showing", {
              from: (current - 1) * size + 1,
              to: Math.min(current * size, page.total),
              total: page.total,
            })}
          </span>
          <span className="flex flex-wrap items-center gap-4">
            <Filter label={t("list.perPage")} inline>
              {(id) => (
                <select
                  id={id}
                  className={selectClass}
                  value={size}
                  onChange={(e) =>
                    update({
                      perPage:
                        Number(e.target.value) === ENTRIES_PER_PAGE
                          ? undefined
                          : (Number(e.target.value) as EntryListSearch["perPage"]),
                    })
                  }
                >
                  {PAGE_SIZES.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              )}
            </Filter>
            <span className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={current <= 1}
                onClick={() => update({ page: current - 1 })}
              >
                {t("list.previous")}
              </Button>
              <span>{t("list.page", { page: current, pages })}</span>
              <Button
                variant="secondary"
                size="sm"
                disabled={current >= pages}
                onClick={() => update({ page: current + 1 })}
              >
                {t("list.next")}
              </Button>
            </span>
          </span>
        </nav>
      )}
    </section>
  );
}

type Confirming = "trash" | "delete" | null;

/**
 * One entry's row: its title (a link to the editor) and its path or slug under
 * it, its status, author and last change, and its "…" menu: Edit, View when it
 * is live, then Restore in the trash, and last the action that removes it,
 * red and asked first: to the trash, or for good from the trash.
 */
function EntryRow({ definition, entry }: { definition: Collection; entry: EntryResponse }) {
  const t = useTranslate(coreMessages);
  const format = useFormat();
  const locale = useLocale();
  const { me } = session.useRouteContext();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [dependents, setDependents] = useState<DeleteDependents | null>(null);
  const [error, setError] = useState<string | null>(null);
  const label = entryLabel(definition, entry);
  const params = { collection: definition.slug, id: entry.id };
  const allowed = trashActions(me.capabilities, definition.slug, {
    status: entry.status,
    ownedByMe: entry.author?.id === me.id,
    trashed: entry.deletedAt !== null,
  });
  const updated = new Date(entry.updatedAt);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["entries", definition.slug] });
  async function run(work: () => Promise<unknown>) {
    setError(null);
    try {
      await work();
      setConfirming(null);
      setDependents(null);
      await refresh();
    } catch (failure) {
      const found = deleteDependents(failure);
      if (found !== null) {
        // Something depends on it: ask again, saying what.
        setDependents(found);
        return;
      }
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }

  const actions: RowAction[] = [
    {
      label: t("list.edit"),
      onSelect: () => void navigate({ to: "/content/$collection/$id", params }),
    },
    ...(entry.route?.live === true && entry.deletedAt === null
      ? [
          {
            label: t("list.view"),
            onSelect: () => window.open(entry.route?.path, "_blank", "noopener"),
          },
        ]
      : []),
    ...(allowed.restore
      ? [
          {
            label: t("entry.restore"),
            onSelect: () => void run(() => cms.request(api.entries.restore, { params })),
          },
        ]
      : []),
    ...(allowed.trash
      ? [{ label: t("entry.trash"), danger: true, onSelect: () => setConfirming("trash") }]
      : []),
    ...(allowed.deletePermanently
      ? [
          {
            label: t("entry.deletePermanently"),
            danger: true,
            onSelect: () => setConfirming("delete"),
          },
        ]
      : []),
  ];

  return (
    <TableRow>
      <TableCell>
        <div className="flex min-w-0 flex-col">
          <Link
            to="/content/$collection/$id"
            params={params}
            className="font-medium underline-offset-2 hover:underline"
          >
            {label}
          </Link>
          <span className="truncate text-muted-foreground">{entry.route?.path ?? entry.slug}</span>
        </div>
      </TableCell>
      <TableCell>
        <StatusBadge status={entry.status} />
      </TableCell>
      <TableCell>{entry.author?.name ?? "—"}</TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">
        <time
          dateTime={entry.updatedAt}
          title={format.date(updated, { dateStyle: "medium", timeStyle: "short" })}
        >
          {relativeTime(locale, updated)}
        </time>
      </TableCell>
      <TableCell className="w-10 text-right">
        <RowActions label={t("list.actionsFor", { title: label })} actions={actions} />
        <ConfirmDialog
          open={confirming === "trash"}
          onOpenChange={(open) => !open && setConfirming(null)}
          title={t("list.trashTitleOne", { title: label })}
          description={t("list.trashDescription")}
          confirmLabel={t("entry.trash")}
          onConfirm={() => run(() => cms.request(api.entries.trash, { params }))}
        >
          {error !== null && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </ConfirmDialog>
        <ConfirmDialog
          open={confirming === "delete"}
          onOpenChange={(open) => {
            if (open) return;
            setConfirming(null);
            setDependents(null);
          }}
          title={t("entry.deleteTitle")}
          description={t("entry.deleteDescription")}
          confirmLabel={t("entry.deletePermanently")}
          onConfirm={() =>
            run(() =>
              cms.request(api.entries.delete, {
                params,
                query: dependents !== null ? { confirm: "true" } : {},
              }),
            )
          }
        >
          {dependents !== null && <DeleteDependentsNotes dependents={dependents} />}
          {error !== null && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </ConfirmDialog>
      </TableCell>
    </TableRow>
  );
}
