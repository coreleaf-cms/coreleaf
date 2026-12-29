import { z } from "zod";

/**
 * Content document: a ProseMirror-compatible JSON tree.
 *
 * This module is the structure (tree shape and text node rules); the types a
 * document may use, and their rules, are in registry.ts. Apart on purpose:
 * this one is in the admin's initial chunk, and must not bring the registry
 * and ProseMirror with it.
 */

/** Node or mark type name. Supports an optional namespace: `acme/callout`. */
export const ContentTypeNameSchema = z
  .string()
  .regex(
    /^(?:[a-z0-9]+(?:-[a-z0-9]+)*\/)?[a-zA-Z][a-zA-Z0-9_]*$/,
    "Invalid name: use letters, digits and _, with an optional namespace (e.g. acme/callout)",
  );

export const AttrsSchema = z.record(z.string(), z.unknown());

export const MarkSchema = z.strictObject({
  type: ContentTypeNameSchema,
  attrs: AttrsSchema.optional(),
});

export const NodeSchema = z
  .strictObject({
    type: ContentTypeNameSchema,
    attrs: AttrsSchema.optional(),
    get content(): z.ZodOptional<z.ZodArray<typeof NodeSchema>> {
      return z.array(NodeSchema).optional();
    },
    marks: z.array(MarkSchema).optional(),
    text: z.string().optional(),
  })
  .check((ctx) => {
    const node = ctx.value;
    if (node.type === "text") {
      if (node.text === undefined || node.text.length === 0) {
        ctx.issues.push({
          code: "custom",
          message: "A text node requires a non-empty `text`",
          input: node,
          path: ["text"],
        });
      }
      if (node.content !== undefined) {
        ctx.issues.push({
          code: "custom",
          message: "A text node cannot have `content`",
          input: node,
          path: ["content"],
        });
      }
    } else if (node.text !== undefined) {
      ctx.issues.push({
        code: "custom",
        message: "Only `text` nodes can have `text`",
        input: node,
        path: ["text"],
      });
    }
  });

export const DOCUMENT_VERSION = 1;

export const DocumentSchema = z.strictObject({
  type: z.literal("doc"),
  version: z.literal(DOCUMENT_VERSION),
  content: z.array(NodeSchema),
});

export type Mark = z.infer<typeof MarkSchema>;
export type ContentNode = z.infer<typeof NodeSchema>;
export type ContentDocument = z.infer<typeof DocumentSchema>;

// ---------------------------------------------------------------------------
// Type registry
// ---------------------------------------------------------------------------
