import { z } from "zod";
import {
  BooleanFieldSchema,
  type DocumentRules,
  fieldValueSchema,
  LocationFieldSchema,
  MediaFieldSchema,
  NumberFieldSchema,
  SelectFieldSchema,
  TextFieldSchema,
  UrlFieldSchema,
} from "./collection.ts";
import { PluginCspSchema } from "./csp.ts";
import { DocumentSchema } from "./document.ts";
import { ALT_REQUIRED } from "./images.ts";
import { MEDIA_ID, type NodeTypeDefinition, type PublishProblem } from "./registry.ts";
import { ThemeLabelSchema, ThemeLabelTranslationsSchema } from "./theme.ts";

// Blocks of plugins (ADR 0036): rich text nodes declared in `plugin.json`,
// their attrs with the field vocabulary, validated without the plugin's code.

/** A plugin's namespace of block types: kebab-case, by convention from its package. */
export const PluginNamespaceSchema = z
  .string()
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use kebab-case, e.g. acme-forms");

/** A block's name inside its plugin's namespace: camelCase. */
export const BlockNameSchema = z
  .string()
  .max(40)
  .regex(/^[a-z][a-zA-Z0-9]*$/, "Use camelCase, e.g. hero");

/** The type of a block in documents: `<namespace>/<block>`. */
export const blockType = (namespace: string, block: string): string => `${namespace}/${block}`;

/** Fields that mean something only in a collection's table or form. */
function noCollectionOptions(
  field: {
    filterable?: boolean | undefined;
    renamedFrom?: string | undefined;
    public?: boolean | undefined;
    admin?: unknown;
  },
  ctx: z.core.$RefinementCtx<unknown>,
): void {
  if (field.public !== undefined) {
    ctx.addIssue({ code: "custom", path: ["public"], message: "Block attrs have no public" });
  }
  if (field.filterable !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["filterable"],
      message: "Block attrs are not filterable",
    });
  }
  if (field.renamedFrom !== undefined) {
    ctx.addIssue({ code: "custom", path: ["renamedFrom"], message: "Block attrs are not renamed" });
  }
  const admin = field.admin as { placement?: unknown } | undefined;
  if (admin?.placement !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["admin", "placement"],
      message: "admin.placement only applies to a collection's fields",
    });
  }
}

/**
 * A block's image: one media item, its value `{ media, alt }`. The alt text
 * goes with the use, as in an image node: `null` until described, `""` when
 * decorative; publishing needs a string.
 */
const BlockImageAttrSchema = MediaFieldSchema.superRefine((field, ctx) => {
  if (field.multiple) {
    ctx.addIssue({ code: "custom", path: ["multiple"], message: "A block image holds one item" });
  }
  for (const [index, type] of field.accept.entries()) {
    if (!type.startsWith("image/")) {
      ctx.addIssue({
        code: "custom",
        path: ["accept", index],
        message: "A block's media attr holds an image: accept image types only",
      });
    }
  }
});

/** The attr types of a group's items: one level. */
const BlockSubattrSchema = z
  .discriminatedUnion("type", [
    TextFieldSchema,
    UrlFieldSchema,
    NumberFieldSchema,
    BooleanFieldSchema,
    SelectFieldSchema,
    BlockImageAttrSchema,
  ])
  .superRefine(noCollectionOptions);

const BlockGroupAttrSchema = z
  .strictObject({
    name: TextFieldSchema.shape.name,
    label: z.string().min(1),
    description: z.string().optional(),
    required: z.boolean().default(false),
    type: z.literal("group"),
    fields: z.array(BlockSubattrSchema).min(1).max(32),
    multiple: z.boolean().default(false),
    min: z.int().nonnegative().optional(),
    max: z.int().positive().max(100).optional(),
  })
  .superRefine((group, ctx) => {
    uniqueNames(group.fields, ctx, ["fields"]);
    if (!group.multiple && (group.min !== undefined || group.max !== undefined)) {
      ctx.addIssue({ code: "custom", path: ["min"], message: "min and max need multiple" });
    }
    if (group.min !== undefined && group.max !== undefined && group.min > group.max) {
      ctx.addIssue({ code: "custom", path: ["min"], message: "min cannot be greater than max" });
    }
  });

/**
 * A block's attr, in the field vocabulary (ADR 0036): `text`, `url`,
 * `number`, `boolean`, `select`, `media` (an image), `location` (a place, as
 * the field's value) and `group`. `relation`, `term` and `richText` are left
 * out for now.
 */
export const BlockAttrSchema = z
  .discriminatedUnion("type", [
    TextFieldSchema,
    UrlFieldSchema,
    NumberFieldSchema,
    BooleanFieldSchema,
    SelectFieldSchema,
    BlockImageAttrSchema,
    LocationFieldSchema,
    BlockGroupAttrSchema,
  ])
  .superRefine((attr, ctx) => {
    if (attr.type !== "group") noCollectionOptions(attr, ctx);
  });

