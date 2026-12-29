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
  MoveButtons,
  RowActions,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  type Translate,
  themeLabel,
  useLocale,
  useTranslate,
} from "@coreleaf/admin-ui";
import { MENU_LIMITS, type MenuTarget, MenuUrlSchema } from "@coreleaf/schema";
import {
  ApiError,
  api,
  type FieldErrors,
  fieldErrors,
  type MenuItemResponse,
  type MenuResponse,
  type MenusResponse,
} from "@coreleaf/sdk";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeftIcon, ArrowRightIcon, ListTree, Plus, TrashIcon } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { cms } from "../client.ts";
import { entryLabel } from "../form/entry-label.ts";
import { useIssueText } from "../issues.ts";
import { coreMessages } from "../messages.ts";
import { PageHeader } from "../page-header.tsx";
import {
  collectionsQuery,
  menuLocationsQuery,
  menuQuery,
  menusQuery,
  taxonomiesQuery,
  termsQuery,
} from "../queries.ts";
import { definitionMessages } from "../settings/definition-messages.ts";
import { LeaveGuard } from "./form-screen.tsx";

type T = Translate<(typeof coreMessages)["catalogs"]["en"]>;

const NO_ERRORS: FieldErrors = { fields: {}, form: [] };

/** An item being edited: one already saved has its `id`, a new one a `key` of its own. */
interface Node {
  ref: string;
  id: string | null;
  label: string;
  target: MenuTarget;
  /** What the target is called now; `null` for a custom URL. */
  title: string | null;
  hidden: MenuItemResponse["hidden"];
  children: Node[];
}

let lastKey = 0;
const newKey = () => {
  lastKey += 1;
  return `new-${lastKey}`;
};

function treeOf(items: readonly MenuItemResponse[]): Node[] {
  const node = (item: MenuItemResponse): Node => ({
    ref: item.id,
    id: item.id,
    label: item.label,
    target: item.target,
    title: item.title,
    hidden: item.hidden,
    children: [],
  });
  const top: Node[] = [];
  const byId = new Map<string, Node>();
  for (const item of items) {
    if (item.parent === null) {
      const created = node(item);
      byId.set(item.id, created);
      top.push(created);
    }
  }
  for (const item of items) {
    if (item.parent === null) continue;
    const parent = byId.get(item.parent);
    // A child whose parent is gone shows at the top level, as the site would.
    if (parent === undefined) top.push(node(item));
    else parent.children.push(node(item));
  }
  return top;
}

/** The items in the order the menu stores them: each parent, then its children. */
function flatten(nodes: readonly Node[]): { node: Node; parent: Node | null }[] {
  return nodes.flatMap((node) => [
    { node, parent: null },
    ...node.children.map((child) => ({ node: child, parent: node })),
  ]);
}

function payloadOf(nodes: readonly Node[]) {
  return flatten(nodes).map(({ node, parent }) => ({
    ...(node.id !== null ? { id: node.id } : { key: node.ref }),
    parent: parent === null ? null : parent.ref,
    label: node.label,
    target: node.target,
  }));
}

const countOf = (nodes: readonly Node[]) => flatten(nodes).length;

const shownLabel = (node: Node) =>
  node.label !== ""
    ? node.label
    : (node.title ?? (node.target.kind === "url" ? node.target.url : ""));

const move = <V,>(list: readonly V[], from: number, to: number): V[] => {
  const next = [...list];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
};

/**
 * Menus (ADR 0031) on the table pattern (the redesign's R-5): the menus, each
 * opening its own page (`/menus/$id`); a new one in a dialog, which opens it;
 * deleting from a row's "…" menu, asked first; and the locations under them.
 */
