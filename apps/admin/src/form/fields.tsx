import { Button, Input, MoveButtons, useLocale, useTranslate } from "@coreleaf/admin-ui";
import { emptyValues, type Field, isMultiline, type Subfield } from "@coreleaf/schema";
import { useSelector } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import {
  type ComponentType,
  createContext,
  Fragment,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useId,
  useState,
  useSyncExternalStore,
} from "react";
import { useIssueText } from "../issues.ts";
import { coreMessages } from "../messages.ts";
import { collectionQuery } from "../queries.ts";
import { ChoiceInput, entrySource, mediaSource, SourceChoice, termSource } from "./choices.tsx";
import { browserTimeZone, isoToLocalInput, localInputToIso } from "./dates.ts";
import { ImageChoice } from "./image-choice.tsx";
import { formatNumberValue, parseNumberText } from "./numbers.ts";
import { useGeneratedFormContext } from "./use-generated-form.ts";
import { type FormValues, newRowKey, ROW_KEY, toFormValues } from "./values.ts";

type AnyField = Field | Subfield;
type GroupField = Extract<Field, { type: "group" }>;

/** What every input gets: its field, where its value is in the form, and where its errors are. */
interface InputProps<F extends AnyField = AnyField> {
  field: F;
  /** The path of the value in TanStack Form: `title`, `rooms[2].name`. */
  name: string;
  /** The stable path of its errors: `values.rooms.row-3.name` (see errors.ts). */
  errorPath: string;
  /** The top-level field it belongs to, checked on blur. */
  topField: string;
}

/** Props for the element that holds the value: id, description, invalid state. */
interface Control {
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
}

/** The errors of a path; `deep` adds those inside it (a node of a document). */
function useFieldErrors(path: string, deep: boolean) {
  const { errors } = useGeneratedFormContext();
  return useSyncExternalStore(errors.subscribe, () =>
    deep ? errors.within(path) : errors.field(path),
  );
}

/** A field's label, description, required mark and errors around its input. */
/**
 * What a required field's mark says: an entry's fields are required to
 * publish; a setting's, always.
 */
export const RequiredWording = createContext<"publish" | "always">("publish");

function FieldShell({
  field,
  errorPath,
  group = false,
  deep = false,
  quietLegend = false,
  children,
}: {
  field: AnyField;
  errorPath: string;
  /** A set of controls (a group, several checkboxes): a fieldset with a legend. */
  group?: boolean;
  /** Show the errors of what the value contains too. */
  deep?: boolean;
  /** The legend is read, not shown: a collapsible section already shows the label. */
  quietLegend?: boolean;
  children: (control: Control) => ReactNode;
}) {
  const t = useTranslate(coreMessages);
  const required = useContext(RequiredWording);
  const issueText = useIssueText();
  const id = useId();
  const issues = useFieldErrors(errorPath, deep);
  const describedBy =
    [
      field.description !== undefined ? `${id}-help` : null,
      issues.length > 0 ? `${id}-errors` : null,
    ]
      .filter((part) => part !== null)
      .join(" ") || undefined;
  const label = (
    <>
      {field.label}
      {field.required && (
        <span className="ml-1 text-xs font-normal text-muted-foreground">
          ({t(required === "always" ? "form.requiredAlways" : "form.required")})
        </span>
      )}
      {field.public === false && (
        <span className="ml-1 text-xs font-normal text-muted-foreground">
          ({t("form.internal")})
        </span>
      )}
    </>
  );
  const details = (
    <>
      {field.description !== undefined && (
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          {field.description}
        </p>
      )}
      {issues.length > 0 && (
        <div id={`${id}-errors`} className="flex flex-col gap-1">
          {[...new Set(issues.map(issueText))].map((message) => (
            <p key={message} className="text-sm text-danger">
              {message}
            </p>
          ))}
        </div>
      )}
    </>
  );
  const control = { id, describedBy, invalid: issues.length > 0 };
  if (group) {
    return (
      <fieldset
        className="flex flex-col gap-2"
        aria-describedby={describedBy}
        data-field={errorPath}
      >
        <legend className={quietLegend ? "sr-only" : "mb-1 text-sm font-medium"}>{label}</legend>
        {children(control)}
        {details}
      </fieldset>
    );
  }
  return (
    <div className="flex flex-col gap-2" data-field={errorPath}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children(control)}
      {details}
    </div>
  );
}

