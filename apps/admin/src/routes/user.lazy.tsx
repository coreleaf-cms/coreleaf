import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Input,
  Label,
  Sheet,
  useFormat,
  useTranslate,
} from "@coreleaf/admin-ui";
import { PasswordSchema, ROLES, type Role } from "@coreleaf/schema";
import { ApiError, api, fieldErrors, MAX_PAGE_SIZE, type UserResponse } from "@coreleaf/sdk";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createLazyRoute,
  getRouteApi,
  useBlocker,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { cms } from "../client.ts";
import { coreMessages } from "../messages.ts";
import { NO_PASSWORD, PasswordInput, type PasswordValue } from "../users/password-input.tsx";

const route = getRouteApi("/session/users/$id");
const list = getRouteApi("/session/users");
const session = getRouteApi("/session");

const SELECT = "h-9 rounded-md border border-border bg-surface px-3 text-sm";

/** Roles that can own content: where a deleted user's content can go (D1 of phase 2 task 10). */
const OWNER_ROLES = ["admin", "editor", "author"] as const satisfies readonly Role[];

const userQuery = (id: string) => ({
  queryKey: ["users", "one", id],
  queryFn: () => cms.request(api.users.get, { params: { id } }),
});

const notFound = (error: unknown) => error instanceof ApiError && error.status === 404;

/**
 * One user, in a panel over the list (the redesign's R-5): details, account
 * info, a password set by the admin, and deletion (phase 2 task 10). An id
 * that does not exist leaves the list with a notice, never an empty panel.
 */
function UserPanel() {
  const t = useTranslate(coreMessages);
  const { id } = route.useParams();
  // The sheet copies the user into its own state: it opens only with what this
  // visit fetched, never with a cached copy (0.6.1).
  const user = useQuery({
    ...userQuery(id),
    refetchOnMount: "always",
    retry: (count, error) => !notFound(error) && count < 2,
  });
  if (user.isError && notFound(user.error)) {
    return (
      <p role="alert" className="rounded-lg border border-border bg-surface p-4 text-sm">
        {t("users.missing")}
      </p>
    );
  }
  return user.data === undefined || !user.isFetchedAfterMount ? null : (
    <UserSheet key={user.data.id} user={user.data} />
  );
}

/**
 * Back to the list: the browser's back when the panel was opened from it, so
 * back and close are the same; otherwise to `/users`, with its filter.
 */
function useCloseToList() {
  const router = useRouter();
  const navigate = useNavigate();
  const { role } = list.useSearch();
  const fromList = useRouterState({ select: (s) => s.location.state.fromList === true });
  return () => {
    if (fromList) router.history.back();
    else void navigate({ to: "/users", search: role === undefined ? {} : { role } });
  };
}

type DetailField = "name" | "email" | "role";

