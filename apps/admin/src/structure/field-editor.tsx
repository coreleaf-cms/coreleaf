import { Button, Input, Label, MoveButtons, useTranslate } from "@coreleaf/admin-ui";
import { useId, useState } from "react";
import { coreMessages } from "../messages.ts";
import {
  type FieldDraft,
  newField,
  newOption,
  type OptionDraft,
  withLabel,
  withName,
  withOptionLabel,
  withoutOption,
} from "./draft.ts";

export const FIELD_TYPES = [
  "text",
  "richText",
  "number",
  "boolean",
  "date",
  "select",
  "relation",
  "media",
  "term",
  "url",
  "email",
  "location",
  "group",
] as const;
/** A group's subfields: no rich text, no nested groups (D4). */
const SUBFIELD_TYPES = FIELD_TYPES.filter((type) => type !== "richText" && type !== "group");

const SELECT = "h-9 rounded-md border border-border bg-surface px-3 text-sm";
const CHECK = "flex items-center gap-2 text-sm";

export interface Choice {
  slug: string;
  name: string;
}

export interface Choices {
  collections: Choice[];
  taxonomies: Choice[];
}

export interface Issue {
  path: (string | number)[];
  message: string;
}

const startsWith = (path: Issue["path"], prefix: Issue["path"]) =>
  prefix.every((part, i) => path[i] === part);