const aria = (control: Control) => ({
  id: control.id,
  ...(control.describedBy !== undefined && { "aria-describedby": control.describedBy }),
  ...(control.invalid && { "aria-invalid": true as const }),
});

/** Binds an input to its value: a change clears its errors, a blur checks its field. */
function Bound({
  name,
  errorPath,
  topField,
  deep = false,
  children,
}: Pick<InputProps, "name" | "errorPath" | "topField"> & {
  deep?: boolean;
  children: (value: unknown, change: (value: unknown) => void, blur: () => void) => ReactNode;
}) {
  const { form, errors, check } = useGeneratedFormContext();
  return (
    <form.Field name={name}>
      {(api) =>
        children(
          api.state.value,
          (value) => {
            api.handleChange(value);
            if (deep) errors.clearWithin(errorPath);
            else errors.clear(errorPath);
          },
          () => {
            api.handleBlur();
            check(topField);
          },
        )
      }
    </form.Field>
  );
}

const TEXTAREA =
  "min-h-24 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:opacity-50 aria-invalid:border-danger";

/** A link or an email: one line, with the keyboard of its kind on phones. */
function LinkInput({ field, ...props }: InputProps) {
  const type = field.type === "email" ? "email" : "url";
  return (
    <FieldShell field={field} errorPath={props.errorPath}>
      {(control) => (
        <Bound {...props}>
          {(value, change, blur) => (
            <Input
              {...aria(control)}
              type={type}
              inputMode={type}
              autoComplete="off"
              spellCheck={false}
              value={typeof value === "string" ? value : ""}
              onChange={(e) => change(e.target.value === "" ? null : e.target.value)}
              onBlur={blur}
            />
          )}
        </Bound>
      )}
    </FieldShell>
  );
}

/** Latitude, longitude and an address: no map library (phase 3, Q9). */
function LocationInput({ field, ...props }: InputProps) {
  const t = useTranslate(coreMessages);
  const id = useId();
  return (
    <FieldShell field={field} errorPath={props.errorPath} group deep>
      {(control) => (
        <Bound {...props} deep>
          {(value, change, blur) => {
            const place = (value !== null && typeof value === "object" ? value : {}) as Record<
              string,
              unknown
            >;
            const set = (part: string) => (next: unknown) => change({ ...place, [part]: next });
            const part = (name: string) => ({
              ...control,
              id: `${id}-${name}`,
            });
            return (
              <div className="flex flex-col gap-2">
                <div className="grid grid-cols-2 gap-2">
                  {(["lat", "lng"] as const).map((name) => (
                    <div key={name} className="flex flex-col gap-1">
                      <label htmlFor={`${id}-${name}`} className="text-xs text-muted-foreground">
                        {t(name === "lat" ? "form.latitude" : "form.longitude")}
                      </label>
                      <NumberText
                        value={place[name]}
                        exact={false}
                        onChange={set(name)}
                        onBlur={blur}
                        control={part(name)}
                      />
                    </div>
                  ))}
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor={`${id}-address`} className="text-xs text-muted-foreground">
                    {t("form.address")}
                  </label>
                  <Input
                    {...aria(part("address"))}
                    value={typeof place["address"] === "string" ? place["address"] : ""}
                    onChange={(e) => set("address")(e.target.value === "" ? null : e.target.value)}
                    onBlur={blur}
                  />
                </div>
              </div>
            );
          }}
        </Bound>
      )}
    </FieldShell>
  );
}

function TextInput({ field, ...props }: InputProps) {
  const multiline = isMultiline(field);
  return (
    <FieldShell field={field} errorPath={props.errorPath}>
      {(control) => (
        <Bound {...props}>
          {(value, change, blur) =>
            multiline ? (
              <textarea
                {...aria(control)}
                className={TEXTAREA}
                rows={4}
                value={typeof value === "string" ? value : ""}
                onChange={(e) => change(e.target.value === "" ? null : e.target.value)}
                onBlur={blur}
              />
            ) : (
              <Input
                {...aria(control)}
                value={typeof value === "string" ? value : ""}
                onChange={(e) => change(e.target.value === "" ? null : e.target.value)}
                onBlur={blur}
              />
            )
          }
        </Bound>
      )}
    </FieldShell>
  );
}

