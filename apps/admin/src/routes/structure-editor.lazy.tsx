import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Input,
  Label,
  useTranslate,
} from "@coreleaf/admin-ui";
import {
  CollectionSchema,
  defaultRoutePattern,
  SingletonSchema,
  TaxonomySchema,
} from "@coreleaf/schema";
import {
  ApiError,
  type DefinitionInUseDetails,
  DefinitionInUseDetailsSchema,
  MigrationDryRunSchema,
  TaxonomyDryRunSchema,
} from "@coreleaf/sdk";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createLazyRoute, getRouteApi, Link, notFound, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { coreMessages } from "../messages.ts";
import {
  collectionsQuery,
  type DefinitionKind,
  describedDefinitionQuery,
  isDefinitionKind,
  taxonomiesQuery,
} from "../queries.ts";
import { definitionMessages } from "../settings/definition-messages.ts";
import {
  buildFields,
  declaredChanges,
  draftFields,
  type FieldDraft,
  slugFromLabel,
  withRemovedOptionTarget,
} from "../structure/draft.ts";
import { type Choices, FieldList, type Issue } from "../structure/field-editor.tsx";
import {
  blocked,
  migrationLines,
  needsConfirmation,
  type PlanLine,
  taxonomyLines,
  type UndecidedOption,
  undecidedOptions,
} from "../structure/plan-lines.ts";
import { createDefinition, removeDefinition, updateDefinition } from "../structure/requests.ts";
import { LeaveGuard } from "./form-screen.tsx";

const editRoute = getRouteApi("/session/structure/$kind/$slug");
const newRoute = getRouteApi("/session/structure/$kind/new");

const SELECT = "h-9 rounded-md border border-border bg-surface px-3 text-sm";
const CHECK = "flex items-center gap-2 text-sm";

type Definition = Record<string, unknown>;

const SCHEMAS = {
  collections: CollectionSchema,
  singletons: SingletonSchema,
  taxonomies: TaxonomySchema,
} as const;

const TEMPLATES: Record<DefinitionKind, Definition> = {
  collections: { slug: "", labels: { singular: "", plural: "" }, fields: [] },
  singletons: { slug: "", label: "", fields: [] },
  taxonomies: { slug: "", labels: { singular: "", plural: "" } },
};

/** JSON with sorted keys: two definitions that parse alike compare alike. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : v,
  );
}

/** The definition as the server will store it, when it is valid. */
function normalized(kind: DefinitionKind, definition: Definition): string | null {
  const parsed = SCHEMAS[kind].safeParse(definition);
  return parsed.success ? stable(parsed.data) : null;
}

const nameOf = (kind: DefinitionKind, definition: Definition): string => {
  if (kind === "singletons") return String(definition["label"] ?? "");
  const labels = definition["labels"] as { plural?: string } | undefined;
  return labels?.plural ?? "";
};

/** The issues of an API error, under the definition: `["body", "definition", …]` → `[…]`. */
function apiIssues(error: ApiError): Issue[] {
  return error.issues.map((issue) => {
    const path = [...issue.path];
    if (path[0] === "body") path.shift();
    if (path[0] === "definition") path.shift();
    return { path, message: issue.message };
  });
}

interface Plan {
  hash: string;
  lines: PlanLine[];
  undecided: UndecidedOption[];
  unchanged: boolean;
  /** The server asked for confirmation: asked even if no line says why. */
  confirm?: boolean;
}

function planOf(kind: DefinitionKind, value: unknown, removing: boolean): Plan | null {
  if (kind === "taxonomies") {
    const parsed = TaxonomyDryRunSchema.safeParse(value);
    if (!parsed.success) return null;
    return {
      hash: parsed.data.planHash,
      lines: parsed.data.status === "unchanged" ? [] : taxonomyLines(parsed.data, removing),
      undecided: [],
      unchanged: parsed.data.status === "unchanged",
    };
  }
  const parsed = MigrationDryRunSchema.safeParse(value);
  if (!parsed.success) return null;
  return {
    hash: parsed.data.planHash,
    lines: [],
    undecided: undecidedOptions(parsed.data),
    unchanged: parsed.data.status === "unchanged",
  };
}

