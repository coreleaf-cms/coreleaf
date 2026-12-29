import { CollectionSchema, SingletonSchema, TaxonomySchema } from "@coreleaf/schema";
import { z } from "zod";
import { PaginationQuerySchema, pageSchema, QueryFlagSchema, SlugParamsSchema } from "../common.ts";
import { defineRoute, json } from "../route.ts";

export const FieldRenameSchema = z.strictObject({
  from: z.string().min(1),
  to: z.string().min(1),
});

export const OptionChangeSchema = z.strictObject({
  field: z.string().min(1),
  from: z.string(),
  to: z.string().nullable(),
});

/**
 * A change is planned first and then applied (D1 of phase 2 task 9):
 * `?dryRun=true` answers the plan and its `planHash`, changing nothing;
 * applying needs `?expectedPlanHash=` with that hash, and answers
 * `plan_changed` with the new plan when it no longer matches.
 */
const planFields = {
  dryRun: QueryFlagSchema,
  expectedPlanHash: z.string().min(1).max(128).optional(),
};
const needsPlan = (query: { dryRun: boolean; expectedPlanHash?: string | undefined }) =>
  query.dryRun || query.expectedPlanHash !== undefined;
const NEEDS_PLAN = {
  message:
    "Plan the change with ?dryRun=true, then apply it with its planHash as ?expectedPlanHash=",
  path: ["expectedPlanHash"],
};

export const PlanQuerySchema = z.object(planFields).refine(needsPlan, NEEDS_PLAN);

/** `DELETE` carries no body: `?confirm=true` goes with the plan's parameters. */
export const RemoveQuerySchema = z
  .object({ ...planFields, confirm: QueryFlagSchema })
  .refine(needsPlan, NEEDS_PLAN);

export const DefinitionChangeResponseSchema = z.strictObject({
  /** `planned`: the dry run of `?dryRun=true`; nothing changed. */
  status: z.enum(["applied", "unchanged", "planned"]),
  /** The plan's hash, to send as `expectedPlanHash`. */
  planHash: z.string(),
  /** The definition after the change; `null` once removed. */
  definition: z.unknown().nullable(),
  /** The dry run that was applied: migration steps, row counts, route changes. */
  result: z.unknown(),
});

export type DefinitionChangeResponse = z.infer<typeof DefinitionChangeResponseSchema>;

/** One step of a migration's dry run (ADR 0007), as the admin shows it. */
export const StepPreviewSchema = z.object({
  step: z.looseObject({
    op: z.string(),
    /** The field the step is about, by its path (`seo.title`); absent for a new table. */
    field: z.string().optional(),
    from: z.unknown().optional(),
    to: z.unknown().optional(),
    changes: z
      .array(z.object({ from: z.string(), to: z.string().nullable().optional() }))
      .optional(),
  }),
  destructive: z.boolean(),
  /** Rows the step changes or removes. */
  rows: z.number(),
  /** Values the step cannot convert: a sample, and their number. */
  failures: z.array(z.object({ key: z.string(), value: z.unknown() })),
  failureCount: z.number(),
  /** For a removed or renamed option: the rows that use it. */
  usage: z.array(z.object({ value: z.string(), rows: z.number() })).optional(),
});

/** The dry run of a collection or singleton change: the `result`, or the `details` of its errors. */
export const MigrationDryRunSchema = z.object({
  status: z.string(),
  planHash: z.string(),
  preview: z
    .object({
      /** The plan; `refusals` are changes that are not migrated (a field's type to another). */
      plan: z.object({
        refusals: z.array(z.object({ field: z.string(), message: z.string() })),
      }),
      steps: z.array(StepPreviewSchema),
      destructive: z.boolean(),
      /** Every reason it cannot be applied: refusals, values that do not convert, undecided options. */
      problems: z.array(z.string()),
      applicable: z.boolean(),
    })
    .optional(),
  /** Published entries whose URL changes with the routing (ADR 0016). */
  routes: z
    .object({
      changed: z.number(),
      suffixed: z.number(),
      conflicts: z.array(z.string()),
      /** The collection's archive appears or goes (ADR 0027). */
      archive: z.enum(["added", "removed"]).nullable().optional(),
    })
    .optional(),
  notices: z
    .object({
      requiredWithoutValue: z.array(z.object({ field: z.string(), entries: z.number() })),
      hiddenAssignments: z.array(z.object({ taxonomy: z.string(), assignments: z.number() })),
    })
    .optional(),
});
export type MigrationDryRun = z.infer<typeof MigrationDryRunSchema>;

