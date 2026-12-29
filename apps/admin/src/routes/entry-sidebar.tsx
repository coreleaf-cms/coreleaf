import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  themeLabel,
  useLocale,
  useTranslate,
} from "@coreleaf/admin-ui";
import { type Collection, resolveSlugSource, routePatternOf, slugify } from "@coreleaf/schema";
import {
  ApiError,
  api,
  type EntryResponse,
  PREVIEW_FORM_FIELD,
  type RouteChangesDetails,
  RouteChangesDetailsSchema,
} from "@coreleaf/sdk";
import { useSelector } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useRef, useState, useSyncExternalStore } from "react";
import { cms } from "../client.ts";
import { SourceChoice, termSource } from "../form/choices.tsx";
import { entryLabel } from "../form/entry-label.ts";
import { plannedPath, withSlug } from "../form/entry-url.ts";
import { buildTree, parentChoices } from "../form/tree.ts";
import type { GeneratedForm } from "../form/use-generated-form.ts";
import { useIssueText } from "../issues.ts";
import { coreMessages } from "../messages.ts";
import { entriesTreeQuery, namedTemplatesQuery, siteQuery } from "../queries.ts";
import { SlugInput } from "./form-screen.tsx";

/** A box of the side column, named by its heading. */
export function Panel({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 shadow-sm"
    >
      <h2 id={id} className="text-sm font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** The tab every preview opens in: a second click reuses it (ADR 0027). */
export const PREVIEW_TAB = "cms-preview";

/**
 * "Preview": submits the form's current values to the preview endpoint in a
 * named tab, a same-origin POST with the session (ADR 0027). Disabled until
 * the entry is saved once; absent for collections without public pages.
 */
export function PreviewButton({
  definition,
  form,
  current,
  slug,
  template,
}: {
  definition: Collection;
  form: GeneratedForm;
  current: EntryResponse | null;
  slug: string;
  template: string | null;
}) {
  const t = useTranslate(coreMessages);
  const locale = useLocale();
  const field = useRef<HTMLInputElement>(null);
  const submitter = useRef<HTMLFormElement>(null);
  const noteId = useId();
  if (routePatternOf(definition) === null) return null;
  if (current === null) {
    return (
      <div className="flex flex-col gap-1">
        <Button type="button" variant="secondary" disabled aria-describedby={noteId}>
          {t("entry.preview")}
        </Button>
        <p id={noteId} className="text-sm text-muted-foreground">
          {t("entry.previewAfterSave")}
        </p>
      </div>
    );
  }
  const action = api.preview.entry.path
    .replace(":collection", encodeURIComponent(definition.slug))
    .replace(":id", encodeURIComponent(current.id));
  function open() {
    if (field.current === null || submitter.current === null) return;
    const typed = slug.trim();
    field.current.value = JSON.stringify({
      values: form.values(),
      ...(typed !== "" && { slug: typed }),
      template,
      language: locale,
    });
    submitter.current.submit();
  }
  return (
    <form ref={submitter} method="post" action={action} target={PREVIEW_TAB}>
      <input ref={field} type="hidden" name={PREVIEW_FORM_FIELD} />
      <Button type="button" variant="secondary" className="w-full" onClick={open}>
        {t("entry.preview")}
      </Button>
    </form>
  );
}

/**
 * The entry's full address, made from its title until it is saved, and the
 * slug behind "Edit". Served addresses are links; the others say where the
 * entry will be published (ADR 0016).
 */
export function EntryUrl({
  definition,
  form,
  current,
  slug,
  onSlugChange,
  parentPath,
}: {
  definition: Collection;
  form: GeneratedForm;
  current: EntryResponse | null;
  slug: string;
  onSlugChange(slug: string): void;
  /** The parent's path, for a new page. */
  parentPath: string | null;
}) {
  const t = useTranslate(coreMessages);
  const site = useQuery(siteQuery).data;
  const source = resolveSlugSource(definition);
  const title = useSelector(form.form.store, (state) =>
    source === null ? null : (state.values as Record<string, unknown>)[source],
  );
  const slugIssues = useSyncExternalStore(form.errors.subscribe, () => form.errors.field("slug"));
  const [editing, setEditing] = useState(false);
  const pattern = routePatternOf(definition);

  const typed = slug.trim();
  let path: string | null = null;
  let live = false;
  if (current?.route != null && (typed === "" || typed === current.slug)) {
    path = current.route.path;
    live = current.route.live;
  } else if (current?.route != null) {
    path = withSlug(current.route.path, current.slug, slugify(typed));
  } else if (pattern !== null) {
    const next =
      typed !== "" ? slugify(typed) : slugify(typeof title === "string" ? title : "") || "…";
    path = plannedPath(pattern, {
      id: current?.id ?? "…",
      slug: next,
      date: new Date(current?.publishedAt ?? Date.now()),
      parentPath,
    });
  }
  const url = path === null ? null : `${site?.url ?? ""}${path}`;

  return (
    <Panel title={t("entry.url")}>
      {url === null ? (
        <p className="text-sm text-muted-foreground">{t("entry.urlNone")}</p>
      ) : live ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="break-all text-sm text-link underline underline-offset-2"
        >
          {url}
        </a>
      ) : (
        <p className="break-all text-sm text-muted-foreground">{t("entry.urlPlanned", { url })}</p>
      )}
      {editing || slugIssues.length > 0 ? (
        <SlugInput form={form} value={slug} onChange={onSlugChange} />
      ) : (
        <div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label={t("entry.editSlugLabel")}
            onClick={() => setEditing(true)}
          >
            {t("entry.editSlug")}
          </Button>
        </div>
      )}
    </Panel>
  );
}

/**
 * The parent of an entry of a hierarchical collection (pages). A new entry
 * is created under it; an existing one moves at once, asking first when
 * published addresses change, like the tree.
 */
export function ParentChoice({
  definition,
  current,
  value,
  onChange,
  onMoved,
  disabled,
}: {
  definition: Collection;
  current: EntryResponse | null;
  /** The parent of a new entry. */
  value: string | null;
  onChange(parent: string | null): void;
  onMoved(entry: EntryResponse): void;
  disabled: boolean;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const queryClient = useQueryClient();
  const tree = useQuery(entriesTreeQuery(definition.slug));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<{
    parent: string | null;
    details: RouteChangesDetails;
  } | null>(null);
  const roots = buildTree(tree.data ?? []);
  const choices = parentChoices(roots, current?.id ?? "");
  const selected = current === null ? value : current.parent;

  async function move(parent: string | null, confirm = false) {
    if (current === null) return;
    setBusy(true);
    setError(null);
    try {
      const moved = await cms.request(api.entries.move, {
        params: { collection: definition.slug, id: current.id },
        query: confirm ? { confirm: "true" } : {},
        body: { parentId: parent, expectedVersion: current.version },
      });
      setConfirming(null);
      onMoved(moved);
    } catch (failure) {
      const details =
        failure instanceof ApiError && failure.code === "migration_needs_confirmation"
          ? RouteChangesDetailsSchema.safeParse(failure.details)
          : null;
      if (details?.success === true) setConfirming({ parent, details: details.data });
      else {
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
      await queryClient.invalidateQueries({ queryKey: ["entries", definition.slug] });
      setBusy(false);
    }
  }

  return (
    <Panel title={t("tree.parent")}>
      <label htmlFor={id} className="sr-only">
        {t("tree.parent")}
      </label>
      <select
        id={id}
        className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm"
        value={selected ?? ""}
        disabled={disabled || busy}
        onChange={(e) => {
          const parent = e.target.value === "" ? null : e.target.value;
          if (current === null) onChange(parent);
          else void move(parent);
        }}
      >
        <option value="">{t("tree.topLevel")}</option>
        {selected !== null && !choices.some(({ entry }) => entry.id === selected) && (
          <option value={selected}>{t("form.loading")}</option>
        )}
        {choices.map(({ entry, depth }) => (
          <option key={entry.id} value={entry.id}>
            {`${"— ".repeat(depth)}${entryLabel(definition, entry)}`}
          </option>
        ))}
      </select>
      {error !== null && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        {confirming !== null && (
          <DialogContent>
            <DialogTitle>{t("tree.confirmTitle")}</DialogTitle>
            <DialogDescription>
              {t("tree.confirmDescription", { count: confirming.details.routes.changed })}
            </DialogDescription>
            <DialogFooter>
              <Button variant="secondary" onClick={() => setConfirming(null)}>
                {t("entry.cancel")}
              </Button>
              <Button disabled={busy} onClick={() => void move(confirming.parent, true)}>
                {t("tree.confirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </Panel>
  );
}

/** Existing terms of each taxonomy of the collection; creating terms is task 8. */
export function TermsChoice({
  taxonomies,
  value,
  onChange,
}: {
  taxonomies: readonly string[];
  value: Readonly<Record<string, readonly string[]>>;
  onChange(taxonomy: string, ids: string[]): void;
}) {
  return (
    <>
      {taxonomies.map((taxonomy) => (
        <TaxonomyTerms
          key={taxonomy}
          taxonomy={taxonomy}
          value={value[taxonomy] ?? []}
          onChange={(ids) => onChange(taxonomy, ids)}
        />
      ))}
    </>
  );
}

function TaxonomyTerms({
  taxonomy,
  value,
  onChange,
}: {
  taxonomy: string;
  value: readonly string[];
  onChange(ids: string[]): void;
}) {
  const id = useId();
  const definition = useQuery({
    queryKey: ["definitions", "taxonomies", taxonomy],
    queryFn: async () =>
      (await cms.request(api.schema.taxonomies.get, { params: { slug: taxonomy } })).definition,
    staleTime: 60_000,
  });
  const label = definition.data?.labels.plural ?? taxonomy;
  return (
    <Panel title={label}>
      <SourceChoice
        id={id}
        label={label}
        value={[...value]}
        multiple
        invalid={false}
        onChange={(next) =>
          onChange(
            Array.isArray(next) ? next.filter((v): v is string => typeof v === "string") : [],
          )
        }
        onBlur={() => {}}
        source={termSource(taxonomy)}
      />
    </Panel>
  );
}

/**
 * The entry's named template (ADR 0027): shown when the active theme offers
 * some for the collection, or when the entry kept one, so it can be seen and
 * let go. A kept one the theme no longer offers stays selectable as it is.
 */
export function TemplateChoice({
  form,
  collection,
  value,
  onChange,
  disabled,
}: {
  form: GeneratedForm;
  collection: string;
  value: string | null;
  onChange(template: string | null): void;
  disabled: boolean;
}) {
  const t = useTranslate(coreMessages);
  const issueText = useIssueText();
  const locale = useLocale();
  const id = useId();
  const offered = useQuery(namedTemplatesQuery(collection)).data?.items;
  const issues = useSyncExternalStore(form.errors.subscribe, () => form.errors.field("template"));
  if (offered === undefined || (offered.length === 0 && value === null)) return null;
  const notOffered = value !== null && !offered.some(({ name }) => name === value);
  return (
    <Panel title={t("entry.template")}>
      <label htmlFor={id} className="sr-only">
        {t("entry.template")}
      </label>
      <select
        id={id}
        className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm"
        value={value ?? ""}
        disabled={disabled}
        aria-describedby={notOffered || issues.length > 0 ? `${id}-notes` : undefined}
        {...(issues.length > 0 && { "aria-invalid": true })}
        onChange={(e) => {
          onChange(e.target.value === "" ? null : e.target.value);
          form.errors.clear("template");
        }}
      >
        <option value="">{t("entry.templateDefault")}</option>
        {offered.map((template) => (
          <option key={template.name} value={template.name}>
            {themeLabel(template, locale)}
          </option>
        ))}
        {notOffered && <option value={value}>{t("entry.templateKept", { name: value })}</option>}
      </select>
      {(notOffered || issues.length > 0) && (
        <div id={`${id}-notes`} className="flex flex-col gap-1">
          {notOffered && <p className="text-sm text-warning">{t("entry.templateNotOffered")}</p>}
          {issues.map((issue) => (
            <p key={issue.code} className="text-sm text-danger">
              {issueText(issue)}
            </p>
          ))}
        </div>
      )}
    </Panel>
  );
}
