import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  MoveButtons,
  useTranslate,
} from "@coreleaf/admin-ui";
import type { Collection } from "@coreleaf/schema";
import {
  ApiError,
  api,
  type EntryResponse,
  type RouteChangesDetails,
  RouteChangesDetailsSchema,
} from "@coreleaf/sdk";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { type ReactNode, useId, useMemo, useState } from "react";
import { cms } from "../client.ts";
import { entryActions } from "../form/actions.ts";
import { entryLabel } from "../form/entry-label.ts";
import { HandleIcon, type Placement, placementOf, useReorder } from "../form/reorder.tsx";
import { buildTree, parentChoices, type TreeNode } from "../form/tree.ts";
import { coreMessages } from "../messages.ts";
import { entriesTreeQuery } from "../queries.ts";

type Node = TreeNode<EntryResponse>;

const session = getRouteApi("/session");

/** Where to put an entry: under a parent, before or after a sibling, or last. */
interface Move {
  entry: EntryResponse;
  parentId: string | null;
  before?: string;
  after?: string;
}

/**
 * The entries of a hierarchical collection as a tree. Each entry is dragged
 * among its siblings by its handle, or moved up and down there, and "Move
 * to…" gives it another parent. A move that changes published addresses
 * asks first.
 */
export function EntriesTree({ definition }: { definition: Collection }) {
  const t = useTranslate(coreMessages);
  const queryClient = useQueryClient();
  const { me } = session.useRouteContext();
  const collection = definition.slug;
  const entries = useSuspenseQuery(entriesTreeQuery(collection)).data;
  // The same nodes until the entries change, so a dropped order shows until then.
  const roots = useMemo(() => buildTree(entries), [entries]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState<EntryResponse | null>(null);
  const [confirming, setConfirming] = useState<{ move: Move; details: RouteChangesDetails } | null>(
    null,
  );

  async function move(next: Move, confirm = false) {
    setBusy(true);
    setError(null);
    try {
      await cms.request(api.entries.move, {
        params: { collection, id: next.entry.id },
        query: confirm ? { confirm: "true" } : {},
        body: {
          parentId: next.parentId,
          expectedVersion: next.entry.version,
          ...(next.before !== undefined && { before: next.before }),
          ...(next.after !== undefined && { after: next.after }),
        },
      });
      setConfirming(null);
      setMoving(null);
    } catch (failure) {
      const details =
        failure instanceof ApiError && failure.code === "migration_needs_confirmation"
          ? RouteChangesDetailsSchema.safeParse(failure.details)
          : null;
      if (details?.success === true) {
        setMoving(null);
        setConfirming({ move: next, details: details.data });
      } else {
        setConfirming(null);
        setError(
          failure instanceof ApiError && failure.code === "conflict"
            ? t("tree.stale")
            : failure instanceof Error
              ? failure.message
              : String(failure),
        );
      }
    } finally {
      // Moves renumber siblings: every list of the collection is out of date.
      await queryClient.invalidateQueries({ queryKey: ["entries", collection] });
      setBusy(false);
    }
  }

  const mayMove = (entry: EntryResponse) =>
    entryActions(me.capabilities, collection, {
      status: entry.status,
      ownedByMe: entry.author?.id === me.id,
      trashed: false,
    }).length > 0;

  const renderList = (siblings: readonly Node[], depth: number) => (
    <Siblings
      definition={definition}
      siblings={siblings}
      depth={depth}
      busy={busy}
      mayMove={mayMove}
      onMove={(node, placement) =>
        void move({ entry: node.entry, parentId: node.entry.parent, ...placement })
      }
      onMoveTo={(entry) => setMoving(entry)}
      renderChildren={(node) =>
        node.children.length > 0 ? renderList(node.children, depth + 1) : null
      }
    />
  );

  return (
    <div className="flex flex-col gap-2">
      {error !== null && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {entries.length === 0 ? (
        <p className="text-muted-foreground">{t("list.empty")}</p>
      ) : (
        renderList(roots, 0)
      )}
      {moving !== null && (
        <MoveToDialog
          definition={definition}
          entry={moving}
          roots={roots}
          busy={busy}
          onCancel={() => setMoving(null)}
          onMove={(parentId) => void move({ entry: moving, parentId })}
        />
      )}
      <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        {confirming !== null && (
          <DialogContent>
            <DialogTitle>{t("tree.confirmTitle")}</DialogTitle>
            <DialogDescription>
              {t("tree.confirmDescription", { count: confirming.details.routes.changed })}
            </DialogDescription>
            <ul className="flex flex-col gap-1 text-sm">
              {confirming.details.routes.changes.map((change) => (
                <li key={change.entryId}>
                  <code>{change.from ?? "—"}</code> → <code>{change.to ?? "—"}</code>
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button variant="secondary" onClick={() => setConfirming(null)}>
                {t("entry.cancel")}
              </Button>
              <Button disabled={busy} onClick={() => void move(confirming.move, true)}>
                {t("tree.confirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

/**
 * One level of the tree: siblings with a handle to drag them among
 * themselves, by pointer or keyboard, and move up, move down and "Move to…"
 * for another parent.
 */
function Siblings({
  definition,
  siblings,
  depth,
  busy,
  mayMove,
  onMove,
  onMoveTo,
  renderChildren,
}: {
  definition: Collection;
  siblings: readonly Node[];
  depth: number;
  busy: boolean;
  mayMove(entry: EntryResponse): boolean;
  onMove(node: Node, placement: Placement): void;
  onMoveTo(entry: EntryResponse): void;
  renderChildren(node: Node): ReactNode;
}) {
  const t = useTranslate(coreMessages);
  const reorder = useReorder({
    items: siblings,
    idOf: (node) => node.entry.id,
    labelOf: (node) => entryLabel(definition, node.entry),
    onMove,
    disabled: busy,
  });
  const ids = siblings.map((node) => node.entry.id);
  return (
    <>
      {reorder.live}
      <ul className={depth === 0 ? "flex flex-col gap-1" : "ml-6 mt-1 flex flex-col gap-1"}>
        {reorder.shown.map((node) => {
          const index = siblings.indexOf(node);
          const label = entryLabel(definition, node.entry);
          const movable = mayMove(node.entry);
          const row = reorder.rowProps(node);
          return (
            <li key={node.entry.id} {...row}>
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-1 text-sm ${row["data-dragging"] !== undefined ? "bg-muted" : ""}`}
              >
                <span className="flex items-center gap-2">
                  {movable && (
                    <button {...reorder.handleProps(node)}>
                      <HandleIcon />
                    </button>
                  )}
                  <Link
                    to="/content/$collection/$id"
                    params={{ collection: definition.slug, id: node.entry.id }}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {label}
                  </Link>
                  <span className="text-muted-foreground">{t(`status.${node.entry.status}`)}</span>
                </span>
                {movable && (
                  <span className="flex items-center gap-1">
                    <MoveButtons
                      index={index}
                      count={siblings.length}
                      itemLabel={label}
                      onMove={(from, to) => {
                        const placement = placementOf(ids, from, to);
                        const moving = siblings[from];
                        if (!busy && placement !== null && moving !== undefined) {
                          onMove(moving, placement);
                        }
                      }}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={t("tree.moveToOne", { label })}
                      disabled={busy}
                      onClick={() => onMoveTo(node.entry)}
                    >
                      {t("tree.moveTo")}
                    </Button>
                  </span>
                )}
              </div>
              {renderChildren(node)}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Picks a new parent: any entry but the one moving and its descendants, or the top level. */
function MoveToDialog({
  definition,
  entry,
  roots,
  busy,
  onCancel,
  onMove,
}: {
  definition: Collection;
  entry: EntryResponse;
  roots: readonly Node[];
  busy: boolean;
  onCancel(): void;
  onMove(parentId: string | null): void;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const [parent, setParent] = useState(entry.parent ?? "");
  const label = entryLabel(definition, entry);
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent>
        <DialogTitle>{t("tree.moveToTitle", { label })}</DialogTitle>
        <DialogDescription>{t("tree.moveToDescription")}</DialogDescription>
        <label htmlFor={id} className="text-sm font-medium">
          {t("tree.parent")}
        </label>
        <select
          id={id}
          className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm"
          value={parent}
          onChange={(e) => setParent(e.target.value)}
        >
          <option value="">{t("tree.topLevel")}</option>
          {parentChoices(roots, entry.id).map(({ entry: choice, depth }) => (
            <option key={choice.id} value={choice.id}>
              {`${"— ".repeat(depth)}${entryLabel(definition, choice)}`}
            </option>
          ))}
        </select>
        <DialogFooter>
          <Button variant="secondary" onClick={onCancel}>
            {t("entry.cancel")}
          </Button>
          <Button
            disabled={busy || parent === (entry.parent ?? "")}
            onClick={() => onMove(parent === "" ? null : parent)}
          >
            {t("tree.move")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