/** The dry run of a taxonomy change (ADR 0013). */
export const TaxonomyDryRunSchema = z.object({
  status: z.string(),
  planHash: z.string(),
  preview: z
    .object({ termsLosingParent: z.number(), termsDeleted: z.number(), destructive: z.boolean() })
    .optional(),
});
export type TaxonomyDryRun = z.infer<typeof TaxonomyDryRunSchema>;

/**
 * `details` of the `conflict` of removing a definition that others refer to
 * (D7 of phase 2 task 9): each one, with the field that refers to it, or
 * `null` when it is `supports.taxonomies`.
 */
export const DefinitionInUseDetailsSchema = z.strictObject({
  reason: z.literal("in_use"),
  dependents: z.array(
    z.strictObject({
      kind: z.enum(["collection", "singleton"]),
      slug: z.string(),
      field: z.string().nullable(),
    }),
  ),
});
export type DefinitionInUseDetails = z.infer<typeof DefinitionInUseDetailsSchema>;

/**
 * A definition and where it was created: `cms.config.ts`, the admin, or a
 * plugin, named by `owner` (ADR 0044). Only the admin's can be edited there.
 */
export function definitionResponseSchema<S extends z.ZodType>(definition: S) {
  return z.strictObject({
    definition,
    source: z.enum(["code", "runtime", "plugin"]),
    owner: z.string().nullable(),
    /** Shown on the site: false while its plugin is not running (ADR 0044). */
    served: z.boolean(),
  });
}

/** The routes of one kind of definition: `collection`, `singleton` or `taxonomy`. */
function definitionRoutes<S extends z.ZodType>(name: string, plural: string, schema: S) {
  const base = `/api/schema/${plural}`;
  const one = `${base}/:slug`;
  const response = definitionResponseSchema(schema);
  return {
    list: defineRoute({
      method: "GET",
      path: base,
      summary: `List the ${plural} defined in code and in the admin`,
      query: PaginationQuerySchema,
      response: json(pageSchema(response)),
    }),
    get: defineRoute({
      method: "GET",
      path: one,
      summary: `Get a ${name} definition`,
      params: SlugParamsSchema,
      response: json(response),
    }),
    create: defineRoute({
      method: "POST",
      path: base,
      summary: `Plan (?dryRun=true) or create a ${name} from the admin`,
      query: PlanQuerySchema,
      body: schema,
      response: json(DefinitionChangeResponseSchema, 201),
    }),
    update: defineRoute({
      method: "PUT",
      path: one,
      summary: `Plan (?dryRun=true) or change a ${name} created in the admin; destructive changes need confirm`,
      params: SlugParamsSchema,
      query: PlanQuerySchema,
      body: z.strictObject({
        definition: schema,
        renames: z.array(FieldRenameSchema).optional(),
        optionChanges: z.array(OptionChangeSchema).optional(),
        confirm: z.boolean().optional(),
      }),
      response: json(DefinitionChangeResponseSchema),
    }),
    remove: defineRoute({
      method: "DELETE",
      path: one,
      summary: `Plan (?dryRun=true) or remove a ${name} created in the admin with its content; needs ?confirm=true`,
      params: SlugParamsSchema,
      query: RemoveQuerySchema,
      response: json(DefinitionChangeResponseSchema),
    }),
  };
}

/** The routes of one kind of definition, whose schema is `S`. */
export type DefinitionRoutes<S extends z.ZodType> = ReturnType<typeof definitionRoutes<S>>;

/** Definitions of collections, singletons and taxonomies (ADR 0017). */
export const schema = {
  collections: definitionRoutes("collection", "collections", CollectionSchema),
  singletons: definitionRoutes("singleton", "singletons", SingletonSchema),
  taxonomies: definitionRoutes("taxonomy", "taxonomies", TaxonomySchema),
};