function UserSheet({ user }: { user: UserResponse }) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const queryClient = useQueryClient();
  const { me } = session.useRouteContext();
  const own = user.id === me.id;
  const close = useCloseToList();
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [role, setRole] = useState<Role>(user.role);
  const [password, setPassword] = useState<PasswordValue>(NO_PASSWORD);
  const [errors, setErrors] = useState<Partial<Record<DetailField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Set once the user is deleted: nothing is left to lose.
  const gone = useRef(false);

  const changed = name !== user.name || email !== user.email || role !== user.role;
  const dirty = changed || password.value !== "";
  // Any way out of the panel (close, Esc, the browser's back, a link) asks first.
  const blocker = useBlocker({ shouldBlockFn: () => dirty && !gone.current, withResolver: true });

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setStatus(null);
    setFormError(null);
    try {
      const body = {
        ...(name !== user.name && { name }),
        ...(email !== user.email && { email }),
        ...(role !== user.role && { role }),
      };
      const updated = await cms.request(api.users.update, { params: { id: user.id }, body });
      queryClient.setQueryData(userQuery(user.id).queryKey, updated);
      await queryClient.invalidateQueries({ queryKey: ["users", "list"] });
      setErrors({});
      setStatus(t("users.saved"));
    } catch (error) {
      const found = fieldErrors(error);
      const next: Partial<Record<DetailField, string>> = {};
      for (const field of ["name", "email", "role"] as const) {
        const message = found.fields[field]?.[0]?.message;
        if (message !== undefined) next[field] = message;
      }
      setErrors(next);
      setFormError(found.form[0]?.message ?? null);
    } finally {
      setBusy(false);
    }
  }

  const error = (field: DetailField) =>
    errors[field] !== undefined && <p className="text-sm text-danger">{errors[field]}</p>;
  return (
    <>
      <Sheet
        open
        onOpenChange={(open) => !open && close()}
        title={user.name}
        description={user.email}
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              {t("entry.cancel")}
            </Button>
            <Button type="submit" form={`${id}-details`} disabled={busy || !changed}>
              {busy ? t("users.saving") : t("users.save")}
            </Button>
          </>
        }
      >
        <form
          id={`${id}-details`}
          aria-label={t("users.details")}
          className="flex flex-col gap-4"
          onSubmit={save}
          noValidate
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-name`}>{t("users.name")}</Label>
            <Input
              id={`${id}-name`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              {...(errors.name !== undefined && { "aria-invalid": true })}
            />
            {error("name")}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-email`}>{t("users.email")}</Label>
            <Input
              id={`${id}-email`}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              {...(errors.email !== undefined && { "aria-invalid": true })}
            />
            {error("email")}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-role`}>{t("users.role")}</Label>
            <select
              id={`${id}-role`}
              className={SELECT}
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              {...(errors.role !== undefined && { "aria-invalid": true })}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`role.${r}`)}
                </option>
              ))}
            </select>
            {own && user.role === "admin" && (
              <p className="text-sm text-muted-foreground">{t("users.ownRoleHelp")}</p>
            )}
            {!own && role !== user.role && (
              <p className="text-sm text-muted-foreground">⚠ {t("users.roleChangeWarning")}</p>
            )}
            {error("role")}
          </div>
          {formError !== null && (
            <p role="alert" className="text-sm text-danger">
              {formError}
            </p>
          )}
          {status !== null && (
            <p role="status" className="text-sm">
              {status}
            </p>
          )}
        </form>
        <AccountInfo user={user} />
        {!own && <SetPassword user={user} password={password} onPassword={setPassword} />}
        <section aria-labelledby={`${id}-delete`} className="flex flex-col gap-3">
          <h3 id={`${id}-delete`} className="text-base font-semibold">
            {t("users.deleteSection")}
          </h3>
          {own ? (
            <p className="text-sm text-muted-foreground">{t("users.ownAccount")}</p>
          ) : (
            <Button variant="danger" className="self-start" onClick={() => setDeleting(true)}>
              {t("users.delete")}
            </Button>
          )}
        </section>
      </Sheet>
      {deleting && (
        <DeleteUser
          user={user}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            gone.current = true;
            close();
          }}
        />
      )}
      <ConfirmDialog
        open={blocker.status === "blocked"}
        onOpenChange={(open) => {
          if (!open && blocker.status === "blocked") blocker.reset();
        }}
        title={t("users.discardTitle")}
        description={t("users.discardDescription")}
        confirmLabel={t("users.discard")}
        onConfirm={() => {
          if (blocker.status === "blocked") blocker.proceed();
        }}
      />
    </>
  );
}

/** When the account was made and changed, and its last sign-in (ADR 0052). */
function AccountInfo({ user }: { user: UserResponse }) {
  const t = useTranslate(coreMessages);
  const format = useFormat();
  const id = useId();
  const when = (iso: string | null) =>
    iso === null ? (
      t("users.never")
    ) : (
      <time dateTime={iso}>
        {format.date(new Date(iso), { dateStyle: "medium", timeStyle: "short" })}
      </time>
    );
  return (
    <section
      aria-labelledby={`${id}-info`}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <h3 id={`${id}-info`} className="text-base font-semibold">
        {t("users.accountInfo")}
      </h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">{t("users.createdAt")}</dt>
        <dd>{when(user.createdAt)}</dd>
        <dt className="text-muted-foreground">{t("users.updatedAt")}</dt>
        <dd>{when(user.updatedAt)}</dd>
        <dt className="text-muted-foreground">{t("users.lastSignIn")}</dt>
        <dd>{when(user.lastSignInAt)}</dd>
      </dl>
    </section>
  );
}

function SetPassword({
  user,
  password,
  onPassword: setPassword,
}: {
  user: UserResponse;
  password: PasswordValue;
  onPassword(password: PasswordValue): void;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus(null);
    const parsed = PasswordSchema.safeParse(password.value);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message);
      return;
    }
    setError(undefined);
    setBusy(true);
    try {
      await cms.request(api.users.setPassword, {
        params: { id: user.id },
        body: { password: parsed.data },
      });
      // Shown once: it is gone after sending.
      setPassword(NO_PASSWORD);
      setStatus(t("users.passwordSet"));
      await queryClient.invalidateQueries({ queryKey: ["users"] });
    } catch (failure) {
      const found = fieldErrors(failure);
      setError(found.fields["password"]?.[0]?.message ?? found.form[0]?.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={`${id}-password`} className="flex flex-col gap-3">
      <h3 id={`${id}-password`} className="text-base font-semibold">
        {t("users.passwordSection")}
      </h3>
      <p className="text-sm text-muted-foreground">{t("users.passwordHelp")}</p>
      <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
        <PasswordInput
          label={t("users.password")}
          value={password}
          onChange={setPassword}
          error={error}
        />
        <Button type="submit" className="self-start" disabled={busy}>
          {t("users.setPassword")}
        </Button>
      </form>
      {status !== null && (
        <p role="status" className="text-sm">
          {status}
        </p>
      )}
    </section>
  );
}

interface Owned {
  entries: number;
  media: number;
}

function DeleteUser({
  user,
  onClose,
  onDeleted,
}: {
  user: UserResponse;
  onClose(): void;
  onDeleted(): void;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const queryClient = useQueryClient();
  const [owned, setOwned] = useState<Owned | null>(null);
  const [target, setTarget] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // What the user owns, once, when the dialog opens.
  useEffect(() => {
    cms
      .request(api.users.delete, { params: { id: user.id }, query: { dryRun: "true" } })
      .then((plan) => setOwned(plan.owned))
      .catch((failure: unknown) => setError(fieldErrors(failure).form[0]?.message ?? null));
  }, [user.id]);

  const hasContent = owned !== null && owned.entries + owned.media > 0;
  // Who can receive the content: authors, editors and admins other than this user.
  const owners = useQueries({
    queries: OWNER_ROLES.map((role) => ({
      queryKey: ["users", "list", role, "owners"],
      queryFn: () =>
        cms.request(api.users.list, { query: { role, limit: MAX_PAGE_SIZE, offset: 0 } }),
      enabled: hasContent,
    })),
  });
  const candidates = owners
    .flatMap((q) => q.data?.items ?? [])
    .filter((candidate) => candidate.id !== user.id);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await cms.request(api.users.delete, {
        params: { id: user.id },
        query: hasContent ? { reassignTo: target } : {},
      });
      queryClient.removeQueries({ queryKey: userQuery(user.id).queryKey });
      await queryClient.invalidateQueries({ queryKey: ["users", "list"] });
      onDeleted();
    } catch (failure) {
      const found = fieldErrors(failure);
      setError(found.form[0]?.message ?? null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{t("users.deleteTitle", { name: user.name })}</DialogTitle>
        <DialogDescription>
          {owned === null
            ? "…"
            : hasContent
              ? t("users.owns", {
                  name: user.name,
                  entries: t("users.ownsEntries", { count: owned.entries }),
                  media: t("users.ownsMedia", { count: owned.media }),
                })
              : t("users.ownsNothing", { name: user.name })}
        </DialogDescription>
        {hasContent && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-target`}>{t("users.reassignTo")}</Label>
            <select
              id={`${id}-target`}
              className={SELECT}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="" disabled>
                —
              </option>
              {candidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.name} ({candidate.email}) · {t(`role.${candidate.role}`)}
                </option>
              ))}
            </select>
            <p className="text-sm text-muted-foreground">{t("users.reassignHelp")}</p>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-email`}>{t("users.typeEmail", { email: user.email })}</Label>
          <Input
            id={`${id}-email`}
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </div>
        {error !== null && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t("entry.cancel")}
          </Button>
          <Button
            variant="danger"
            disabled={
              busy || owned === null || typed !== user.email || (hasContent && target === "")
            }
            onClick={() => void remove()}
          >
            {busy ? t("users.deleting") : t("users.delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const UserRoute = createLazyRoute("/session/users/$id")({ component: UserPanel });
