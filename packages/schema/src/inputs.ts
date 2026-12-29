// Inputs of the content and user services. They are domain contracts: the core
// validates with them, and the HTTP contract in @coreleaf/sdk reuses them as
// request bodies. Nothing here knows about HTTP (ADR 0021).
import { z } from "zod";
import { RoleSchema } from "./capability.ts";
import { EntryStatusSchema } from "./entry.ts";
import { TemplateNameSchema } from "./theme.ts";

/** An ISO 8601 date-time with an offset, normalized to UTC. */
const DateTimeSchema = z.iso.datetime({ offset: true }).transform((v) => new Date(v).toISOString());

/** Input to create an entry. `values` holds the collection's own fields. */
export const CreateEntryInputSchema = z.strictObject({
  slug: z.string().optional(),
  status: EntryStatusSchema.optional(),
  locale: z.string().optional(),
  parent: z.string().nullable().optional(),
  position: z.int().nullable().optional(),
  publishedAt: DateTimeSchema.nullable().optional(),
  /**
   * A named template the active theme offers for the collection; `null`
   * follows the template hierarchy (ADR 0027). The value already stored is
   * kept even when the active theme no longer offers it.
   */
  template: TemplateNameSchema.nullable().optional(),
  values: z.record(z.string(), z.unknown()).optional(),
  /**
   * Term ids by taxonomy. A taxonomy present replaces its whole set; absent
   * ones are not touched; `[]` removes all (ADR 0013).
   */
  terms: z.record(z.string(), z.array(z.string())).optional(),
});
export type CreateEntryInput = z.input<typeof CreateEntryInputSchema>;

/** Refuses a key that only the move of an entry changes. */
const movedOnly = (key: string) =>
  z
    .never({ error: `"${key}" changes only by moving the entry (POST …/entries/:id/move)` })
    .optional();

/**
 * Input to change an entry. Only the fields present change; in `values`,
 * `null` clears a field. The locale of an entry does not change, and its
 * parent and position change only by moving it (`MoveEntryInputSchema`).
 */
export const UpdateEntryInputSchema = CreateEntryInputSchema.omit({ locale: true }).extend({
  parent: movedOnly("parent"),
  position: movedOnly("position"),
  /**
   * The version the editor started from. If the entry has changed since,
   * the update is a conflict (optimistic concurrency, ADR 0008).
   */
  expectedVersion: z.int().positive().optional(),
});
export type UpdateEntryInput = z.input<typeof UpdateEntryInputSchema>;

/**
 * What the preview of a saved entry lays over it, in memory (ADR 0027): the
 * entry form's current values, checked in draft mode, and its slug and
 * template. `language` is the admin's, for the preview bar's text.
 */
export const PreviewEntryInputSchema = z.strictObject({
  values: z.record(z.string(), z.unknown()),
  slug: z.string().optional(),
  template: TemplateNameSchema.nullable().optional(),
  language: z.string().max(35).optional(),
});
export type PreviewEntryInput = z.input<typeof PreviewEntryInputSchema>;

/**
 * Input to move an entry of a hierarchical collection: under `parentId`
 * (`null`: the top level), just before or after a sibling there, or last
 * when neither is given. Siblings are named by id, not by index, so a move
 * still lands where it was meant to when others moved in the meantime.
 */
export const MoveEntryInputSchema = z
  .strictObject({
    parentId: z.string().min(1).nullable(),
    before: z.string().min(1).optional(),
    after: z.string().min(1).optional(),
    /** Required: a move of an entry that changed since it was read is a conflict. */
    expectedVersion: z.int().positive(),
  })
  .refine((input) => input.before === undefined || input.after === undefined, {
    message: "Give before or after, not both",
    path: ["after"],
  });
export type MoveEntryInput = z.input<typeof MoveEntryInputSchema>;

/** Input to change a singleton: only the fields present change; `null` clears one. */
export const UpdateSingletonInputSchema = z.strictObject({
  locale: z.string().optional(),
  values: z.record(z.string(), z.unknown()),
});
export type UpdateSingletonInput = z.input<typeof UpdateSingletonInputSchema>;

/** Input to create a term. The slug is generated from `name` when absent (ADR 0013). */
export const CreateTermInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  slug: z.string().optional(),
  description: z.string().nullable().optional(),
  parent: z.string().nullable().optional(),
  position: z.int().nullable().optional(),
});
export type CreateTermInput = z.input<typeof CreateTermInputSchema>;

/** Input to change a term: only the fields present change. */
export const UpdateTermInputSchema = CreateTermInputSchema.partial();
export type UpdateTermInput = z.input<typeof UpdateTermInputSchema>;

/** Better Auth's default limits for email and password accounts. */
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

export const PasswordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(MAX_PASSWORD_LENGTH, `Use at most ${MAX_PASSWORD_LENGTH} characters`);

export const CreateUserInputSchema = z.strictObject({
  name: z.string().trim().min(1),
  email: z.email().transform((email) => email.toLowerCase()),
  role: RoleSchema,
  password: PasswordSchema,
});
export type CreateUserInput = z.input<typeof CreateUserInputSchema>;

export const UpdateUserInputSchema = z.strictObject({
  name: z.string().trim().min(1).optional(),
  email: z
    .email()
    .transform((email) => email.toLowerCase())
    .optional(),
  role: RoleSchema.optional(),
});
export type UpdateUserInput = z.input<typeof UpdateUserInputSchema>;

/** What anyone may change in their own account: the name (phase 2 task 10, D6). */
export const UpdateOwnAccountInputSchema = z.strictObject({
  name: z.string().trim().min(1),
});
export type UpdateOwnAccountInput = z.input<typeof UpdateOwnAccountInputSchema>;

/** Changing one's own password needs the current one (phase 2 task 10, D6). */
export const ChangeOwnPasswordInputSchema = z.strictObject({
  currentPassword: z.string().min(1),
  newPassword: PasswordSchema,
});
export type ChangeOwnPasswordInput = z.input<typeof ChangeOwnPasswordInputSchema>;