function useChoices(): Choices {
  const collections = useSuspenseQuery(collectionsQuery).data.items;
  const taxonomies = useSuspenseQuery(taxonomiesQuery).data.items;
  return {
    collections: collections.map(({ definition }) => ({
      slug: definition.slug,
      name: definition.labels.plural,
    })),
    taxonomies: taxonomies.map(({ definition }) => ({
      slug: definition.slug,
      name: definition.labels.plural,
    })),
  };
}

function NewDefinition() {
  const { kind } = newRoute.useParams();
  if (!isDefinitionKind(kind)) throw notFound();
  return <DefinitionEditor kind={kind} initial={TEMPLATES[kind]} source={null} />;
}

function EditDefinition() {
  const { kind, slug } = editRoute.useParams();
  if (!isDefinitionKind(kind)) throw notFound();
  return <StoredDefinition kind={kind} slug={slug} />;
}

function StoredDefinition({ kind, slug }: { kind: DefinitionKind; slug: string }) {
  const { definition, source, owner } = useSuspenseQuery(describedDefinitionQuery(kind, slug)).data;
  const [applied, setApplied] = useState(false);
  // A new version of the definition starts a new edit.
  return (
    <DefinitionEditor
      key={stable(definition)}
      kind={kind}
      initial={definition}
      source={source}
      owner={owner}
      applied={applied}
      onApplied={() => setApplied(true)}
    />
  );
}

/**
 * Creates or changes a definition (phase 2 task 9): every change is reviewed
 * as a dry run and applied as that exact plan (D1, D6). Definitions from code
 * and from plugins are shown read-only.
 */