/** A number typed as text: exact decimals stay exact; see numbers.ts. */
function NumberText({
  value,
  exact,
  onChange,
  onBlur,
  control,
}: {
  value: unknown;
  exact: boolean;
  onChange(value: unknown): void;
  onBlur(): void;
  control: Control;
}) {
  const locale = useLocale();
  // What the user types stays on screen; the form holds its value.
  const [text, setText] = useState(() => formatNumberValue(value, locale));
  return (
    <Input
      {...aria(control)}
      inputMode="decimal"
      autoComplete="off"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseNumberText(e.target.value, locale, exact));
      }}
      onBlur={onBlur}
    />
  );
}

function NumberInput({ field, ...props }: InputProps) {
  const exact = field.type === "number" && field.decimals !== undefined && field.decimals > 0;
  return (
    <FieldShell field={field} errorPath={props.errorPath}>
      {(control) => (
        <Bound {...props}>
          {(value, change, blur) => (
            <NumberText
              value={value}
              exact={exact}
              onChange={change}
              onBlur={blur}
              control={control}
            />
          )}
        </Bound>
      )}
    </FieldShell>
  );
}

function BooleanInput({ field, ...props }: InputProps) {
  const id = useId();
  return (
    <div className="flex items-center gap-2" data-field={props.errorPath}>
      <Bound {...props}>
        {(value, change, blur) => (
          <input
            id={id}
            type="checkbox"
            className="size-4"
            checked={value === true}
            onChange={(e) => change(e.target.checked)}
            onBlur={blur}
          />
        )}
      </Bound>
      <label htmlFor={id} className="text-sm font-medium">
        {field.label}
      </label>
    </div>
  );
}

function DateInput({ field, ...props }: InputProps) {
  const t = useTranslate(coreMessages);
  const withTime = field.type === "date" && field.mode === "datetime";
  return (
    <FieldShell field={field} errorPath={props.errorPath}>
      {(control) => (
        <Bound {...props}>
          {(value, change, blur) =>
            withTime ? (
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  {...aria(control)}
                  type="datetime-local"
                  className="w-auto"
                  value={isoToLocalInput(value)}
                  onChange={(e) => change(localInputToIso(e.target.value))}
                  onBlur={blur}
                />
                <span className="text-xs text-muted-foreground">
                  {t("form.timeZone", { zone: browserTimeZone() })}
                </span>
              </div>
            ) : (
              // `YYYY-MM-DD` as it is: a date has no time zone.
              <Input
                {...aria(control)}
                type="date"
                className="w-auto"
                value={typeof value === "string" ? value : ""}
                onChange={(e) => change(e.target.value === "" ? null : e.target.value)}
                onBlur={blur}
              />
            )
          }
        </Bound>
      )}
    </FieldShell>
  );
}

function SelectInput({ field, ...props }: InputProps) {
  if (field.type !== "select") return null;
  return (
    <FieldShell field={field} errorPath={props.errorPath}>
      {(control) => (
        <Bound {...props}>
          {(value, change, blur) => (
            <ChoiceInput
              id={control.id}
              describedBy={control.describedBy}
              invalid={control.invalid}
              label={field.label}
              value={value}
              multiple={field.multiple}
              onChange={change}
              onBlur={blur}
              options={field.options}
              // An option removed from the definition: kept, shown as not available.
              extraLabel={() => null}
            />
          )}
        </Bound>
      )}
    </FieldShell>
  );
}

function RelationInput({ field, ...props }: InputProps) {
  const to = field.type === "relation" ? field.to : "";
  const definition = useQuery(collectionQuery(to));
  if (field.type !== "relation") return null;
  return <ReferenceInput field={field} {...props} source={entrySource(to, definition.data)} />;
}

/** A single image (a featured image): a thumbnail and the library's images to choose from. */
const isSingleImage = (field: AnyField) =>
  field.type === "media" &&
  !field.multiple &&
  field.accept.length > 0 &&
  field.accept.every((type) => type.startsWith("image/"));

function MediaInput({ field, ...props }: InputProps) {
  if (field.type !== "media") return null;
  if (isSingleImage(field)) {
    return (
      <FieldShell field={field} errorPath={props.errorPath} group>
        {(control) => (
          <Bound {...props}>
            {(value, change, blur) => (
              <ImageChoice
                value={value}
                onChange={change}
                onBlur={blur}
                describedBy={control.describedBy}
                invalid={control.invalid}
              />
            )}
          </Bound>
        )}
      </FieldShell>
    );
  }
  return <ReferenceInput field={field} {...props} source={mediaSource(field.accept)} />;
}

function TermInput({ field, ...props }: InputProps) {
  if (field.type !== "term") return null;
  return <ReferenceInput field={field} {...props} source={termSource(field.taxonomy)} />;
}

