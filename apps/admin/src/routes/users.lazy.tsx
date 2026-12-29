import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  EmptyState,
  Input,
  Label,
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
import { CreateUserInputSchema, ROLES, type Role } from "@coreleaf/schema";
import { api, fieldErrors, type UserResponse } from "@coreleaf/sdk";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { createLazyRoute, getRouteApi, Link, Outlet, useNavigate } from "@tanstack/react-router";
import { CircleCheck, KeyRound, Plus, Users as UsersIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { cms } from "../client.ts";
import { coreMessages } from "../messages.ts";
import { PageHeader } from "../page-header.tsx";
import { relativeTime } from "../relative-time.ts";
import { initialsOf } from "../shell/initials.ts";
import { NO_PASSWORD, PasswordInput, type PasswordValue } from "../users/password-input.tsx";

const route = getRouteApi("/session/users");
const session = getRouteApi("/session");

const PAGE = 50;
const SELECT = "h-9 rounded-md border border-border bg-surface px-3 text-sm";

/**
 * The users, filtered by role, 50 at a time (phase 2 task 10), on the table
 * pattern (the redesign's R-5). A user opens in a panel over the list, at
 * `/users/$id` (the `Outlet`).
 */
function Users() {
  const t = useTranslate(coreMessages);
  const { role } = route.useSearch();
  const navigate = useNavigate();
  const id = useId();
  const [creating, setCreating] = useState(false);

  const pages = useInfiniteQuery({
    queryKey: ["users", "list", role ?? null],
    queryFn: ({ pageParam }) =>
      cms.request(api.users.list, {
        query: { ...(role !== undefined && { role }), limit: PAGE, offset: pageParam },
      }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => {
      const loaded = all.length * PAGE;
      return loaded < last.total ? loaded : undefined;
    },
  });
  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const create = (
    <Button onClick={() => setCreating(true)}>
      <Plus aria-hidden="true" />
      {t("users.new")}
    </Button>
  );

  return (
    <section className="flex flex-col gap-6">
      <PageHeader title={t("users.title")} actions={create} />
      <Outlet />
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={`${id}-role`}>{t("users.filterRole")}</Label>
        <select
          id={`${id}-role`}
          className={SELECT}
          value={role ?? ""}
          onChange={(e) => {
            const next = e.target.value;
            void navigate({
              to: "/users",
              search: next === "" ? {} : { role: next as Role },
              replace: true,
            });
          }}
        >
          <option value="">{t("users.allRoles")}</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {t(`role.${r}`)}
            </option>
          ))}
        </select>
      </div>
      {pages.isSuccess && items.length === 0 ? (
        // Only a filter empties it (the admin is always there): no second "New user".
        <EmptyState icon={UsersIcon} title={t("users.none")} />
      ) : (
        <Table aria-label={t("users.title")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("users.user")}</TableHead>
              <TableHead>{t("users.role")}</TableHead>
              <TableHead>{t("users.status")}</TableHead>
              <TableHead>{t("users.lastSignIn")}</TableHead>
              <TableHead>
                <span className="sr-only">{t("list.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((user) => (
              <UserRow key={user.id} user={user} />
            ))}
          </TableBody>
        </Table>
      )}
      {pages.hasNextPage && (
        <Button
          variant="secondary"
          className="self-start"
          disabled={pages.isFetchingNextPage}
          onClick={() => void pages.fetchNextPage()}
        >
          {t("users.loadMore")}
        </Button>
      )}
      {creating && <CreateUser onClose={() => setCreating(false)} />}
    </section>
  );
}