function DefinitionEditor({
  kind,
  initial,
  source,
  owner = null,
  applied = false,
  onApplied,
}: {
  kind: DefinitionKind;
  initial: Definition;
  /** `null` for a new definition. */
  source: "code" | "runtime" | "plugin" | null;
  /** The plugin it belongs to, when `source` is `plugin`. */
  owner?: string | null;
  applied?: boolean;
  onApplied?: () => void;
}) {
  const t = useTranslate(coreMessages);
  const translate = t as unknown as (key: string, values?: Record<string, unknown>) => string;
  const id = useId();
  const choices = useChoices();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isNew = source === null;
  const readOnly = source === "code" || source === "plugin";
  const td = useTranslate(definitionMessages);
  const { fields: initialFields, ...initialBase } = initial as Definition & { fields?: [] };
  const [base, setBase] = useState<Definition>(initialBase);
  const [drafts, setDrafts] = useState<FieldDraft[]>(() => draftFields(initialFields ?? []));
  const [slugEdited, setSlugEdited] = useState(!isNew);
  const [showIssues, setShowIssues] = useState(false);
  const [serverIssues, setServerIssues] = useState<Issue[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(applied ? t("structure.applied") : null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const hasFields = kind !== "taxonomies";
  const definition: Definition = { ...base, ...(hasFields && { fields: buildFields(drafts) }) };
  const declared = declaredChanges(drafts);
  const original = useMemo(() => normalized(kind, initial), [kind, initial]);
  const current = normalized(kind, definition);
  const changed =
    isNew ||
    current === null ||
    current !== original ||
    declared.renames.length > 0 ||
    declared.optionChanges.length > 0;
  const dirty =
    !readOnly && !saved && changed && (!isNew || current !== normalized(kind, TEMPLATES[kind]));

  const parsed = SCHEMAS[kind].safeParse(definition);
  const clientIssues: Issue[] = parsed.success
    ? []
    : parsed.error.issues.map((issue) => ({
        path: issue.path.map((p) => (typeof p === "symbol" ? String(p) : p)),
        message: issue.message,
      }));
  const issues = showIssues ? [...clientIssues, ...serverIssues] : serverIssues;
  const issueAt = (...path: (string | number)[]) =>
    issues.find((issue) => issue.path.join(".") === path.join("."))?.message;

  /** Any edit invalidates the reviewed plan. */
  const edit =
    <T,>(apply: (value: T) => void) =>
    (value: T) => {
      apply(value);
      setPlan(null);
      setConfirmed(false);
      setServerIssues([]);
      setNotice(null);
    };
  const setIn = edit((change: { path: string[]; value: unknown }) => {
    setBase((previous) => {
      const next: Definition = structuredClone(previous);
      let target = next;
      for (const key of change.path.slice(0, -1)) {
        const child = target[key];
        target[key] =
          child !== null && typeof child === "object" ? { ...(child as Definition) } : {};
        target = target[key] as Definition;
      }
      const last = change.path[change.path.length - 1] ?? "";
      if (change.value === undefined) delete target[last];
      else target[last] = change.value;
      return next;
    });
  });
  const setFields = edit(setDrafts);

  /** The name that a new definition's slug follows until it is written by hand. */
  const setName = (path: string[], value: string, follows: boolean) => {
    setIn({ path, value });
    if (isNew && follows && !slugEdited) setIn({ path: ["slug"], value: slugFromLabel(value) });
  };

  const slug = String(definition["slug"] ?? "");

  function settlePlan(value: unknown, confirm = false) {
    const next = planOf(kind, value, false);
    if (next === null) return false;
    next.confirm = confirm;
    if (kind !== "taxonomies") {
      const raw = MigrationDryRunSchema.parse(value);
      next.lines = next.unchanged ? [] : migrationLines(raw, declared.renames);
    }
    setPlan(next);
    setConfirmed(false);
    return true;
  }

  function failed(failure: unknown) {
    if (failure instanceof ApiError) {
      if (failure.code === "migration_not_applicable" && settlePlan(failure.details)) return;
      if (failure.code === "migration_needs_confirmation" && settlePlan(failure.details, true)) {
        return;
      }
      if (failure.code === "plan_changed" && settlePlan(failure.details)) {
        setNotice(t("structure.planChanged"));
        return;
      }
      if (failure.issues.length > 0) {
        setServerIssues(apiIssues(failure));
        setError(t("structure.invalid"));
        return;
      }
      setError(failure.message);
      return;
    }
    setError(failure instanceof Error ? failure.message : String(failure));
  }

  async function review() {
    setShowIssues(true);
    setError(null);
    setNotice(null);
    if (!parsed.success) {
      setError(t("structure.invalid"));
      return;
    }
    setBusy(true);
    try {
      const result = isNew
        ? await createDefinition(kind, definition, { dryRun: "true" })
        : await updateDefinition(kind, slug, { definition, ...declared }, { dryRun: "true" });
      settlePlan({ ...(result.result as object), planHash: result.planHash });
    } catch (failure) {
      failed(failure);
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (plan === null) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const query = { expectedPlanHash: plan.hash };
      if (isNew) {
        await createDefinition(kind, definition, query);
      } else {
        await updateDefinition(
          kind,
          slug,
          {
            definition,
            ...declared,
            ...((plan.confirm === true || needsConfirmation(plan.lines)) && { confirm: confirmed }),
          },
          query,
        );
      }
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["definitions"] });
      await queryClient.invalidateQueries({ queryKey: ["choices"] });
      await queryClient.invalidateQueries({ queryKey: ["entries"] });
      if (isNew) {
        await navigate({ to: "/structure/$kind/$slug", params: { kind, slug } });
      } else {
        onApplied?.();
      }
    } catch (failure) {
      failed(failure);
    } finally {
      setBusy(false);
    }
  }

  const chooseTarget = (option: UndecidedOption, to: string | null) => {
    const path = option.field.split(".");
    const visit = (list: FieldDraft[], depth: number): FieldDraft[] =>
      list.map((draft) => {
        if (draft.field.name !== path[depth]) return draft;
        if (depth === path.length - 1) return withRemovedOptionTarget(draft, option.value, to);
        return { ...draft, subfields: visit(draft.subfields, depth + 1) };
      });
    setFields(visit(drafts, 0));
  };
  const optionsOf = (field: string): { value: string; label: string }[] => {
    const path = field.split(".");
    let list = drafts;
    let found: FieldDraft | undefined;
    for (const name of path) {
      found = list.find((d) => d.field.name === name);
      list = found?.subfields ?? [];
    }
    return found?.options.map(({ value, label }) => ({ value, label })) ?? [];
  };

  const supports = (base["supports"] ?? {}) as {
    revisions?: boolean;
    drafts?: boolean;
    hierarchical?: boolean;
    sortable?: boolean;
    taxonomies?: string[];
  };
  const routing = base["routing"] as { pattern: string } | false | undefined;
  const textFields = drafts.filter((d) => d.field.type === "text");
  const title = isNew ? t(`structure.new.${kind}`) : nameOf(kind, initial) || slug;
  const noChanges = !isNew && !changed;
  const field = (label: string, input: ReactNode, path: string[], help?: string) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${path.join("-")}`}>{label}</Label>
      {input}
      {help !== undefined && <p className="text-xs text-muted-foreground">{help}</p>}
      {issueAt(...path) !== undefined && <p className="text-sm text-danger">{issueAt(...path)}</p>}
    </div>
  );
  const text = (path: string[], value: unknown, onChange: (value: string) => void, extra = {}) => (
    <Input
      id={`${id}-${path.join("-")}`}
      value={typeof value === "string" ? value : ""}
      onChange={(e) => onChange(e.target.value)}
      {...(issueAt(...path) !== undefined && { "aria-invalid": true as const })}
      {...extra}
    />
  );
  const labels = (base["labels"] ?? {}) as { singular?: string; plural?: string };

  return (
    <section className="flex max-w-4xl flex-col gap-6">
      <LeaveGuard dirty={dirty} />
      <div className="flex flex-col gap-1">
        <Link
          to="/structure"
          className="text-sm text-muted-foreground underline-offset-2 hover:underline"
        >
          ← {t("structure.back")}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">{title}</h1>
          {source === "runtime" && (
            <Button type="button" variant="danger" size="sm" onClick={() => setDeleting(true)}>
              {t("structure.delete")}
            </Button>
          )}
        </div>
        {readOnly && (
          <p className="text-sm text-muted-foreground">
            {source === "plugin"
              ? td("structure.pluginNotice", { plugin: owner ?? "" })
              : t("structure.codeNotice")}
          </p>
        )}
      </div>

      <form
        aria-label={title}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void review();
        }}
        className="flex flex-col gap-6"
      >
        <fieldset disabled={readOnly} className="flex flex-col gap-6">
          <section className="flex flex-col gap-3 rounded-md border border-border p-4">
            <h2 className="text-lg font-semibold">{t("structure.general")}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {kind === "singletons" ? (
                field(
                  t("structure.label"),
                  text(["label"], base["label"], (v) => setName(["label"], v, true)),
                  ["label"],
                )
              ) : (
                <>
                  {field(
                    t("structure.singular"),
                    text(["labels", "singular"], labels.singular, (v) =>
                      setName(["labels", "singular"], v, false),
                    ),
                    ["labels", "singular"],
                  )}
                  {field(
                    t("structure.plural"),
                    text(["labels", "plural"], labels.plural, (v) =>
                      setName(["labels", "plural"], v, true),
                    ),
                    ["labels", "plural"],
                  )}
                </>
              )}
              {field(
                t("structure.slug"),
                text(
                  ["slug"],
                  base["slug"],
                  (v) => {
                    setSlugEdited(true);
                    setIn({ path: ["slug"], value: v });
                  },
                  { readOnly: !isNew, className: "font-mono" },
                ),
                ["slug"],
                t("structure.slugHelp"),
              )}
              {kind !== "collections" &&
                field(
                  t("structure.description"),
                  text(["description"], base["description"], (v) =>
                    setIn({ path: ["description"], value: v === "" ? undefined : v }),
                  ),
                  ["description"],
                )}
            </div>
            {kind === "taxonomies" && (
              <label className={CHECK}>
                <input
                  type="checkbox"
                  checked={base["hierarchical"] === true}
                  onChange={(e) => setIn({ path: ["hierarchical"], value: e.target.checked })}
                />
                {t("structure.hierarchicalTerms")}
              </label>
            )}
          </section>

          {kind === "collections" && (
            <section className="flex flex-col gap-4 rounded-md border border-border p-4">
              {field(
                t("structure.slugSource"),
                <select
                  id={`${id}-slugSource`}
                  className={SELECT}
                  value={typeof base["slugSource"] === "string" ? base["slugSource"] : ""}
                  onChange={(e) =>
                    setIn({
                      path: ["slugSource"],
                      value: e.target.value === "" ? undefined : e.target.value,
                    })
                  }
                >
                  <option value="">{t("structure.slugSourceNone")}</option>
                  {textFields.map((d) => (
                    <option key={d.key} value={d.field.name}>
                      {d.field.label || d.field.name}
                    </option>
                  ))}
                </select>,
                ["slugSource"],
                t("structure.slugSourceHelp"),
              )}
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">{t("structure.routing")}</legend>
                {(
                  [
                    [
                      "default",
                      t("structure.routingDefault", { pattern: defaultRoutePattern(slug || "…") }),
                    ],
                    ["custom", t("structure.routingCustom")],
                    ["none", t("structure.routingNone")],
                  ] as const
                ).map(([value, label]) => (
                  <label key={value} className={CHECK}>
                    <input
                      type="radio"
                      name={`${id}-routing`}
                      checked={
                        value === "none"
                          ? routing === false
                          : value === "custom"
                            ? routing !== undefined && routing !== false
                            : routing === undefined
                      }
                      onChange={() =>
                        setIn({
                          path: ["routing"],
                          value:
                            value === "none"
                              ? false
                              : value === "custom"
                                ? { pattern: defaultRoutePattern(slug || "items") }
                                : undefined,
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
                {routing !== undefined &&
                  routing !== false &&
                  field(
                    t("structure.pattern"),
                    text(
                      ["routing", "pattern"],
                      routing.pattern,
                      (v) => setIn({ path: ["routing", "pattern"], value: v }),
                      { className: "font-mono" },
                    ),
                    ["routing", "pattern"],
                    t("structure.patternHelp"),
                  )}
              </fieldset>
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">{t("structure.supports")}</legend>
                {(
                  [
                    ["revisions", "structure.revisions", true],
                    ["drafts", "structure.drafts", true],
                    ["hierarchical", "structure.hierarchicalEntries", false],
                    ["sortable", "structure.sortable", false],
                  ] as const
                ).map(([key, message, fallback]) => (
                  <label key={key} className={CHECK}>
                    <input
                      type="checkbox"
                      checked={supports[key] ?? fallback}
                      onChange={(e) => setIn({ path: ["supports", key], value: e.target.checked })}
                    />
                    {t(message)}
                  </label>
                ))}
                {choices.taxonomies.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <span className="text-sm">{t("structure.supportedTaxonomies")}</span>
                    {choices.taxonomies.map((taxonomy) => {
                      const list = supports.taxonomies ?? [];
                      return (
                        <label key={taxonomy.slug} className={`${CHECK} pl-4`}>
                          <input
                            type="checkbox"
                            checked={list.includes(taxonomy.slug)}
                            onChange={(e) =>
                              setIn({
                                path: ["supports", "taxonomies"],
                                value: e.target.checked
                                  ? [...list, taxonomy.slug]
                                  : list.filter((s) => s !== taxonomy.slug),
                              })
                            }
                          />
                          {taxonomy.name}
                        </label>
                      );
                    })}
                  </div>
                )}
              </fieldset>
            </section>
          )}

          {hasFields && (
            <section className="flex flex-col gap-3 rounded-md border border-border p-4">
              <h2 className="text-lg font-semibold">{t("structure.fields")}</h2>
              <FieldList
                allowFilters={kind === "collections"}
                drafts={drafts}
                onChange={setFields}
                path={["fields"]}
                issues={issues}
                choices={choices}
              />
            </section>
          )}
        </fieldset>

        {!readOnly && (
          <div className="flex flex-col gap-3">
            {plan === null ? (
              <Button type="submit" className="self-start" disabled={busy || noChanges}>
                {noChanges
                  ? t("structure.noChanges")
                  : busy
                    ? t("structure.reviewing")
                    : t("structure.review")}
              </Button>
            ) : (
              <PlanPanel
                plan={plan}
                translate={translate}
                confirmed={confirmed}
                onConfirm={setConfirmed}
                busy={busy}
                onApply={() => void apply()}
                optionsOf={optionsOf}
                onTarget={chooseTarget}
              />
            )}
          </div>
        )}
        {notice !== null && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
        {error !== null && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>

      {deleting && !isNew && (
        <DeleteDefinition
          kind={kind}
          slug={slug}
          name={nameOf(kind, initial)}
          onClose={() => setDeleting(false)}
        />
      )}
    </section>
  );
}

/** The reviewed plan: what applying does, the choices it needs, and "Apply" (D6). */
function PlanPanel({
  plan,
  translate,
  confirmed,
  onConfirm,
  busy,
  onApply,
  optionsOf,
  onTarget,
}: {
  plan: Plan;
  translate: (key: string, values?: Record<string, unknown>) => string;
  confirmed: boolean;
  onConfirm(value: boolean): void;
  busy: boolean;
  onApply(): void;
  optionsOf(field: string): { value: string; label: string }[];
  onTarget(option: UndecidedOption, to: string | null): void;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const destructive = plan.confirm === true || needsConfirmation(plan.lines);
  const stuck = blocked(plan.lines);
  return (
    <section
      aria-label={t("structure.planTitle")}
      className="flex flex-col gap-3 rounded-md border border-border bg-surface p-4"
    >
      <h2 className="text-lg font-semibold">{t("structure.planTitle")}</h2>
      {plan.unchanged ? (
        <p className="text-sm">{t("structure.planUnchanged")}</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {plan.lines.map((line, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: the lines of one plan never move.
              key={index}
              className={
                line.tone === "destructive" || line.tone === "problem"
                  ? "text-danger"
                  : line.tone === "notice"
                    ? "text-warning"
                    : undefined
              }
            >
              {line.tone === "destructive" ? "⚠ " : line.tone === "problem" ? "✕ " : "• "}
              {translate(line.message, line.values)}
            </li>
          ))}
        </ul>
      )}
      {plan.undecided.map((option) => (
        <div key={`${option.field}:${option.value}`} className="flex flex-col gap-1">
          <Label htmlFor={`${id}-${option.field}-${option.value}`}>
            {t("structure.optionTarget", { from: option.value, field: option.field })}
          </Label>
          <select
            id={`${id}-${option.field}-${option.value}`}
            className={`${SELECT} max-w-xs`}
            defaultValue=""
            onChange={(e) => onTarget(option, e.target.value === "\u0000" ? null : e.target.value)}
          >
            <option value="" disabled>
              {t("structure.choose")}
            </option>
            {optionsOf(option.field).map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label || choice.value}
              </option>
            ))}
            <option value={"\u0000"}>{t("structure.optionEmpty")}</option>
          </select>
        </div>
      ))}
      {destructive && !stuck && (
        <label className={CHECK}>
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => onConfirm(e.target.checked)}
          />
          {t("structure.confirmLoss")}
        </label>
      )}
      <Button
        type="button"
        className="self-start"
        disabled={busy || plan.unchanged || stuck || (destructive && !confirmed)}
        onClick={onApply}
      >
        {plan.unchanged
          ? t("structure.noChanges")
          : busy
            ? t("structure.applying")
            : t("structure.apply")}
      </Button>
    </section>
  );
}

/** Deletes a runtime definition after its dry run, with its slug typed (D7). */
function DeleteDefinition({
  kind,
  slug,
  name,
  onClose,
}: {
  kind: DefinitionKind;
  slug: string;
  name: string;
  onClose(): void;
}) {
  const t = useTranslate(coreMessages);
  const translate = t as unknown as (key: string, values?: Record<string, unknown>) => string;
  const id = useId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [dependents, setDependents] = useState<DefinitionInUseDetails["dependents"] | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function settle(value: unknown) {
    if (kind === "taxonomies") {
      const parsed = TaxonomyDryRunSchema.safeParse(value);
      if (!parsed.success) return false;
      setPlan({
        hash: parsed.data.planHash,
        lines: taxonomyLines(parsed.data, true),
        undecided: [],
        unchanged: false,
      });
      return true;
    }
    const parsed = MigrationDryRunSchema.safeParse(value);
    if (!parsed.success) return false;
    // Removing drops every table: one line, with the rows of the main one.
    const rows =
      parsed.data.preview?.steps.find(
        (s) => s.step.op === "dropTable" && (s.step.field ?? "") === "",
      )?.rows ?? 0;
    setPlan({
      hash: parsed.data.planHash,
      lines: [{ message: "plan.dropAll", values: { count: rows }, tone: "destructive" }],
      undecided: [],
      unchanged: false,
    });
    return true;
  }

  function failed(failure: unknown) {
    if (failure instanceof ApiError) {
      const inUse =
        failure.code === "conflict"
          ? DefinitionInUseDetailsSchema.safeParse(failure.details)
          : null;
      if (inUse?.success === true) {
        setDependents(inUse.data.dependents);
        return;
      }
      if (
        (failure.code === "plan_changed" || failure.code === "migration_needs_confirmation") &&
        settle(failure.details)
      ) {
        if (failure.code === "plan_changed") setNotice(t("structure.planChanged"));
        return;
      }
    }
    setError(failure instanceof Error ? failure.message : String(failure));
  }

  // The dry run, once, when the dialog opens.
  // biome-ignore lint/correctness/useExhaustiveDependencies: settle and failed only set state.
  useEffect(() => {
    void removeDefinition(kind, slug, { dryRun: "true" })
      .then((result) => settle({ ...(result.result as object), planHash: result.planHash }))
      .catch(failed);
  }, [kind, slug]);

  async function remove() {
    if (plan === null) return;
    setBusy(true);
    setError(null);
    try {
      await removeDefinition(kind, slug, { confirm: "true", expectedPlanHash: plan.hash });
      await queryClient.invalidateQueries({ queryKey: ["definitions"] });
      await queryClient.invalidateQueries({ queryKey: ["choices"] });
      await navigate({ to: "/structure" });
    } catch (failure) {
      failed(failure);
    } finally {
      setBusy(false);
    }
  }

  const kindOf = (dependent: { kind: "collection" | "singleton" }) =>
    dependent.kind === "collection" ? "collections" : "singletons";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{t("structure.deleteTitle", { label: name || slug })}</DialogTitle>
        <DialogDescription>{t("structure.deleteHelp")}</DialogDescription>
        {dependents !== null ? (
          <div role="alert" className="flex flex-col gap-2 text-sm">
            <p>{t("structure.inUse")}</p>
            <ul className="list-disc pl-5">
              {dependents.map((dependent) => (
                <li key={`${dependent.kind}:${dependent.slug}:${dependent.field ?? ""}`}>
                  <Link
                    to="/structure/$kind/$slug"
                    params={{ kind: kindOf(dependent), slug: dependent.slug }}
                    className="underline underline-offset-2"
                  >
                    {dependent.field === null
                      ? t("structure.inUseSupports", { label: dependent.slug })
                      : t("structure.inUseField", {
                          label: dependent.slug,
                          field: dependent.field,
                        })}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            {plan !== null && (
              <ul className="flex flex-col gap-1 text-sm text-danger">
                {plan.lines.map((line) => (
                  <li key={line.message}>⚠ {translate(line.message, line.values)}</li>
                ))}
              </ul>
            )}
            <p className="text-sm text-muted-foreground">{t("structure.deleteSnapshot")}</p>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-slug`}>{t("structure.typeSlug", { slug })}</Label>
              <Input
                id={`${id}-slug`}
                className="font-mono"
                autoComplete="off"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
            </div>
          </>
        )}
        {notice !== null && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
        {error !== null && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t("entry.cancel")}
          </Button>
          {dependents === null && (
            <Button
              variant="danger"
              disabled={busy || plan === null || typed !== slug}
              onClick={() => void remove()}
            >
              {t("structure.delete")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const NewDefinitionRoute = createLazyRoute("/session/structure/$kind/new")({
  component: NewDefinition,
});
export const DefinitionRoute = createLazyRoute("/session/structure/$kind/$slug")({
  component: EditDefinition,
});