function ReferenceInput({
  field,
  source,
  ...props
}: InputProps & { source: ReturnType<typeof mediaSource> }) {
  const multiple = "multiple" in field && field.multiple === true;
  return (
    <FieldShell field={field} errorPath={props.errorPath}>
      {(control) => (
        <Bound {...props}>
          {(value, change, blur) => (
            <SourceChoice
              id={control.id}
              describedBy={control.describedBy}
              invalid={control.invalid}
              label={field.label}
              value={value}
              multiple={multiple}
              onChange={change}
              onBlur={blur}
              source={source}
            />
          )}
        </Bound>
      )}
    </FieldShell>
  );
}

// Tiptap and the content registry load only with a rich text field.
const RichTextEditor = lazy(() => import("../editor/rich-text-editor.tsx"));

function RichTextInput({ field, ...props }: InputProps) {
  const t = useTranslate(coreMessages);
  const { setWithheld, errors } = useGeneratedFormContext();
  // The images still to describe, after a check: the editor goes to them.
  const prefix = `${props.errorPath}.`;
  const missingAlt = useSyncExternalStore(errors.subscribe, () =>
    errors
      .paths()
      .filter((path) => path.startsWith(prefix) && path.endsWith(".attrs.alt"))
      .map((path) => path.slice(prefix.length))
      .join("|"),
  );
  const withhold = useCallback(
    (withheld: boolean) => setWithheld(props.name, withheld),
    [setWithheld, props.name],
  );
  return (
    <FieldShell field={field} errorPath={props.errorPath} group deep>
      {(control) => (
        <Bound {...props} deep>
          {(value, change, blur) => (
            <Suspense fallback={<p className="text-sm">{t("form.loading")}</p>}>
              <RichTextEditor
                id={control.id}
                label={field.label}
                describedBy={control.describedBy}
                invalid={control.invalid}
                value={value}
                onChange={change}
                onBlur={blur}
                onWithhold={withhold}
                missingAlt={missingAlt}
              />
            </Suspense>
          )}
        </Bound>
      )}
    </FieldShell>
  );
}

/** Whether a value holds anything: a text, a number, a row, a subfield with a value. */
function hasContent(value: unknown): boolean {
  if (value === null || value === undefined || value === "" || value === false) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") {
    return Object.entries(value).some(([key, item]) => key !== ROW_KEY && hasContent(item));
  }
  return true;
}

/**
 * A group of the definition (SEO) as a section that opens and closes: closed
 * when it is empty, open when it has values, and opened by its errors.
 */
function Collapsible({
  field,
  name,
  errorPath,
  children,
}: {
  field: AnyField;
  name: string;
  errorPath: string;
  children: ReactNode;
}) {
  const { form } = useGeneratedFormContext();
  // Until the user opens or closes it, the section follows its content: the
  // values may arrive after the first render.
  const filled = useSelector(form.store, () => hasContent(form.getFieldValue(name)));
  const [toggled, setToggled] = useState<boolean | null>(null);
  const issues = useFieldErrors(errorPath, true);
  const open = (toggled ?? filled) || issues.length > 0;
  return (
    <details
      open={open}
      onToggle={(event) => {
        if (event.currentTarget.open !== open) setToggled(event.currentTarget.open);
      }}
      className="rounded-md border border-border"
    >
      <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium">
        {field.label}
      </summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  );
}

function GroupInput(props: InputProps) {
  if (props.field.type !== "group") return null;
  // Top-level groups of one item (SEO) open and close; lists keep their "Add" in sight.
  return props.topField === props.name && !props.field.multiple ? (
    <Collapsible field={props.field} name={props.name} errorPath={props.errorPath}>
      <GroupFields {...props} quiet />
    </Collapsible>
  ) : (
    <GroupFields {...props} />
  );
}

