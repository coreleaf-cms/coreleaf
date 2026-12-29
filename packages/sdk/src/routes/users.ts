import {
  ChangeOwnPasswordInputSchema,
  CreateUserInputSchema,
  PasswordSchema,
  RoleSchema,
  UpdateOwnAccountInputSchema,
  UpdateUserInputSchema,
} from "@coreleaf/schema";
import { z } from "zod";
import { IdParamsSchema, PaginationQuerySchema, pageSchema, QueryFlagSchema } from "../common.ts";
import { defineRoute, EMPTY, json } from "../route.ts";
import { MeResponseSchema } from "./system.ts";

export const UserResponseSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  image: z.string().nullable(),
  role: RoleSchema,
  /** An admin set the password and the user has not changed it yet. */
  mustChangePassword: z.boolean(),
  /** The last successful sign-in; `null` before the first. Only `users:manage` reads users (ADR 0052). */
  lastSignInAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type UserResponse = z.infer<typeof UserResponseSchema>;

const OwnedContentSchema = z.strictObject({
  entries: z.number().int(),
  media: z.number().int(),
});

/** The answer of deleting a user, or of its dry run (D1 of phase 2 task 10). */
export const DeleteUserResponseSchema = z.strictObject({
  /** `planned`: the dry run of `?dryRun=true`; nothing changed. */
  status: z.enum(["deleted", "planned"]),
  /** The entries and media the user owns. */
  owned: OwnedContentSchema,
  /** What went to `reassignTo`. */
  reassigned: OwnedContentSchema,
});

/** User accounts (ADR 0014). */
/** An author's public profile: never the email or the role (ADR 0009). */
export const AuthorProfileSchema = z.strictObject({ id: z.string(), name: z.string() });

export type AuthorProfile = z.infer<typeof AuthorProfileSchema>;

/** Authors, to filter entries by author; needs `content:read_private`. */
export const authors = defineRoute({
  method: "GET",
  path: "/api/authors",
  summary: "List the public profiles of the users, to filter entries by author",
  query: PaginationQuerySchema,
  response: json(pageSchema(AuthorProfileSchema)),
});

export const users = {
  list: defineRoute({
    method: "GET",
    path: "/api/users",
    summary: "List users",
    query: PaginationQuerySchema.extend({ role: RoleSchema.optional() }),
    response: json(pageSchema(UserResponseSchema)),
  }),
  create: defineRoute({
    method: "POST",
    path: "/api/users",
    summary: "Create a user with a role and a password",
    body: CreateUserInputSchema,
    response: json(UserResponseSchema, 201),
  }),
  get: defineRoute({
    method: "GET",
    path: "/api/users/:id",
    summary: "Get a user",
    params: IdParamsSchema,
    response: json(UserResponseSchema),
  }),
  update: defineRoute({
    method: "PATCH",
    path: "/api/users/:id",
    summary: "Change a user; a new role signs them out; nobody removes their own admin role",
    params: IdParamsSchema,
    body: UpdateUserInputSchema,
    response: json(UserResponseSchema),
  }),
  delete: defineRoute({
    method: "DELETE",
    path: "/api/users/:id",
    summary:
      "Delete a user (not oneself); one with content needs ?reassignTo=<an author, editor or admin>; ?dryRun=true answers what the user owns",
    params: IdParamsSchema,
    query: z.object({
      reassignTo: z.string().min(1).optional(),
      dryRun: QueryFlagSchema,
    }),
    response: json(DeleteUserResponseSchema),
  }),
  setPassword: defineRoute({
    method: "POST",
    path: "/api/users/:id/password",
    summary: "Set a new password; the user is signed out everywhere",
    params: IdParamsSchema,
    body: z.strictObject({ password: PasswordSchema }),
    response: EMPTY,
  }),
};

/** The signed-in user's own account, for every role (D6 of phase 2 task 10). */
export const account = {
  update: defineRoute({
    method: "PATCH",
    path: "/api/me",
    summary: "Change one's own name",
    body: UpdateOwnAccountInputSchema,
    response: json(MeResponseSchema),
  }),
  changePassword: defineRoute({
    method: "POST",
    path: "/api/me/password",
    summary: "Change one's own password with the current one; other sessions end, this one stays",
    body: ChangeOwnPasswordInputSchema,
    response: EMPTY,
  }),
};