export function MenusList() {
  const t = useTranslate(coreMessages);
  const navigate = useNavigate();
  const { data } = useSuspenseQuery(menusQuery);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<MenuSummary | null>(null);
  const create = (
    <Button onClick={() => setCreating(true)}>
      <Plus aria-hidden="true" />
      {t("menus.newName")}
    </Button>
  );

  return (
    <section className="flex flex-col gap-6">
      <PageHeader
        title={t("nav.menus")}
        description={t("menus.intro")}
        {...(data.menus.length > 0 && { actions: create })}
      />
      {data.menus.length === 0 ? (
        <EmptyState icon={ListTree} title={t("menus.none")} action={create} />
      ) : (
        <Table aria-label={t("nav.menus")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("menus.name")}</TableHead>
              <TableHead>{t("menus.locations")}</TableHead>
              <TableHead>
                <span className="sr-only">{t("list.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.menus.map((menu) => (
              <TableRow key={menu.id}>
                <TableCell>
                  <div className="flex flex-col">
                    <Link
                      to="/menus/$id"
                      params={{ id: menu.id }}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {menu.name}
                    </Link>
                    <span className="text-muted-foreground">
                      {t("menus.itemCount", { count: menu.items })}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {menu.locations.length === 0 ? "—" : menu.locations.join(", ")}
                </TableCell>
                <TableCell className="w-10 text-right">
                  <RowActions
                    label={t("list.actionsFor", { title: menu.name })}
                    actions={[
                      {
                        label: t("list.edit"),
                        onSelect: () =>
                          void navigate({ to: "/menus/$id", params: { id: menu.id } }),
                      },
                      {
                        label: t("menus.delete"),
                        danger: true,
                        onSelect: () => setDeleting(menu),
                      },
                    ]}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <div className="flex max-w-2xl flex-col gap-6">
        <Locations />
      </div>
      {creating && (
        <CreateMenu
          onClose={() => setCreating(false)}
          onCreated={(id) => void navigate({ to: "/menus/$id", params: { id } })}
        />
      )}
      {deleting !== null && (
        <DeleteMenu menu={deleting} onClose={() => setDeleting(null)} onDeleted={() => {}} />
      )}
    </section>
  );
}

type MenuSummary = MenusResponse["menus"][number];

/** A new menu, named in a dialog; it opens its page, where its items are added. */
function CreateMenu({ onClose, onCreated }: { onClose(): void; onCreated(id: string): void }) {
  const t = useTranslate(coreMessages);
  const queryClient = useQueryClient();
  const issueText = useIssueText();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const menu = await cms.request(api.menus.create, { body: { name } });
      queryClient.setQueryData(menuQuery(menu.id).queryKey, menu);
      await queryClient.invalidateQueries({ queryKey: menusQuery.queryKey });
      onCreated(menu.id);
    } catch (caught) {
      const { fields, form } = fieldErrors(caught);
      const issue = fields["name"]?.[0] ?? form[0];
      setError(issue === undefined ? null : issueText(issue));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{t("menus.newName")}</DialogTitle>
        <form
          id={`${id}-form`}
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <Label htmlFor={id}>{t("menus.name")}</Label>
          <Input
            id={id}
            value={name}
            maxLength={MENU_LIMITS.label}
            aria-invalid={error !== null}
            {...(error !== null && { "aria-describedby": `${id}-error` })}
            onChange={(e) => setName(e.target.value)}
          />
          {error !== null && (
            <p id={`${id}-error`} className="text-xs text-danger">
              {error}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t("appearance.cancel")}
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={busy || name.trim() === ""}>
            {t("menus.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Asks before deleting a menu, saying which locations it leaves empty. */
function DeleteMenu({
  menu,
  onClose,
  onDeleted,
}: {
  menu: { id: string; name: string; locations: readonly string[] };
  onClose(): void;
  onDeleted(): void;
}) {
  const t = useTranslate(coreMessages);
  const queryClient = useQueryClient();
  const issueText = useIssueText();
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setError(null);
    try {
      await cms.request(api.menus.delete, {
        params: { id: menu.id },
        query: menu.locations.length > 0 ? { confirm: "true" } : {},
      });
      queryClient.removeQueries({ queryKey: menuQuery(menu.id).queryKey });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: menusQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: menuLocationsQuery.queryKey }),
      ]);
      onClose();
      onDeleted();
    } catch (caught) {
      const { fields, form } = fieldErrors(caught);
      const issue = form[0] ?? Object.values(fields).flat()[0];
      setError(issue === undefined ? null : issueText(issue));
    }
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("menus.deleteTitle", { name: menu.name })}
      description={
        menu.locations.length > 0
          ? t("menus.deleteLocations", { locations: menu.locations.join(", ") })
          : t("menus.deleteDescription")
      }
      confirmLabel={t("menus.delete")}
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

/** Where focus goes after an action moved or removed an item. */
type FocusRequest = { ref: string; control: "nest" | "unnest" | "label" } | { list: true };

/** One menu's page (`/menus/$id`): its name, its items and their order, saved together. */
export function MenuEditor({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const t = useTranslate(coreMessages);
  const queryClient = useQueryClient();
  const issueText = useIssueText();
  const { data: menu } = useSuspenseQuery(menuQuery(id));
  const [name, setName] = useState(menu.name);
  const [nodes, setNodes] = useState<Node[]>(() => treeOf(menu.items));
  const [version, setVersion] = useState(menu.version);
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>(NO_ERRORS);
  const [stale, setStale] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const focus = useRef<FocusRequest | null>(null);
  const list = useRef<HTMLHeadingElement>(null);
  const nameId = useId();

  const change = (next: Node[], request?: FocusRequest) => {
    if (request !== undefined) focus.current = request;
    setNodes(next);
    setDirty(true);
    setSaved(false);
  };

  useLayoutEffect(() => {
    const request = focus.current;
    if (request === null || !("list" in request)) return;
    focus.current = null;
    list.current?.focus();
  });

  function load(latest: MenuResponse) {
    setName(latest.name);
    setNodes(treeOf(latest.items));
    setVersion(latest.version);
    setDirty(false);
    setErrors(NO_ERRORS);
    setStale(false);
  }

  async function save() {
    setBusy(true);
    setErrors(NO_ERRORS);
    setSaved(false);
    try {
      const result = await cms.request(api.menus.update, {
        params: { id },
        body: { name, expectedVersion: version, items: payloadOf(nodes) },
      });
      queryClient.setQueryData(menuQuery(id).queryKey, result.menu);
      load(result.menu);
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: menusQuery.queryKey });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) setStale(true);
      else setErrors(fieldErrors(error));
    } finally {
      setBusy(false);
    }
  }

  async function reload() {
    const latest = await queryClient.fetchQuery({ ...menuQuery(id), staleTime: 0 });
    load(latest);
  }

  // Errors by item: the server names them by their place in the list it was sent.
  const flat = flatten(nodes);
  const errorsOf = (ref: string, field: string): string[] => {
    const index = flat.findIndex(({ node }) => node.ref === ref);
    return (errors.fields[`items.${index}.${field}`] ?? []).map(issueText);
  };
  const itemErrors = (ref: string) => [
    ...errorsOf(ref, "id"),
    ...errorsOf(ref, "parent"),
    ...errorsOf(ref, "target.entryId"),
    ...errorsOf(ref, "target.termId"),
    ...errorsOf(ref, "target.collection"),
  ];
  const listErrors = [...(errors.fields["items"] ?? []), ...errors.form].map(issueText);
  const nameErrors = (errors.fields["name"] ?? []).map(issueText);
  const count = countOf(nodes);
  const full = count >= MENU_LIMITS.items;

  const update = (ref: string, patch: Partial<Node>) =>
    change(
      nodes.map((node) =>
        node.ref === ref
          ? { ...node, ...patch }
          : {
              ...node,
              children: node.children.map((child) =>
                child.ref === ref ? { ...child, ...patch } : child,
              ),
            },
      ),
    );

  const actions = {
    moveTop: (from: number, to: number) => change(move(nodes, from, to)),
    moveChild: (parent: string, from: number, to: number) =>
      change(
        nodes.map((node) =>
          node.ref === parent ? { ...node, children: move(node.children, from, to) } : node,
        ),
      ),
    /** A top-level item without children becomes the last child of the item above it. */
    nest: (index: number) => {
      const node = nodes[index];
      const above = nodes[index - 1];
      if (node === undefined || above === undefined || node.children.length > 0) return;
      const next = nodes.filter((_, i) => i !== index);
      change(
        next.map((other) =>
          other.ref === above.ref ? { ...other, children: [...other.children, node] } : other,
        ),
        { ref: node.ref, control: "unnest" },
      );
    },
    /** A child becomes a top-level item right after its parent. */
    unnest: (parent: string, ref: string) => {
      const at = nodes.findIndex((node) => node.ref === parent);
      const owner = nodes[at];
      const child = owner?.children.find((node) => node.ref === ref);
      if (owner === undefined || child === undefined) return;
      const next = [...nodes];
      next.splice(at, 1, { ...owner, children: owner.children.filter((c) => c.ref !== ref) });
      next.splice(at + 1, 0, child);
      change(next, { ref, control: "nest" });
    },
    /** Removes an item; its children move up to its place. */
    remove: (ref: string) => {
      const next = nodes.flatMap((node) =>
        node.ref === ref
          ? node.children
          : [{ ...node, children: node.children.filter((child) => child.ref !== ref) }],
      );
      change(next, { list: true });
    },
    add: (node: Omit<Node, "ref" | "id" | "children" | "hidden">) =>
      change([...nodes, { ...node, ref: newKey(), id: null, hidden: null, children: [] }]),
  };

  const row = (node: Node, place: RowPlace) => (
    <ItemRow
      key={node.ref}
      node={node}
      place={place}
      t={t}
      focus={focus}
      errors={{
        label: errorsOf(node.ref, "label"),
        url: errorsOf(node.ref, "target.url"),
        other: itemErrors(node.ref),
      }}
      onChange={(patch) => update(node.ref, patch)}
      actions={actions}
    />
  );

  return (
    <section aria-labelledby={`${nameId}-heading`} className="flex flex-col gap-4">
      <LeaveGuard dirty={dirty} />
      <h2 id={`${nameId}-heading`} className="sr-only">
        {t("menus.editing", { name: menu.name })}
      </h2>
      {stale && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-md border border-danger p-3 text-sm"
        >
          <p>{t("menus.stale")}</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void reload()}>
              {t("menus.reload")}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setStale(false)}>
              {t("menus.keepEditing")}
            </Button>
          </div>
        </div>
      )}
      {listErrors.length > 0 && (
        <div role="alert" className="rounded-md border border-danger p-3 text-sm">
          {listErrors.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      )}
      {saved && (
        <p role="status" className="text-sm">
          {t("menus.saved")}
        </p>
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor={nameId}>{t("menus.name")}</Label>
        <Input
          id={nameId}
          value={name}
          maxLength={MENU_LIMITS.label}
          aria-invalid={nameErrors.length > 0}
          aria-describedby={`${nameId}-hint`}
          onChange={(e) => {
            setName(e.target.value);
            setDirty(true);
            setSaved(false);
          }}
        />
        <p id={`${nameId}-hint`} className="text-xs text-muted-foreground">
          {nameErrors.length > 0
            ? nameErrors.join(" ")
            : t("menus.maxCharacters", { count: MENU_LIMITS.label })}
        </p>
      </div>
      {menu.locations.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {t("menus.fills", { locations: menu.locations.join(", ") })}
        </p>
      )}
      <h3 ref={list} tabIndex={-1} className="font-medium outline-none">
        {t("menus.items", { count, max: MENU_LIMITS.items })}
      </h3>
      {nodes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("menus.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {nodes.map((node, index) => (
            <li key={node.ref} className="flex flex-col gap-2">
              {row(node, { kind: "top", index, count: nodes.length, above: nodes[index - 1] })}
              {node.children.length > 0 && (
                <ul className="ml-8 flex flex-col gap-2">
                  {node.children.map((child, i) => (
                    <li key={child.ref}>
                      {row(child, {
                        kind: "child",
                        index: i,
                        count: node.children.length,
                        parent: node,
                      })}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      <AddItem disabled={full} onAdd={actions.add} t={t} />
      {full && <p className="text-sm text-muted-foreground">{t("menus.full", { count })}</p>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !dirty} onClick={() => void save()}>
          {busy ? t("menus.saving") : t("menus.save")}
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => setDeleting(true)}>
          {t("menus.delete")}
        </Button>
      </div>
      {deleting && (
        <DeleteMenu
          menu={menu}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            setDirty(false);
            onDeleted();
          }}
        />
      )}
    </section>
  );
}

type RowPlace =
  | { kind: "top"; index: number; count: number; above: Node | undefined }
  | { kind: "child"; index: number; count: number; parent: Node };

interface ItemActions {
  moveTop(from: number, to: number): void;
  moveChild(parent: string, from: number, to: number): void;
  nest(index: number): void;
  unnest(parent: string, ref: string): void;
  remove(ref: string): void;
}

const KIND_LABELS = {
  entry: "menus.kindEntry",
  term: "menus.kindTerm",
  archive: "menus.kindArchive",
  url: "menus.kindUrl",
} as const;

const HIDDEN_LABELS = {
  unpublished: "menus.hiddenUnpublished",
  trashed: "menus.hiddenTrashed",
  noRoute: "menus.hiddenNoRoute",
  noArchive: "menus.hiddenNoArchive",
  collectionMissing: "menus.hiddenCollectionMissing",
  parentHidden: "menus.hiddenParent",
} as const;

function ItemRow({
  node,
  place,
  t,
  focus,
  errors,
  onChange,
  actions,
}: {
  node: Node;
  place: RowPlace;
  t: T;
  focus: { current: FocusRequest | null };
  errors: { label: string[]; url: string[]; other: string[] };
  onChange: (patch: Partial<Node>) => void;
  actions: ItemActions;
}) {
  const id = useId();
  const td = useTranslate(definitionMessages);
  const nest = useRef<HTMLButtonElement>(null);
  const unnest = useRef<HTMLButtonElement>(null);
  const name = shownLabel(node);

  useLayoutEffect(() => {
    const request = focus.current;
    if (request === null || "list" in request || request.ref !== node.ref) return;
    focus.current = null;
    (request.control === "nest" ? nest.current : unnest.current)?.focus();
  });

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-surface p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <span className="rounded bg-muted px-1.5 py-0.5 text-xs">
            {t(KIND_LABELS[node.target.kind])}
          </span>
          <span className="font-medium">{name}</span>
          {node.hidden !== null && (
            <span className="text-xs text-muted-foreground">
              <span className="rounded border border-border px-1.5 py-0.5 font-medium text-foreground">
                {t("menus.hidden")}
              </span>{" "}
              {node.hidden === "pluginInactive"
                ? td("menus.hiddenPluginInactive")
                : t(HIDDEN_LABELS[node.hidden])}
            </span>
          )}
        </p>
        <span className="flex items-center gap-1">
          <MoveButtons
            index={place.index}
            count={place.count}
            itemLabel={name}
            onMove={(from, to) =>
              place.kind === "top"
                ? actions.moveTop(from, to)
                : actions.moveChild(place.parent.ref, from, to)
            }
          />
          {place.kind === "top" ? (
            <Button
              ref={nest}
              variant="ghost"
              size="icon"
              aria-label={
                place.above === undefined
                  ? t("menus.nestNone", { name })
                  : t("menus.nest", { name, parent: shownLabel(place.above) })
              }
              disabled={place.above === undefined || node.children.length > 0}
              onClick={() => actions.nest(place.index)}
            >
              <ArrowRightIcon aria-hidden="true" className="size-4" />
            </Button>
          ) : (
            <Button
              ref={unnest}
              variant="ghost"
              size="icon"
              aria-label={t("menus.unnest", { name, parent: shownLabel(place.parent) })}
              onClick={() => actions.unnest(place.parent.ref, node.ref)}
            >
              <ArrowLeftIcon aria-hidden="true" className="size-4" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("menus.remove", { name })}
            onClick={() => actions.remove(node.ref)}
          >
            <TrashIcon aria-hidden="true" className="size-4" />
          </Button>
        </span>
      </div>
      <div className="flex flex-wrap gap-3">
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <Label htmlFor={`${id}-label`}>{t("menus.label")}</Label>
          <Input
            id={`${id}-label`}
            value={node.label}
            maxLength={MENU_LIMITS.label}
            placeholder={node.title ?? ""}
            aria-invalid={errors.label.length > 0}
            aria-describedby={`${id}-label-hint`}
            onChange={(e) => onChange({ label: e.target.value })}
          />
          <p id={`${id}-label-hint`} className="text-xs text-muted-foreground">
            {errors.label.length > 0
              ? errors.label.join(" ")
              : node.target.kind === "url"
                ? t("menus.maxCharacters", { count: MENU_LIMITS.label })
                : t("menus.labelHint", { count: MENU_LIMITS.label })}
          </p>
        </div>
        {node.target.kind === "url" && (
          <div className="flex min-w-48 flex-1 flex-col gap-1">
            <Label htmlFor={`${id}-url`}>{t("menus.url")}</Label>
            <Input
              id={`${id}-url`}
              value={node.target.url}
              maxLength={MENU_LIMITS.url}
              aria-invalid={errors.url.length > 0}
              aria-describedby={`${id}-url-hint`}
              onChange={(e) => onChange({ target: { kind: "url", url: e.target.value } })}
            />
            <p id={`${id}-url-hint`} className="text-xs text-muted-foreground">
              {errors.url.length > 0
                ? errors.url.join(" ")
                : t("menus.urlHint", { count: MENU_LIMITS.url })}
            </p>
          </div>
        )}
      </div>
      {errors.other.length > 0 && <p className="text-xs text-danger">{errors.other.join(" ")}</p>}
    </div>
  );
}

type AddKind = "entry" | "term" | "archive" | "url";

/** Adds an entry (found with `q`), a term, a collection's archive or a custom URL. */
function AddItem({
  disabled,
  onAdd,
  t,
}: {
  disabled: boolean;
  onAdd: (node: Omit<Node, "ref" | "id" | "children" | "hidden">) => void;
  t: T;
}) {
  const [kind, setKind] = useState<AddKind>("entry");
  const kinds: AddKind[] = ["entry", "term", "archive", "url"];
  return (
    <fieldset
      disabled={disabled}
      className="flex flex-col gap-3 rounded-md border border-border p-3"
    >
      <legend className="px-1 text-sm font-medium">{t("menus.add")}</legend>
      <div
        role="radiogroup"
        aria-label={t("menus.addKind")}
        className="flex flex-wrap gap-3 text-sm"
      >
        {kinds.map((option) => (
          <label key={option} className="flex items-center gap-1.5">
            <input
              type="radio"
              name="menu-add-kind"
              checked={kind === option}
              onChange={() => setKind(option)}
            />
            {t(KIND_LABELS[option])}
          </label>
        ))}
      </div>
      {kind === "entry" && <AddEntry onAdd={onAdd} t={t} />}
      {kind === "term" && <AddTerm onAdd={onAdd} t={t} />}
      {kind === "archive" && <AddArchive onAdd={onAdd} t={t} />}
      {kind === "url" && <AddUrl onAdd={onAdd} t={t} />}
    </fieldset>
  );
}

type AddProps = {
  onAdd: (node: Omit<Node, "ref" | "id" | "children" | "hidden">) => void;
  t: T;
};

const SEARCH_LIMIT = 10;

function AddEntry({ onAdd, t }: AddProps) {
  const collections = (useQuery(collectionsQuery).data?.items ?? [])
    .map(({ definition }) => definition)
    .filter((definition) => definition.routing !== false);
  const [collection, setCollection] = useState("");
  const chosen = collections.find((c) => c.slug === collection) ?? collections[0];
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const id = useId();
  // One request when the typing stops, not one per key.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 250);
    return () => clearTimeout(timer);
  }, [typed]);
  const results = useQuery({
    queryKey: ["menus", "add-entry", chosen?.slug, search],
    enabled: chosen !== undefined,
    queryFn: () =>
      cms.request(api.entries.list, {
        params: { collection: chosen?.slug ?? "" },
        query: {
          limit: SEARCH_LIMIT,
          trashed: "exclude",
          orderBy: "updatedAt",
          direction: "desc",
          ...(search !== "" && { q: search }),
        },
      }),
  });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-collection`}>{t("menus.collection")}</Label>
          <select
            id={`${id}-collection`}
            className="h-9 rounded-md border border-border bg-surface px-3 text-sm"
            value={chosen?.slug ?? ""}
            onChange={(e) => setCollection(e.target.value)}
          >
            {collections.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.labels.plural}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <Label htmlFor={`${id}-search`}>{t("menus.searchEntries")}</Label>
          <Input
            id={`${id}-search`}
            type="search"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </div>
      </div>
      <ul aria-label={t("menus.results")} className="flex flex-col gap-1">
        {(results.data?.items ?? []).map((entry) => {
          const title = entryLabel(chosen, entry);
          return (
            <li key={entry.id} className="flex items-center justify-between gap-2 text-sm">
              <span>
                {title}
                {entry.status !== "published" && (
                  <span className="text-muted-foreground"> · {t("menus.notPublished")}</span>
                )}
              </span>
              <Button
                size="sm"
                variant="secondary"
                aria-label={t("menus.addNamed", { name: title })}
                onClick={() =>
                  onAdd({ label: "", title, target: { kind: "entry", entryId: entry.id } })
                }
              >
                {t("menus.addButton")}
              </Button>
            </li>
          );
        })}
        {results.data?.items.length === 0 && (
          <li className="text-sm text-muted-foreground">{t("menus.noResults")}</li>
        )}
      </ul>
    </div>
  );
}

function AddTerm({ onAdd, t }: AddProps) {
  const taxonomies = (useQuery(taxonomiesQuery).data?.items ?? []).map(
    ({ definition }) => definition,
  );
  const [taxonomy, setTaxonomy] = useState("");
  const chosen = taxonomies.find((x) => x.slug === taxonomy) ?? taxonomies[0];
  const [filter, setFilter] = useState("");
  const id = useId();
  const terms = useQuery({ ...termsQuery(chosen?.slug ?? ""), enabled: chosen !== undefined });
  const words = filter.trim().toLowerCase();
  const shown = (terms.data ?? [])
    .filter((term) => words === "" || term.name.toLowerCase().includes(words))
    .slice(0, SEARCH_LIMIT);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-taxonomy`}>{t("menus.taxonomy")}</Label>
          <select
            id={`${id}-taxonomy`}
            className="h-9 rounded-md border border-border bg-surface px-3 text-sm"
            value={chosen?.slug ?? ""}
            onChange={(e) => setTaxonomy(e.target.value)}
          >
            {taxonomies.map((x) => (
              <option key={x.slug} value={x.slug}>
                {x.labels.plural}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <Label htmlFor={`${id}-filter`}>{t("menus.searchTerms")}</Label>
          <Input
            id={`${id}-filter`}
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      </div>
      <ul aria-label={t("menus.results")} className="flex flex-col gap-1">
        {shown.map((term) => (
          <li key={term.id} className="flex items-center justify-between gap-2 text-sm">
            <span>{term.name}</span>
            <Button
              size="sm"
              variant="secondary"
              aria-label={t("menus.addNamed", { name: term.name })}
              onClick={() =>
                onAdd({ label: "", title: term.name, target: { kind: "term", termId: term.id } })
              }
            >
              {t("menus.addButton")}
            </Button>
          </li>
        ))}
        {terms.data !== undefined && shown.length === 0 && (
          <li className="text-sm text-muted-foreground">{t("menus.noResults")}</li>
        )}
      </ul>
    </div>
  );
}

function AddArchive({ onAdd, t }: AddProps) {
  const archives = (useQuery(collectionsQuery).data?.items ?? [])
    .map(({ definition }) => definition)
    .filter((definition) => definition.archive);
  if (archives.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("menus.noArchives")}</p>;
  }
  return (
    <ul aria-label={t("menus.results")} className="flex flex-col gap-1">
      {archives.map((collection) => (
        <li key={collection.slug} className="flex items-center justify-between gap-2 text-sm">
          <span>{collection.labels.plural}</span>
          <Button
            size="sm"
            variant="secondary"
            aria-label={t("menus.addNamed", { name: collection.labels.plural })}
            onClick={() =>
              onAdd({
                label: "",
                title: collection.labels.plural,
                target: { kind: "archive", collection: collection.slug },
              })
            }
          >
            {t("menus.addButton")}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function AddUrl({ onAdd, t }: AddProps) {
  const issueText = useIssueText();
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [errors, setErrors] = useState<{ label?: string; url?: string }>({});
  const id = useId();

  function add() {
    const next: { label?: string; url?: string } = {};
    if (label.trim() === "") next.label = issueText({ code: "required", message: "" });
    const parsed = MenuUrlSchema.safeParse(url);
    if (!parsed.success) {
      next.url = issueText(
        url.trim() === ""
          ? { code: "required", message: "" }
          : url.trim().length > MENU_LIMITS.url
            ? {
                code: "too_big",
                message: "",
                params: { origin: "string", maximum: MENU_LIMITS.url },
              }
            : { code: "invalid_link", message: "" },
      );
    }
    setErrors(next);
    if (next.label !== undefined || !parsed.success) return;
    onAdd({ label: label.trim(), title: null, target: { kind: "url", url: parsed.data } });
    setLabel("");
    setUrl("");
  }

  return (
    <div className="flex flex-wrap items-start gap-3">
      <div className="flex min-w-48 flex-1 flex-col gap-1">
        <Label htmlFor={`${id}-label`}>{t("menus.label")}</Label>
        <Input
          id={`${id}-label`}
          value={label}
          maxLength={MENU_LIMITS.label}
          aria-invalid={errors.label !== undefined}
          aria-describedby={`${id}-label-hint`}
          onChange={(e) => setLabel(e.target.value)}
        />
        <p id={`${id}-label-hint`} className="text-xs text-muted-foreground">
          {errors.label ?? t("menus.maxCharacters", { count: MENU_LIMITS.label })}
        </p>
      </div>
      <div className="flex min-w-48 flex-1 flex-col gap-1">
        <Label htmlFor={`${id}-url`}>{t("menus.url")}</Label>
        <Input
          id={`${id}-url`}
          value={url}
          maxLength={MENU_LIMITS.url}
          placeholder="https://"
          aria-invalid={errors.url !== undefined}
          aria-describedby={`${id}-url-hint`}
          onChange={(e) => setUrl(e.target.value)}
        />
        <p id={`${id}-url-hint`} className="text-xs text-muted-foreground">
          {errors.url ?? t("menus.urlHint", { count: MENU_LIMITS.url })}
        </p>
      </div>
      <Button variant="secondary" className="mt-6" onClick={add}>
        {t("menus.addButton")}
      </Button>
    </div>
  );
}

/** Which menu fills each location the active theme declares. */
function Locations() {
  const t = useTranslate(coreMessages);
  const locale = useLocale();
  const queryClient = useQueryClient();
  const issueText = useIssueText();
  const { data } = useSuspenseQuery(menuLocationsQuery);
  const { data: menus } = useSuspenseQuery(menusQuery);
  const assigned = (location: string) =>
    data.assignments.find((a) => a.location === location)?.menuId ?? "";
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const id = useId();
  const declared = new Set(data.declared.map(({ name }) => name));
  const kept = data.assignments.filter(({ location }) => !declared.has(location)).length;
  const value = (location: string) => choices[location] ?? assigned(location);
  const changed = data.declared.some(({ name }) => value(name) !== assigned(name));

  async function save() {
    setBusy(true);
    setStatus(null);
    setErrors([]);
    try {
      const assignments = Object.fromEntries(
        data.declared
          .filter(({ name }) => value(name) !== assigned(name))
          .map(({ name }) => [name, value(name) === "" ? null : value(name)]),
      );
      const result = await cms.request(api.menuLocations.update, { body: { assignments } });
      queryClient.setQueryData(menuLocationsQuery.queryKey, result);
      setChoices({});
      setStatus(t("menus.locationsSaved"));
      await queryClient.invalidateQueries({ queryKey: ["menus"] });
    } catch (error) {
      const { fields, form } = fieldErrors(error);
      setErrors([...Object.values(fields).flat(), ...form].map(issueText));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="flex flex-col gap-3 border-t border-border pt-6"
    >
      <h2 id={`${id}-heading`} className="text-lg font-semibold">
        {t("menus.locations")}
      </h2>
      {data.declared.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("menus.noLocations")}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t("menus.locationsHelp")}</p>
          {data.declared.map((location) => (
            <div key={location.name} className="flex flex-col gap-1">
              <Label htmlFor={`${id}-${location.name}`}>{themeLabel(location, locale)}</Label>
              <select
                id={`${id}-${location.name}`}
                className="h-9 max-w-sm rounded-md border border-border bg-surface px-3 text-sm"
                value={value(location.name)}
                onChange={(e) => {
                  setChoices({ ...choices, [location.name]: e.target.value });
                  setStatus(null);
                }}
              >
                <option value="">{t("menus.noMenu")}</option>
                {menus.menus.map((menu) => (
                  <option key={menu.id} value={menu.id}>
                    {menu.name}
                  </option>
                ))}
              </select>
            </div>
          ))}
          {errors.length > 0 && (
            <div role="alert" className="text-sm text-danger">
              {errors.map((text) => (
                <p key={text}>{text}</p>
              ))}
            </div>
          )}
          {status !== null && (
            <p role="status" className="text-sm">
              {status}
            </p>
          )}
          <div>
            <Button variant="secondary" disabled={busy || !changed} onClick={() => void save()}>
              {t("menus.saveLocations")}
            </Button>
          </div>
        </>
      )}
      {kept > 0 && (
        <p className="text-sm text-muted-foreground">{t("menus.keptLocations", { count: kept })}</p>
      )}
    </section>
  );
}
