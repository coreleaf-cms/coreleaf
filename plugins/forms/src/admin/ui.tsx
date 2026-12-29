// The controls the plugin's pages share. A plugin never uses Tailwind classes
// (ADR 0019): what @coreleaf/admin-ui has, it takes from there; the rest is
// styled against the admin's tokens, through React's style property (set
// through the CSSOM, which the admin's CSP allows).
import { ConfirmDialog, Input, Label, useTranslate } from "@coreleaf/admin-ui";
import type { CSSProperties, ReactNode } from "react";
import type { Problem } from "./draft.ts";
import { texts } from "./texts.ts";

// #region styles
export const styles = {
  page: { display: "flex", flexDirection: "column", gap: "1.5rem", maxWidth: "64rem" },
  stack: { display: "flex", flexDirection: "column", gap: "0.5rem" },
  section: { display: "flex", flexDirection: "column", gap: "1rem" },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" },
  heading: { fontSize: "1.5rem", fontWeight: 600, margin: 0 },
  subheading: { fontSize: "1.125rem", fontWeight: 600, margin: 0 },
  muted: { color: "var(--cms-color-muted-foreground)", fontSize: "0.875rem", margin: 0 },
  danger: { color: "var(--cms-color-danger)", fontSize: "0.875rem", margin: 0 },
  box: {
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
    padding: "1rem",
    border: "1px solid var(--cms-color-border)",
    borderRadius: "var(--cms-radius-lg)",
    background: "var(--cms-color-surface)",
  },
  control: {
    minHeight: "2.25rem",
    padding: "0.375rem 0.75rem",
    border: "1px solid var(--cms-color-border)",
    borderRadius: "var(--cms-radius-md)",
    background: "var(--cms-color-surface)",
    color: "var(--cms-color-foreground)",
    font: "inherit",
    fontSize: "0.875rem",
  },
  check: { display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem" },
  /** Read by assistive technology, not shown: a plugin has no Tailwind `sr-only` (ADR 0019). */
  hidden: {
    position: "absolute",
    width: "1px",
    height: "1px",
    padding: 0,
    margin: "-1px",
    overflow: "hidden",
    clip: "rect(0, 0, 0, 0)",
    whiteSpace: "nowrap",
    border: 0,
  },
  /** A row's main text that opens it: a button that reads as a link. */
  link: {
    padding: 0,
    border: 0,
    background: "none",
    color: "inherit",
    font: "inherit",
    fontWeight: 500,
    textAlign: "left",
    textDecoration: "underline",
    textUnderlineOffset: "2px",
    cursor: "pointer",
  },
  code: { fontFamily: "var(--cms-font-mono)", fontSize: "0.8125rem", wordBreak: "break-all" },
} satisfies Record<string, CSSProperties>;
// #endregion styles

/** The ids a control is described by: its help and its problem. */
function describedBy(id: string, help: boolean, problem: boolean): string | undefined {
  const ids = [help && `${id}-help`, problem && `${id}-problem`].filter(Boolean);
  return ids.length === 0 ? undefined : ids.join(" ");
}

/** A problem's text, in the admin's language. */
export function useProblemText() {
  const t = useTranslate(texts);
  return (problem: Problem) =>
    problem.text === "tooLong" ||
    problem.text === "outOfRange" ||
    problem.text === "tooManyAddresses"
      ? t(`problem.${problem.text}`, { max: problem.max ?? 0 })
      : t(`problem.${problem.text}`);
}

interface FieldProps {
  readonly id: string;
  readonly label: ReactNode;
  readonly help?: ReactNode;
  readonly problem?: Problem | undefined;
}

function Notes({ id, help, problem }: Omit<FieldProps, "label">) {
  const problemText = useProblemText();
  return (
    <>
      {help !== undefined && (
        <p id={`${id}-help`} style={styles.muted}>
          {help}
        </p>
      )}
      {problem !== undefined && (
        <p id={`${id}-problem`} style={styles.danger}>
          {problemText(problem)}
        </p>
      )}
    </>
  );
}

export function TextField({
  id,
  label,
  help,
  problem,
  value,
  onChange,
  multiline = false,
  type = "text",
  required = false,
  maxLength,
  inputMode,
}: FieldProps & {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly multiline?: boolean;
  readonly type?: "text" | "search";
  readonly required?: boolean;
  readonly maxLength?: number;
  readonly inputMode?: "numeric";
}) {
  const common = {
    id,
    value,
    required,
    maxLength,
    "aria-invalid": problem !== undefined || undefined,
    "aria-describedby": describedBy(id, help !== undefined, problem !== undefined),
  };
  return (
    <div style={styles.stack}>
      <Label htmlFor={id}>{label}</Label>
      {multiline ? (
        <textarea
          {...common}
          rows={3}
          style={{ ...styles.control, resize: "vertical" }}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Input
          {...common}
          type={type}
          inputMode={inputMode}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      <Notes id={id} help={help} problem={problem} />
    </div>
  );
}

export function SelectField({
  id,
  label,
  help,
  problem,
  value,
  onChange,
  options,
  placeholder,
}: FieldProps & {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options: readonly { value: string; label: string }[];
  /** An empty first choice, when nothing may be chosen yet. */
  readonly placeholder?: string;
}) {
  return (
    <div style={styles.stack}>
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        value={value}
        style={styles.control}
        aria-invalid={problem !== undefined || undefined}
        aria-describedby={describedBy(id, help !== undefined, problem !== undefined)}
        onChange={(event) => onChange(event.target.value)}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <Notes id={id} help={help} problem={problem} />
    </div>
  );
}

export function CheckField({
  id,
  label,
  help,
  checked,
  onChange,
}: Omit<FieldProps, "problem"> & {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <div style={styles.stack}>
      <div style={styles.check}>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          aria-describedby={describedBy(id, help !== undefined, false)}
          onChange={(event) => onChange(event.target.checked)}
        />
        <Label htmlFor={id}>{label}</Label>
      </div>
      <Notes id={id} help={help} />
    </div>
  );
}

/** What happened: read by screen readers without moving the focus. */
export function Status({ message }: { readonly message: string | null }) {
  return (
    <p role="status" style={styles.muted}>
      {message ?? ""}
    </p>
  );
}

export function Alert({ children }: { readonly children: ReactNode }) {
  return (
    <p role="alert" style={styles.danger}>
      {children}
    </p>
  );
}

/** Asks before something that cannot be undone: admin-ui's confirmation (R-5). */
export function Confirm({
  open,
  title,
  body,
  confirm,
  busy = false,
  onConfirm,
  onClose,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly body: string;
  readonly confirm: string;
  readonly busy?: boolean;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={title}
      description={body}
      confirmLabel={confirm}
      pending={busy}
      onConfirm={onConfirm}
    />
  );
}

/**
 * The two icons of a form's status badge, drawn here: a plugin's admin code
 * imports React and @coreleaf/admin-ui only (ADR 0045). Hidden from assistive
 * technology: the badge's text says it.
 */
export function OnIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

export function OffIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M10 15V9M14 15V9" />
    </svg>
  );
}

/** An error of the plugin's API, as text. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The status of an error of the plugin's API, if it has one. */
export function errorStatus(error: unknown): number | null {
  return typeof error === "object" && error !== null && "status" in error
    ? Number((error as { status: unknown }).status)
    : null;
}
