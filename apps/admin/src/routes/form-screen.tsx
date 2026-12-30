import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Input,
  useTranslate,
} from "@coreleaf/admin-ui";
import type { Field } from "@coreleaf/schema";
import { useBlocker } from "@tanstack/react-router";
import { type ReactNode, useId, useSyncExternalStore } from "react";
import { type AroundFields, FormErrors, GeneratedFields } from "../form/fields.tsx";
import { type GeneratedForm, GeneratedFormContext } from "../form/use-generated-form.ts";
import { useIssueText } from "../issues.ts";
import { coreMessages } from "../messages.ts";
import { type Crumb, useBreadcrumbs } from "../shell/breadcrumbs.tsx";

// Parts of the form screens, loaded with them (never by the router itself).

/**
 * Asks before leaving a form with unsaved changes: inside the admin with a
 * dialog, and when closing or reloading the tab with the browser's own prompt.
 */
export function LeaveGuard({
  dirty,
  within,
}: {
  dirty: boolean;
  /** Whether a navigation stays in the same form (another section of it): never blocked. */
  within?: (next: { pathname: string }) => boolean;
}) {
  const t = useTranslate(coreMessages);
  const { proceed, reset, status } = useBlocker({
    shouldBlockFn: ({ next }) => dirty && !(within?.(next) ?? false),
    enableBeforeUnload: () => dirty,
    withResolver: true,
  });
  return (
    <Dialog open={status === "blocked"} onOpenChange={(open) => !open && reset?.()}>
      <DialogContent>
        <DialogTitle>{t("leave.title")}</DialogTitle>
        <DialogDescription>{t("leave.description")}</DialogDescription>
        <DialogFooter>
          <Button variant="secondary" onClick={() => reset?.()}>
            {t("leave.stay")}
          </Button>
          <Button variant="danger" onClick={() => proceed?.()}>
            {t("leave.leave")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A generated form with its buttons, its errors and the unsaved changes guard. */
export function FormScreen({
  form,
  title,
  status,
  notice,
  extraDirty = false,
  before,
  actions,
  secondary,
  banner,
  saved,
  aside,
  fields,
  around,
  parents = [],
  badge,
}: {
  form: GeneratedForm;
  title: string;
  /** The screens above this one, which the top bar shows as breadcrumbs ending in the title. */
  parents?: readonly Crumb[];
  status?: string | undefined;
  notice?: string | undefined;
  extraDirty?: boolean;
  before?: ReactNode;
  actions: ReactNode;
  /** Actions that do not save the form: trash, revisions. */
  secondary?: ReactNode;
  /** A notice that stays until it is resolved (a conflict). */
  banner?: ReactNode;
  saved: boolean;
  /**
   * A side column (status, actions, URL…): the form takes two columns when
   * there is room, else the side column goes after the fields. `actions` and
   * `secondary` are then the caller's to place.
   */
  aside?: { label: string; content: ReactNode } | undefined;
  /** The fields of the main column, in order. Default: every field. */
  fields?: readonly Field[] | undefined;
  /** Shown before or after some of the main column's fields. */
  around?: AroundFields | undefined;
  /** Next to the title, on a screen with a side column: the entry's status. */
  badge?: ReactNode;
}) {
  const t = useTranslate(coreMessages);
  useBreadcrumbs(parents.length === 0 ? [] : [...parents, { label: title }]);
  if (aside !== undefined) {
    return (
      <GeneratedFormContext.Provider value={form}>
        <LeaveGuard dirty={form.dirty || extraDirty} />
        <form
          noValidate
          className="@container flex max-w-6xl flex-col gap-6"
          onSubmit={(event) => event.preventDefault()}
        >
          {/* The page header's pattern (R-7): the title, then the saving actions on the right. */}
          <header className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold break-words">{title}</h1>
              {badge}
            </div>
            <div className="flex flex-wrap items-center gap-2">{actions}</div>
          </header>
          {banner}
          {notice !== undefined && (
            <p className="rounded-md border border-border bg-muted p-3 text-sm">{notice}</p>
          )}
          <div className="flex flex-col gap-6 @4xl:grid @4xl:grid-cols-[minmax(0,1fr)_18rem] @4xl:items-start">
            <div className="flex min-w-0 flex-col gap-6">
              {before}
              <GeneratedFields only={fields} around={around} />
              <FormErrors />
            </div>
            <aside aria-label={aside.label} className="flex flex-col gap-4">
              {aside.content}
            </aside>
          </div>
        </form>
      </GeneratedFormContext.Provider>
    );
  }
  return (
    <GeneratedFormContext.Provider value={form}>
      <LeaveGuard dirty={form.dirty || extraDirty} />
      <form
        noValidate
        className="flex max-w-3xl flex-col gap-6"
        onSubmit={(event) => event.preventDefault()}
      >
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          {status !== undefined && <p className="text-sm text-muted-foreground">{status}</p>}
        </header>
        {banner}
        {notice !== undefined && (
          <p className="rounded-md border border-border bg-muted p-3 text-sm">{notice}</p>
        )}
        {before}
        <GeneratedFields />
        <FormErrors />
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {saved && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("entry.saved")}
            </p>
          )}
        </div>
        {secondary !== undefined && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            {secondary}
          </div>
        )}
      </form>
    </GeneratedFormContext.Provider>
  );
}

export function SlugInput({
  form,
  value,
  onChange,
}: {
  form: GeneratedForm;
  value: string;
  onChange(value: string): void;
}) {
  const t = useTranslate(coreMessages);
  const issueText = useIssueText();
  const id = useId();
  const issues = useSyncExternalStore(form.errors.subscribe, () => form.errors.field("slug"));
  return (
    <div className="flex flex-col gap-2" data-field="slug">
      <label htmlFor={id} className="text-sm font-medium">
        {t("entry.slug")}
      </label>
      <Input
        id={id}
        value={value}
        autoComplete="off"
        aria-describedby={`${id}-help${issues.length > 0 ? ` ${id}-errors` : ""}`}
        {...(issues.length > 0 && { "aria-invalid": true })}
        onChange={(e) => {
          onChange(e.target.value);
          form.errors.clear("slug");
        }}
      />
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {t("entry.slugHelp")}
      </p>
      {issues.length > 0 && (
        <div id={`${id}-errors`}>
          {issues.map((issue) => (
            <p key={issue.code} className="text-sm text-danger">
              {issueText(issue)}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