export type BlockAttr = z.output<typeof BlockAttrSchema>;
export type BlockSubattr = z.output<typeof BlockSubattrSchema>;

function uniqueNames(
  attrs: readonly { name: string }[],
  ctx: z.core.$RefinementCtx<unknown>,
  path: (string | number)[],
): void {
  const seen = new Set<string>();
  attrs.forEach((attr, index) => {
    if (seen.has(attr.name)) {
      ctx.addIssue({
        code: "custom",
        path: [...path, index, "name"],
        message: `"${attr.name}" is listed twice`,
      });
    }
    seen.add(attr.name);
  });
}

/** A block of `plugin.json`. */
export const BlockSchema = z
  .strictObject({
    label: ThemeLabelSchema,
    description: ThemeLabelSchema.optional(),
    attrs: z.array(BlockAttrSchema).max(64).default([]),
    /** Translations of the attrs' labels, by attr name or `group.item`. */
    attrLabels: z.record(z.string(), ThemeLabelTranslationsSchema).default({}),
    /**
     * Origins the pages that render it need (ADR 0049), by directive, from
     * the plugin's settings; needs `render:csp`.
     */
    csp: PluginCspSchema.optional(),
  })
  .superRefine((block, ctx) => {
    uniqueNames(block.attrs, ctx, ["attrs"]);
    const paths = new Set(
      block.attrs.flatMap((attr) => [
        attr.name,
        ...(attr.type === "group" ? attr.fields.map((field) => `${attr.name}.${field.name}`) : []),
      ]),
    );
    for (const name of Object.keys(block.attrLabels)) {
      if (!paths.has(name)) {
        ctx.addIssue({ code: "custom", path: ["attrLabels", name], message: `No attr "${name}"` });
      }
    }
  });

export type BlockInput = z.input<typeof BlockSchema>;
export type Block = z.output<typeof BlockSchema>;

// Values ---------------------------------------------------------------------

const BlockImageValueSchema = z.strictObject({
  media: z.string().min(1).meta(MEDIA_ID),
  alt: z.string().max(500).nullable(),
});

/** Attrs in a document hold no rich text: these rules never see a document. */
const NO_DOCUMENTS: DocumentRules = { draft: DocumentSchema, publish: DocumentSchema };

/** The draft's schema of one attr: every rule but `required` and a group's `min`. */
function attrValueSchema(attr: BlockAttr | BlockSubattr): z.ZodType {
  if (attr.type === "media") return BlockImageValueSchema;
  if (attr.type === "group") {
    const item = z.strictObject(
      Object.fromEntries(
        attr.fields.map((field) => [field.name, attrValueSchema(field).optional()]),
      ),
    );
    return attr.multiple
      ? attr.max === undefined
        ? z.array(item)
        : z.array(item).max(attr.max)
      : item;
  }
  return fieldValueSchema(attr, NO_DOCUMENTS, "draft");
}

/** The schema of a block's attrs as stored: every attr optional, as a draft. */
export function blockAttrsSchema(block: Block): z.ZodObject {
  return z.strictObject(
    Object.fromEntries(block.attrs.map((attr) => [attr.name, attrValueSchema(attr).optional()])),
  );
}

const REQUIRED = "Required";

function missing(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
}

/** What publishing needs of valid attrs: required attrs, a group's `min`, images' alt text. */
function attrProblems(
  attrs: readonly (BlockAttr | BlockSubattr)[],
  values: Record<string, unknown>,
  path: (string | number)[],
): PublishProblem[] {
  return attrs.flatMap((attr): PublishProblem[] => {
    const value = values[attr.name];
    const here = [...path, attr.name];
    if (missing(value)) {
      return attr.required ? [{ path: here, message: REQUIRED, code: "required" }] : [];
    }
    if (attr.type === "media") {
      const alt = (value as { alt?: unknown }).alt;
      return typeof alt === "string"
        ? []
        : [{ path: [...here, "alt"], message: ALT_REQUIRED, code: "alt_required" }];
    }
    if (attr.type === "group") {
      const items = attr.multiple
        ? (value as Record<string, unknown>[])
        : [value as Record<string, unknown>];
      const problems = items.flatMap((item, index) =>
        attrProblems(attr.fields, item, attr.multiple ? [...here, index] : here),
      );
      if (attr.multiple && attr.min !== undefined && items.length < attr.min) {
        problems.push({
          path: here,
          message: `At least ${attr.min} items`,
          code: "too_small",
          params: { minimum: attr.min, origin: "array", inclusive: true },
        });
      }
      return problems;
    }
    return [];
  });
}

/** The node type of a block (ADR 0036): an atom of the `block` group. */
export function blockNodeDefinition(
  namespace: string,
  name: string,
  block: Block,
): NodeTypeDefinition {
  return {
    name: blockType(namespace, name),
    group: "block",
    attrs: blockAttrsSchema(block),
    publish: (attrs) => attrProblems(block.attrs, attrs, []),
  };
}