/** The fields of a definition or of a group: ordered, added and removed. */
export function FieldList({
  drafts,
  onChange,
  nested = false,
  allowFilters = false,
  path,
  issues,
  choices,
}: {
  drafts: readonly FieldDraft[];
  onChange(drafts: FieldDraft[]): void;
  nested?: boolean;
  allowFilters?: boolean;
  /** Where these fields are in the definition, for its issues: `["fields"]`. */
  path: Issue["path"];
  issues: readonly Issue[];
  choices: Choices;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const types = nested ? SUBFIELD_TYPES : FIELD_TYPES;
  const [type, setType] = useState<string>("text");
  const replace = (index: number, draft: FieldDraft) =>
    onChange(drafts.map((d, i) => (i === index ? draft : d)));

  return (
    <div className="flex flex-col gap-3">
      {drafts.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("structure.noFields")}</p>
      )}
      <ol className="flex flex-col gap-3">
        {drafts.map((draft, index) => (
          <li key={draft.key}>
            <FieldCard
              draft={draft}
              onChange={(next) => replace(index, next)}
              onRemove={() => onChange(drafts.filter((_, i) => i !== index))}
              move={
                <MoveButtons
                  index={index}
                  count={drafts.length}
                  itemLabel={draft.field.label}
                  onMove={(from, to) => {
                    const next = [...drafts];
                    const [moved] = next.splice(from, 1);
                    if (moved !== undefined) next.splice(to, 0, moved);
                    onChange(next);
                  }}
                />
              }
              nested={nested}
              allowFilters={allowFilters}
              path={[...path, index]}
              issues={issues}
              choices={choices}
            />
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-type`}>{t("structure.newFieldType")}</Label>
          <select
            id={`${id}-type`}
            className={SELECT}
            value={type}
            onChange={(e) => setType(e.target.value)}
          >
            {types.map((option) => (
              <option key={option} value={option}>
                {t(`structure.type.${option}`)}
              </option>
            ))}
          </select>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => onChange([...drafts, newField(type)])}
        >
          {nested ? t("structure.addSubfield") : t("structure.addField")}
        </Button>
      </div>
    </div>
  );
}

/** Keeps a new type's own properties out: label, help, required and placement stay. */
function changeType(draft: FieldDraft, type: string): FieldDraft {
  const { name, label, description, required, admin } = draft.field as FieldDraft["field"] & {
    description?: string;
    required?: boolean;
    admin?: { placement?: string };
  };
  const placement = admin?.placement;
  return {
    ...draft,
    field: {
      name,
      label,
      type,
      ...(description !== undefined && { description }),
      ...(required === true && { required }),
      ...(placement !== undefined && { admin: { placement } }),
    },
    options: type === "select" ? (draft.options.length > 0 ? draft.options : [newOption("")]) : [],
    subfields:
      type === "group" ? (draft.subfields.length > 0 ? draft.subfields : [newField("text")]) : [],
  };
}

function FieldCard({
  draft,
  onChange,
  onRemove,
  move,
  nested,
  allowFilters,
  path,
  issues,
  choices,
}: {
  draft: FieldDraft;
  onChange(draft: FieldDraft): void;
  onRemove(): void;
  move: React.ReactNode;
  nested: boolean;
  allowFilters: boolean;
  path: Issue["path"];
  issues: readonly Issue[];
  choices: Choices;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  /** For keys built at run time: they are all in the messages. */
  const tr = t as unknown as (key: string) => string;
  const field = draft.field as FieldDraft["field"] & Record<string, unknown>;
  const admin = (field["admin"] ?? {}) as { placement?: string; multiline?: boolean };
  const label = field.label === "" ? t("structure.unnamed") : field.label;
  const own = issues.filter(
    (issue) => startsWith(issue.path, path) && issue.path[path.length] !== "fields",
  );
  const invalid = (key: string) =>
    own.some((issue) => issue.path[path.length] === key) ? { "aria-invalid": true as const } : {};

  /** Sets a property; `undefined` removes it. */
  const set = (key: string, value: unknown) => {
    const next: Record<string, unknown> = { ...draft.field };
    if (value === undefined) delete next[key];
    else next[key] = value;
    onChange({ ...draft, field: next as FieldDraft["field"] });
  };
  const setAdmin = (key: "placement" | "multiline", value: unknown) => {
    const next: Record<string, unknown> = { ...admin };
    if (value === undefined) delete next[key];
    else next[key] = value;
    set("admin", Object.keys(next).length === 0 ? undefined : next);
  };
  const number = (key: string) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${key}`}>{tr(`structure.${key}`)}</Label>
      <Input
        id={`${id}-${key}`}
        type="number"
        className="w-32"
        value={typeof field[key] === "number" ? String(field[key]) : ""}
        onChange={(e) => set(key, e.target.value === "" ? undefined : Number(e.target.value))}
        {...invalid(key)}
      />
    </div>
  );
  const check = (key: string, message: string) => (
    <label className={CHECK}>
      <input
        type="checkbox"
        checked={field[key] === true}
        onChange={(e) => set(key, e.target.checked ? true : undefined)}
      />
      {tr(message)}
    </label>
  );
  const choose = (key: string, message: string, list: Choice[]) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${key}`}>{tr(message)}</Label>
      <select
        id={`${id}-${key}`}
        className={SELECT}
        value={typeof field[key] === "string" ? field[key] : ""}
        onChange={(e) => set(key, e.target.value === "" ? undefined : e.target.value)}
        {...invalid(key)}
      >
        <option value="">{t("structure.choose")}</option>
        {list.map((choice) => (
          <option key={choice.slug} value={choice.slug}>
            {choice.name}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <fieldset
      aria-label={t("structure.fieldCard", { label })}
      data-field={path.join(".")}
      className="flex flex-col gap-3 rounded-md border border-border bg-surface p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <legend className="text-sm font-semibold">
          {label} <span className="font-normal text-muted-foreground">({field.name})</span>
        </legend>
        <span className="flex items-center gap-1">
          {move}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("structure.removeField", { label })}
            onClick={onRemove}
          >
            ✕
          </Button>
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-label`}>{t("structure.fieldLabel")}</Label>
          <Input
            id={`${id}-label`}
            value={field.label}
            onChange={(e) => onChange(withLabel(draft, e.target.value))}
            {...invalid("label")}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-type`}>{t("structure.type")}</Label>
          <select
            id={`${id}-type`}
            className={SELECT}
            value={field.type}
            onChange={(e) => onChange(changeType(draft, e.target.value))}
          >
            {(nested ? SUBFIELD_TYPES : FIELD_TYPES).map((option) => (
              <option key={option} value={option}>
                {t(`structure.type.${option}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <Label htmlFor={`${id}-help`}>{t("structure.fieldHelp")}</Label>
          <Input
            id={`${id}-help`}
            value={typeof field["description"] === "string" ? field["description"] : ""}
            onChange={(e) => set("description", e.target.value === "" ? undefined : e.target.value)}
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {check("required", "structure.required")}
        {!nested && (
          <label className={CHECK}>
            <input
              type="checkbox"
              checked={field["public"] === false}
              onChange={(e) => {
                const next: Record<string, unknown> = { ...draft.field };
                if (e.target.checked) {
                  next["public"] = false;
                  // Public filters would reveal an internal field's values (ADR 0043).
                  delete next["filterable"];
                } else delete next["public"];
                onChange({ ...draft, field: next as FieldDraft["field"] });
              }}
            />
            {tr("structure.internal")}
          </label>
        )}
        {!nested &&
          allowFilters &&
          field["public"] !== false &&
          ["select", "number", "boolean", "term", "date", "location"].includes(field.type) &&
          check("filterable", "structure.filterable")}
        {["select", "relation", "media", "term", "group"].includes(field.type) &&
          check("multiple", "structure.multiple")}
        {field.type === "text" && (
          <label className={CHECK}>
            <input
              type="checkbox"
              checked={admin.multiline === true}
              onChange={(e) => setAdmin("multiline", e.target.checked ? true : undefined)}
            />
            {t("structure.multiline")}
          </label>
        )}
        {field.type === "number" && check("integer", "structure.integer")}
        {field.type === "boolean" && check("default", "structure.defaultChecked")}
      </div>

      <div className="flex flex-wrap gap-3">
        {!nested && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-placement`}>{t("structure.placement")}</Label>
            <select
              id={`${id}-placement`}
              className={SELECT}
              value={admin.placement ?? "main"}
              onChange={(e) =>
                setAdmin("placement", e.target.value === "main" ? undefined : e.target.value)
              }
            >
              <option value="main">{t("structure.placementMain")}</option>
              <option value="sidebar">{t("structure.placementSidebar")}</option>
            </select>
          </div>
        )}
        {field.type === "text" && (
          <>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-default`}>{t("structure.defaultValue")}</Label>
              <Input
                id={`${id}-default`}
                value={typeof field["default"] === "string" ? field["default"] : ""}
                onChange={(e) => set("default", e.target.value === "" ? undefined : e.target.value)}
              />
            </div>
            {number("minLength")}
            {number("maxLength")}
          </>
        )}
        {field.type === "number" && (
          <>
            {field["integer"] !== true && number("decimals")}
            {number("min")}
            {number("max")}
          </>
        )}
        {field.type === "date" && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-mode`}>{t("structure.dateMode")}</Label>
            <select
              id={`${id}-mode`}
              className={SELECT}
              value={field["mode"] === "date" ? "date" : "datetime"}
              onChange={(e) => set("mode", e.target.value === "datetime" ? undefined : "date")}
            >
              <option value="datetime">{t("structure.dateTime")}</option>
              <option value="date">{t("structure.dateOnly")}</option>
            </select>
          </div>
        )}
        {field.type === "relation" && choose("to", "structure.relationTo", choices.collections)}
        {field.type === "term" && choose("taxonomy", "structure.taxonomy", choices.taxonomies)}
        {field.type === "media" && (
          <Accept field={field} id={id} onChange={(v) => set("accept", v)} />
        )}
        {field.type === "group" && field["multiple"] === true && (
          <>
            {number("min")}
            {number("max")}
          </>
        )}
      </div>

      {field.type === "select" && <Options draft={draft} onChange={onChange} />}
      {field.type === "group" && (
        <div className="flex flex-col gap-2 border-l-2 border-border pl-3">
          <h3 className="text-sm font-semibold">{t("structure.subfields")}</h3>
          <FieldList
            drafts={draft.subfields}
            onChange={(subfields) => onChange({ ...draft, subfields })}
            nested
            path={[...path, "fields"]}
            issues={issues}
            choices={choices}
          />
        </div>
      )}

      <details>
        <summary className="cursor-pointer text-sm">{t("structure.advanced")}</summary>
        <div className="mt-2 flex flex-col gap-1">
          <Label htmlFor={`${id}-name`}>{t("structure.fieldName")}</Label>
          <Input
            id={`${id}-name`}
            className="max-w-sm font-mono"
            value={field.name}
            aria-describedby={`${id}-name-help`}
            onChange={(e) => onChange(withName(draft, e.target.value))}
            {...invalid("name")}
          />
          <p id={`${id}-name-help`} className="text-xs text-muted-foreground">
            {draft.origin === null ? t("structure.fieldNameNew") : t("structure.renameWarning")}
          </p>
        </div>
      </details>

      {own.length > 0 && (
        <ul className="text-sm text-danger">
          {own.map((issue) => (
            <li key={`${issue.path.join(".")}:${issue.message}`}>
              {issue.path.slice(path.length).join(".") || field.name}: {issue.message}
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

const ACCEPT_CHOICES: Record<string, string[]> = {
  any: [],
  images: ["image/*"],
  pdf: ["application/pdf"],
};

function Accept({
  field,
  id,
  onChange,
}: {
  field: Record<string, unknown>;
  id: string;
  onChange(value: string[] | undefined): void;
}) {
  const t = useTranslate(coreMessages);
  const accept = Array.isArray(field["accept"]) ? (field["accept"] as string[]) : [];
  const current =
    Object.entries(ACCEPT_CHOICES).find(([, types]) => types.join(",") === accept.join(","))?.[0] ??
    "custom";
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-accept`}>{t("structure.accept")}</Label>
      <select
        id={`${id}-accept`}
        className={SELECT}
        value={current}
        onChange={(e) => {
          const types = ACCEPT_CHOICES[e.target.value];
          if (types !== undefined) onChange(types.length === 0 ? undefined : types);
        }}
      >
        <option value="any">{t("structure.acceptAny")}</option>
        <option value="images">{t("structure.acceptImages")}</option>
        <option value="pdf">{t("structure.acceptPdf")}</option>
        {current === "custom" && (
          <option value="custom" disabled>
            {t("structure.acceptCustom", { types: accept.join(", ") })}
          </option>
        )}
      </select>
    </div>
  );
}

