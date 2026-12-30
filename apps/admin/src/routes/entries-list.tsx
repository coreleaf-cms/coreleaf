import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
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
import { ApiError, api } from "@coreleaf/sdk";
import { useQueries, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { FileText, Plus, Trash2 } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { cms } from "../client.ts";
import { entryActions, trashActions } from "../form/actions.ts";
import { can } from "../form/can.ts";
import {
  type DeleteDependents,
  DeleteDependentsNotes,
  deleteDependents,
} from "../form/delete-dependents.tsx";
import { entryLabel } from "../form/entry-label.ts";
import { HandleIcon, type Placement, useReorder } from "../form/reorder.tsx";
import { coreMessages } from "../messages.ts";
import { PageHeader } from "../page-header.tsx";
import {
  authorsQuery,
  collectionQuery,
  defaultOrderOf,
  ENTRIES_PER_PAGE,
  type EntryListOrder,
  type EntryListSearch,
  entriesInOrderQuery,
  entriesQuery,
  entryAtPosition,
  MANUAL_ORDER_LIMIT,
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
  const fallback = defaultOrderOf(definition);
  const page = useSuspenseQuery(entriesQuery(collection, search, me.id, fallback)).data;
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
  // A sortable collection opens in its manual order; with nothing filtered it can be changed.
  const sortable = definition.supports.sortable && !definition.supports.hierarchical;
  const manual = sortable && (search.order ?? fallback) === "manual";
  const reorderable = manual && !filtered && !trash;
  const inOrder = useQuery({ ...entriesInOrderQuery(collection), enabled: reorderable });
  const all =
    reorderable && inOrder.data !== undefined && inOrder.data.total <= MANUAL_ORDER_LIMIT
      ? inOrder.data.items
      : null;
  const mover = useMover(collection);
  const orders: EntryListOrder[] = [
    ...(sortable ? (["manual"] as const) : []),
    "updated",
    "created",
    "published",
    "slug",
  ];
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
              value={search.order ?? fallback}
              onChange={(e) =>
                update({
                  order:
                    e.target.value === fallback
                      ? undefined
                      : (e.target.value as EntryListSearch["order"]),
                })
              }
            >
              {orders.map((order) => (
                <option key={order} value={order}>
                  {t(`list.order.${order}`)}
                </option>
              ))}
            </select>
          )}
        </Filter>
      </form>

      {manual && !reorderable && page.total > 1 && (
        <p className="text-sm text-muted-foreground">{t("order.filtered")}</p>
      )}
      {reorderable && inOrder.data !== undefined && all === null && (
        <p className="text-sm text-muted-foreground">
          {t("order.many", { count: inOrder.data.total })}
        </p>
      )}
      {mover.error !== null && (
        <p role="alert" className="text-sm text-danger">
          {mover.error}
        </p>
      )}

      {tree ? (
        <EntriesTree definition={definition} />
      ) : all !== null && all.length > 0 ? (
        <EntriesInOrder definition={definition} items={all} mover={mover} />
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
            {page.items.map((entry, index) => (
              <EntryRow
                key={entry.id}
                definition={definition}
                entry={entry}
                {...(reorderable && {
                  order: {
                    index: (current - 1) * size + index,
                    total: page.total,
                    near: (at: number) => page.items[at - (current - 1) * size],
                    mover,
                  },
                })}
              />
            ))}
          </TableBody>
        </Table>
      )}

      {!tree && all === null && page.total > 0 && (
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

type Mover = ReturnType<typeof useMover>;

/**
 * Moving entries of a sortable collection: next to a neighbour named by id,
 * as the API takes it, or to an index of the manual order, whose neighbour
 * is looked up when it is not on the page. Every list of the collection is
 * fetched again after it.
 */
function useMover(collection: string) {
  const t = useTranslate(coreMessages);
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function move(entry: EntryResponse, placement: Placement) {
    setBusy(true);
    setError(null);
    try {
      await cms.request(api.entries.move, {
        params: { collection, id: entry.id },
        body: { parentId: null, expectedVersion: entry.version, ...placement },
      });
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.code === "conflict"
          ? t("order.stale")
          : failure instanceof Error
            ? failure.message
            : String(failure),
      );
    } finally {
      await queryClient.invalidateQueries({ queryKey: ["entries", collection] });
      setBusy(false);
    }
  }

  /** Moves the entry at index `from` of the manual order to index `to`. */
  async function moveTo(
    entry: EntryResponse,
    from: number,
    to: number,
    near: (index: number) => EntryResponse | undefined,
  ) {
    if (from === to) return;
    const neighbour = near(to) ?? (await entryAtPosition(collection, to));
    if (neighbour === null || neighbour.id === entry.id) return;
    await move(entry, to < from ? { before: neighbour.id } : { after: neighbour.id });
  }

  return { move, moveTo, error, busy };
}

/**
 * Every entry of a sortable collection in its manual order, each with a
 * handle to drag it, by pointer or keyboard, and Move up, Move down and
 * Move to position in its menu.
 */
function EntriesInOrder({
  definition,
  items,
  mover,
}: {
  definition: Collection;
  items: readonly EntryResponse[];
  mover: Mover;
}) {
  const t = useTranslate(coreMessages);
  const { me } = session.useRouteContext();
  const mayMove = (entry: EntryResponse) => canMove(me, definition.slug, entry);
  const reorder = useReorder({
    items,
    idOf: (entry) => entry.id,
    labelOf: (entry) => entryLabel(definition, entry),
    onMove: (entry, placement) => void mover.move(entry, placement),
    disabled: mover.busy,
  });
  return (
    <>
      {reorder.live}
      <Table aria-label={definition.labels.plural}>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <span className="sr-only">{t("list.order.manual")}</span>
            </TableHead>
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
          {reorder.shown.map((entry) => (
            <EntryRow
              key={entry.id}
              definition={definition}
              entry={entry}
              row={reorder.rowProps(entry)}
              handle={mayMove(entry) ? reorder.handleProps(entry) : null}
              order={{
                index: items.indexOf(entry),
                total: items.length,
                near: (at) => items[at],
                mover,
              }}
            />
          ))}
        </TableBody>
      </Table>
    </>
  );
}

/** Moving is editing: the same rule as the entry's own buttons. */
function canMove(
  me: { id: string; capabilities: readonly string[] },
  collection: string,
  entry: EntryResponse,
): boolean {
  return (
    entryActions(me.capabilities, collection, {
      status: entry.status,
      ownedByMe: entry.author?.id === me.id,
      trashed: entry.deletedAt !== null,
    }).length > 0
  );
}

type Confirming = "trash" | "delete" | "position" | null;

/**
 * One entry's row: its title (a link to the editor) and its path or slug under
 * it, its status, author and last change, and its "…" menu: Edit, View when it
 * is live, then Restore in the trash, and last the action that removes it,
 * red and asked first: to the trash, or for good from the trash.
 */
function EntryRow({
  definition,
  entry,
  order,
  row,
  handle,
}: {
  definition: Collection;
  entry: EntryResponse;
  /** In a manual order that can change: the entry's index in it, and how to move it. */
  order?: {
    index: number;
    total: number;
    near: (index: number) => EntryResponse | undefined;
    mover: Mover;
  };
  /** The row's and the handle's props, when the list is dragged by hand. */
  row?: ReturnType<ReturnType<typeof useReorder<EntryResponse>>["rowProps"]>;
  handle?: ReturnType<ReturnType<typeof useReorder<EntryResponse>>["handleProps"]> | null;
}) {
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

  const moveTo = (to: number) =>
    order === undefined ? undefined : order.mover.moveTo(entry, order.index, to, order.near);
  const moves: RowAction[] =
    order !== undefined && canMove(me, definition.slug, entry)
      ? [
          {
            label: t("order.moveUp"),
            disabled: order.index === 0 || order.mover.busy,
            onSelect: () => void moveTo(order.index - 1),
          },
          {
            label: t("order.moveDown"),
            disabled: order.index >= order.total - 1 || order.mover.busy,
            onSelect: () => void moveTo(order.index + 1),
          },
          {
            label: t("order.moveToPosition"),
            disabled: order.total < 2 || order.mover.busy,
            onSelect: () => setConfirming("position"),
          },
        ]
      : [];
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
    ...moves,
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
    <TableRow {...row} className={row?.["data-dragging"] !== undefined ? "bg-muted" : undefined}>
      {handle !== undefined && (
        <TableCell className="w-10">
          {handle !== null && (
            <button {...handle}>
              <HandleIcon />
            </button>
          )}
        </TableCell>
      )}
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
        {order !== undefined && confirming === "position" && (
          <PositionDialog
            label={label}
            index={order.index}
            total={order.total}
            busy={order.mover.busy}
            onCancel={() => setConfirming(null)}
            onMove={async (to) => {
              await moveTo(to);
              setConfirming(null);
            }}
          />
        )}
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

/** Asks for an entry's new position in the manual order, counted from 1. */
function PositionDialog({
  label,
  index,
  total,
  busy,
  onCancel,
  onMove,
}: {
  label: string;
  index: number;
  total: number;
  busy: boolean;
  onCancel(): void;
  onMove(index: number): void;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const [value, setValue] = useState(String(index + 1));
  const position = Number(value);
  const valid = Number.isInteger(position) && position >= 1 && position <= total;
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) onMove(position - 1);
          }}
        >
          <DialogTitle>{t("order.positionTitle", { label })}</DialogTitle>
          <DialogDescription>{t("order.positionDescription", { count: total })}</DialogDescription>
          <label htmlFor={id} className="text-sm font-medium">
            {t("order.position")}
          </label>
          <Input
            id={id}
            type="number"
            min={1}
            max={total}
            step={1}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onCancel}>
              {t("entry.cancel")}
            </Button>
            <Button type="submit" disabled={busy || !valid || position === index + 1}>
              {t("order.move")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