function GroupFields({
  field,
  name,
  errorPath,
  topField,
  quiet = false,
}: InputProps & { quiet?: boolean }) {
  const t = useTranslate(coreMessages);
  const { form, errors } = useGeneratedFormContext();
  if (field.type !== "group") return null;
  if (!field.multiple) {
    return (
      <FieldShell field={field} errorPath={errorPath} group quietLegend={quiet}>
        {() => (
          <div className="flex flex-col gap-4 border-l-2 border-border pl-4">
            {field.fields.map((sub) => (
              <FieldInput
                key={sub.name}
                field={sub}
                name={`${name}.${sub.name}`}
                errorPath={`${errorPath}.${sub.name}`}
                topField={topField}
              />
            ))}
          </div>
        )}
      </FieldShell>
    );
  }
  const group: GroupField = field;
  return (
    <FieldShell field={field} errorPath={errorPath} group quietLegend={quiet}>
      {() => (
        <form.Field name={name} mode="array">
          {(rows) => {
            const items = (Array.isArray(rows.state.value) ? rows.state.value : []) as FormValues[];
            const atMax = group.max !== undefined && items.length >= group.max;
            return (
              <div className="flex flex-col gap-3">
                <ol className="flex flex-col gap-3">
                  {items.map((row, i) => {
                    const key = String(row[ROW_KEY]);
                    const itemLabel = t("form.row", { label: group.label, number: i + 1 });
                    return (
                      // The row's stable key, never the index (task 4 spike).
                      <li key={key} data-row={key} className="rounded-md border border-border p-3">
                        <fieldset className="flex flex-col gap-4">
                          <legend className="sr-only">{itemLabel}</legend>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium" aria-hidden="true">
                              {itemLabel}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <MoveButtons
                                index={i}
                                count={items.length}
                                itemLabel={itemLabel}
                                onMove={(from, to) => {
                                  rows.moveValue(from, to);
                                  errors.clear(errorPath);
                                }}
                              />
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                aria-label={t("form.removeItem", { label: itemLabel })}
                                onClick={() => {
                                  rows.removeValue(i);
                                  errors.clear(errorPath);
                                }}
                              >
                                ×
                              </Button>
                            </span>
                          </div>
                          {group.fields.map((sub) => (
                            <FieldInput
                              key={sub.name}
                              field={sub}
                              name={`${name}[${i}].${sub.name}`}
                              errorPath={`${errorPath}.${key}.${sub.name}`}
                              topField={topField}
                            />
                          ))}
                        </fieldset>
                      </li>
                    );
                  })}
                </ol>
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={atMax}
                    onClick={() => {
                      const row: FormValues = {
                        ...toFormValues(group.fields, emptyValues(group.fields)),
                        [ROW_KEY]: newRowKey(),
                      };
                      rows.handleChange([...items, row]);
                      errors.clear(errorPath);
                    }}
                  >
                    {t("form.addRow", { label: group.label })}
                  </Button>
                </div>
              </div>
            );
          }}
        </form.Field>
      )}
    </FieldShell>
  );
}

/**
 * The input of each field type. Internal to the admin: the contract for the
 * field types of plugins is designed in phase 4.
 */
const INPUTS: Readonly<Record<AnyField["type"], ComponentType<InputProps>>> = {
  text: TextInput,
  richText: RichTextInput,
  number: NumberInput,
  boolean: BooleanInput,
  date: DateInput,
  select: SelectInput,
  relation: RelationInput,
  media: MediaInput,
  term: TermInput,
  url: LinkInput,
  email: LinkInput,
  location: LocationInput,
  group: GroupInput,
};

function FieldInput(props: InputProps) {
  const Component = INPUTS[props.field.type];
  return <Component {...props} />;
}

/** The fields of a definition, in order; `only` shows some of them (a column of the form). */
/** Something shown just before or after a field of the form, by the field's name. */
export interface AroundFields {
  readonly before?: Readonly<Record<string, ReactNode>>;
  readonly after?: Readonly<Record<string, ReactNode>>;
}

export function GeneratedFields({
  only,
  around = {},
}: {
  only?: readonly Field[] | undefined;
  around?: AroundFields | undefined;
} = {}) {
  const context = useGeneratedFormContext();
  const fields = only ?? context.fields;
  return (
    <div className="flex flex-col gap-5">
      {fields.map((field) => (
        <Fragment key={field.name}>
          {around.before?.[field.name]}
          <FieldInput
            field={field}
            name={field.name}
            errorPath={`values.${field.name}`}
            topField={field.name}
          />
          {around.after?.[field.name]}
        </Fragment>
      ))}
    </div>
  );
}

/** Problems of the whole form, translated. */
export function FormErrors() {
  const { errors } = useGeneratedFormContext();
  const issueText = useIssueText();
  const issues = useSyncExternalStore(errors.subscribe, errors.form);
  if (issues.length === 0) return null;
  return (
    <div role="alert" className="flex flex-col gap-1">
      {[...new Set(issues.map(issueText))].map((message) => (
        <p key={message} className="text-sm text-danger">
          {message}
        </p>
      ))}
    </div>
  );
}