/** A select's options: labels are cosmetic; values, under Advanced, are declared changes (D3). */
function Options({ draft, onChange }: { draft: FieldDraft; onChange(draft: FieldDraft): void }) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const replace = (key: string, option: OptionDraft) =>
    onChange({ ...draft, options: draft.options.map((o) => (o.key === key ? option : o)) });
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{t("structure.options")}</h3>
      <ul className="flex flex-col gap-2">
        {draft.options.map((option, index) => {
          const name = option.label === "" ? t("structure.unnamed") : option.label;
          return (
            <li key={option.key} className="flex flex-wrap items-center gap-2">
              <Input
                aria-label={`${t("structure.optionLabel")} ${index + 1}`}
                className="max-w-xs"
                value={option.label}
                onChange={(e) => replace(option.key, withOptionLabel(option, e.target.value))}
              />
              <details className="text-sm">
                <summary className="cursor-pointer">{t("structure.advanced")}</summary>
                <div className="mt-1 flex flex-col gap-1">
                  <Input
                    id={`${id}-${option.key}`}
                    aria-label={t("structure.optionValue", { label: name })}
                    className="max-w-xs font-mono"
                    value={option.value}
                    onChange={(e) =>
                      replace(option.key, { ...option, value: e.target.value, valueEdited: true })
                    }
                  />
                  {option.origin !== null && (
                    <p className="text-xs text-muted-foreground">
                      {t("structure.optionValueWarning")}
                    </p>
                  )}
                </div>
              </details>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t("structure.removeOption", { label: name })}
                onClick={() => onChange(withoutOption(draft, option.key))}
              >
                ✕
              </Button>
            </li>
          );
        })}
      </ul>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start"
        onClick={() => onChange({ ...draft, options: [...draft.options, newOption("")] })}
      >
        {t("structure.addOption")}
      </Button>
    </div>
  );
}