function UserRow({ user }: { user: UserResponse }) {
  const t = useTranslate(coreMessages);
  const format = useFormat();
  const locale = useLocale();
  const { role } = route.useSearch();
  const { me } = session.useRouteContext();
  const navigate = useNavigate();
  const search = role === undefined ? {} : { role };
  const open = () =>
    void navigate({
      to: "/users/$id",
      params: { id: user.id },
      search,
      state: { fromList: true },
    });
  const signedIn = user.lastSignInAt === null ? null : new Date(user.lastSignInAt);
  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium"
          >
            {initialsOf(user.name)}
          </span>
          <div className="flex min-w-0 flex-col">
            <span>
              <Link
                to="/users/$id"
                params={{ id: user.id }}
                search={search}
                state={{ fromList: true }}
                className="font-medium underline-offset-2 hover:underline"
              >
                {user.name}
              </Link>
              {user.id === me.id && (
                <span className="ml-2 text-muted-foreground">({t("users.you")})</span>
              )}
            </span>
            <span className="truncate text-muted-foreground">{user.email}</span>
          </div>
        </div>
      </TableCell>
      <TableCell>
        <Badge>{t(`role.${user.role}`)}</Badge>
      </TableCell>
      <TableCell>
        {user.mustChangePassword ? (
          <Badge tone="warning" icon={KeyRound}>
            {t("users.mustChange")}
          </Badge>
        ) : (
          <Badge tone="success" icon={CircleCheck}>
            {t("users.active")}
          </Badge>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">
        {signedIn === null ? (
          t("users.never")
        ) : (
          <time
            dateTime={signedIn.toISOString()}
            title={format.date(signedIn, { dateStyle: "medium", timeStyle: "short" })}
          >
            {relativeTime(locale, signedIn)}
          </time>
        )}
      </TableCell>
      <TableCell className="w-10 text-right">
        <RowActions
          label={t("list.actionsFor", { title: user.name })}
          actions={[{ label: t("list.edit"), onSelect: open }]}
        />
      </TableCell>
    </TableRow>
  );
}

type CreateField = "name" | "email" | "role" | "password";

function CreateUser({ onClose }: { onClose(): void }) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("author");
  const [password, setPassword] = useState<PasswordValue>(NO_PASSWORD);
  const [errors, setErrors] = useState<Partial<Record<CreateField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const errorsOf = (issues: Record<string, { message: string }[]>) => {
    const out: Partial<Record<CreateField, string>> = {};
    for (const field of ["name", "email", "role", "password"] as const) {
      const message = issues[field]?.[0]?.message;
      if (message !== undefined) out[field] = message;
    }
    return out;
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = { name, email, role, password: password.value };
    const parsed = CreateUserInputSchema.safeParse(input);
    setFormError(null);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: ["body", ...issue.path.map(String)],
        message: issue.message,
      }));
      setErrors(errorsOf(fieldErrors(issues).fields));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const created = await cms.request(api.users.create, { body: input });
      await queryClient.invalidateQueries({ queryKey: ["users"] });
      // Its panel opens over the list, which closing it goes back to.
      await navigate({ to: "/users/$id", params: { id: created.id }, state: { fromList: true } });
    } catch (error) {
      const found = fieldErrors(error);
      setErrors(errorsOf(found.fields));
      setFormError(found.form[0]?.message ?? null);
    } finally {
      setBusy(false);
    }
  }

  const text = (field: "name" | "email", value: string, set: (v: string) => void) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`${id}-${field}`}>{t(`users.${field}`)}</Label>
      <Input
        id={`${id}-${field}`}
        type={field === "email" ? "email" : "text"}
        autoComplete="off"
        value={value}
        onChange={(e) => set(e.target.value)}
        {...(errors[field] !== undefined && { "aria-invalid": true })}
      />
      {errors[field] !== undefined && <p className="text-sm text-danger">{errors[field]}</p>}
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{t("users.newTitle")}</DialogTitle>
        <DialogDescription>{t("users.passwordHelp")}</DialogDescription>
        <form id={`${id}-form`} className="flex flex-col gap-4" onSubmit={submit} noValidate>
          {text("name", name, setName)}
          {text("email", email, setEmail)}
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-role`}>{t("users.role")}</Label>
            <select
              id={`${id}-role`}
              className={SELECT}
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`role.${r}`)}
                </option>
              ))}
            </select>
          </div>
          <PasswordInput
            label={t("users.password")}
            value={password}
            onChange={setPassword}
            error={errors.password}
          />
          {formError !== null && (
            <p role="alert" className="text-sm text-danger">
              {formError}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t("entry.cancel")}
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={busy}>
            {busy ? t("users.creating") : t("users.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const UsersRoute = createLazyRoute("/session/users")({ component: Users });
