import {
  type MarkSpec,
  type NodeSpec,
  type Node as PMNode,
  Schema as PMSchema,
} from "prosemirror-model";
import { z } from "zod";
import {
  type ContentDocument,
  type ContentNode,
  ContentTypeNameSchema,
  DocumentSchema,
} from "./document.ts";
import { issuesFromZod } from "./issues.ts";

// The node and mark types a document may use (ADR 0022).

/** Space-separated group names, e.g. `block` or `inline media`. */
export const NodeGroupSchema = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]*(?: [a-zA-Z][a-zA-Z0-9_]*)*$/, "Invalid group list");

export const NodeTypeDefinitionSchema = z.strictObject({
  name: ContentTypeNameSchema,
  /**
   * Groups the node belongs to, used by content expressions. A node is
   * inline when its groups include `inline`; otherwise it is a block.
   */
  group: NodeGroupSchema.optional(),
  /**
   * ProseMirror content expression, e.g. `inline*`, `listItem+`,
   * `paragraph block*` or `column{2,4}`. Omitted: the node is a leaf.
   */
  content: z.string().min(1).optional(),
  /** Marks allowed in this node's content: names or groups separated by spaces, `_` for all, `""` for none. */
  marks: z.string().optional(),
  /** Zod schema for `attrs`. When omitted, the node accepts no attrs. */
  attrs: z.instanceof(z.ZodType).optional(),
  /**
   * Rewrites valid `attrs` to the form that is stored (an embed's URL). It
   * also runs on invalid ones, so it returns what it cannot rewrite as is.
   */
  normalize: z
    .custom<(attrs: Record<string, unknown>) => Record<string, unknown>>(
      (value) => typeof value === "function",
    )
    .optional(),
  /**
   * What publishing needs of valid `attrs` beyond the draft's rules: an
   * image's alternative text, a block's required attrs. Paths are inside
   * `attrs`.
   */
  publish: z
    .custom<(attrs: Record<string, unknown>) => readonly PublishProblem[]>(
      (value) => typeof value === "function",
    )
    .optional(),
});

/** What stops a node from being published, with its path inside `attrs`. */
export interface PublishProblem {
  readonly path: readonly (string | number)[];
  readonly message: string;
  /** An issue code: `required`, `alt_required`, `too_small`. */
  readonly code: string;
  /** What the code's message needs (ADR 0017). */
  readonly params?: Readonly<Record<string, unknown>>;
}

/**
 * Marks an attribute of a node as holding a media item's id (or an array of
 * ids): `z.string().meta(MEDIA_ID)`. What it holds is a media reference like
 * that of a media field (ADR 0022): it must exist, and cannot be deleted
 * while a document uses it.
 */
export const MEDIA_ID = { media: true } as const;

/** What an optional, nullable or default schema wraps. */
function unwrapped(schema: z.ZodType): z.ZodType {
  let current: unknown = schema;
  while (
    (current instanceof z.ZodOptional ||
      current instanceof z.ZodNullable ||
      current instanceof z.ZodDefault ||
      current instanceof z.ZodReadonly) &&
    current.meta()?.["media"] !== true
  ) {
    current = current.unwrap();
  }
  return current instanceof z.ZodType ? current : schema;
}

/**
 * The media ids in a value, by its schema: strings marked with `MEDIA_ID`, in
 * arrays and objects too (a block's image inside a group, ADR 0036).
 */
function mediaIn(
  schema: z.ZodType | undefined,
  value: unknown,
  path: (string | number)[],
  found: { id: string; path: (string | number)[] }[],
): void {
  if (schema === undefined || value === undefined || value === null) return;
  const inner = unwrapped(schema);
  if (inner.meta()?.["media"] === true) {
    if (typeof value === "string") found.push({ id: value, path });
    else if (Array.isArray(value)) {
      value.forEach((id, i) => {
        if (typeof id === "string") found.push({ id, path: [...path, i] });
      });
    }
    return;
  }
  if (inner instanceof z.ZodArray && Array.isArray(value)) {
    value.forEach((item, i) => {
      mediaIn(inner.element as z.ZodType, item, [...path, i], found);
    });
    return;
  }
  if (inner instanceof z.ZodObject && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const [name, child] of Object.entries(inner.shape)) {
      mediaIn(child as z.ZodType, record[name], [...path, name], found);
    }
  }
}

export const MarkTypeDefinitionSchema = z.strictObject({
  name: ContentTypeNameSchema,
  attrs: z.instanceof(z.ZodType).optional(),
});

export type NodeTypeDefinition = z.infer<typeof NodeTypeDefinitionSchema>;
export type MarkTypeDefinition = z.infer<typeof MarkTypeDefinitionSchema>;

/** Types reserved by the document itself; they cannot be registered. */
export const RESERVED_NODE_TYPES = ["doc", "text"] as const;

/** Default content expression of the `doc` node. */
export const DEFAULT_DOC_CONTENT = "block*";

export interface ContentRegistryOptions {
  /** Content expression of the `doc` node. Default: `block*`. */
  docContent?: string;
}

type Issues = z.core.$RefinementCtx<unknown>["issues"];
type Path = (string | number)[];

function isInline(group: string | undefined): boolean {
  return group?.split(" ").includes("inline") ?? false;
}

/** Strips attrs (validated with Zod) before handing a node to ProseMirror. */
function withoutAttrs(node: ContentNode): Record<string, unknown> {
  return {
    type: node.type,
    ...(node.text !== undefined && { text: node.text }),
    ...(node.marks !== undefined && { marks: node.marks.map((m) => ({ type: m.type })) }),
    ...(node.content !== undefined && { content: node.content.map(withoutAttrs) }),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Creates a registry of node and mark types. Each registry is independent
 * (no global state). `documentSchema` reads the registry at validation time,
 * so types registered later are recognized too.
 */
export function createContentRegistry(options: ContentRegistryOptions = {}) {
  const docContent = options.docContent ?? DEFAULT_DOC_CONTENT;
  const nodes = new Map<string, NodeTypeDefinition>();
  const marks = new Map<string, MarkTypeDefinition>();
  let compiled: PMSchema | undefined;

  function registerNode(definition: NodeTypeDefinition): void {
    const def = NodeTypeDefinitionSchema.parse(definition);
    if ((RESERVED_NODE_TYPES as readonly string[]).includes(def.name)) {
      throw new Error(`Node type "${def.name}" is reserved`);
    }
    if (nodes.has(def.name) || marks.has(def.name)) {
      throw new Error(`Node type "${def.name}" is already registered`);
    }
    nodes.set(def.name, def);
    compiled = undefined;
  }

  /**
   * Removes a node type: a plugin's block when it is uninstalled or its
   * update drops it (ADR 0036). Documents that use it then fail validation.
   */
  function unregisterNode(name: string): void {
    if (nodes.delete(name)) compiled = undefined;
  }

  function registerMark(definition: MarkTypeDefinition): void {
    const def = MarkTypeDefinitionSchema.parse(definition);
    if (marks.has(def.name) || nodes.has(def.name)) {
      throw new Error(`Mark type "${def.name}" is already registered`);
    }
    marks.set(def.name, def);
    compiled = undefined;
  }

  /**
   * Builds (and caches) the ProseMirror schema for the registered types.
   * Throws when a content expression is invalid or references an unknown
   * node or group. Attrs are not part of it: they are validated with Zod.
   */
  function toProseMirrorSchema(): PMSchema {
    if (compiled !== undefined) return compiled;
    const nodeSpecs: Record<string, NodeSpec> = {
      doc: { content: docContent },
      text: { group: "inline" },
    };
    for (const def of nodes.values()) {
      const spec: NodeSpec = { inline: isInline(def.group) };
      if (def.group !== undefined) spec.group = def.group;
      if (def.content !== undefined) spec.content = def.content;
      if (def.marks !== undefined) spec.marks = def.marks;
      nodeSpecs[def.name] = spec;
    }
    const markSpecs: Record<string, MarkSpec> = {};
    for (const def of marks.values()) markSpecs[def.name] = {};
    compiled = new PMSchema({ nodes: nodeSpecs, marks: markSpecs });
    return compiled;
  }

  function validateAttrs(
    schema: z.ZodType | undefined,
    attrs: Record<string, unknown> | undefined,
    kind: string,
    path: Path,
    issues: Issues,
  ): void {
    if (schema === undefined) {
      if (attrs !== undefined && Object.keys(attrs).length > 0) {
        issues.push({
          code: "custom",
          message: `${kind} does not accept attrs`,
          input: attrs,
          params: { code: "unknown_attribute", name: Object.keys(attrs).join(", ") },
          path: [...path, "attrs"],
        });
      }
      return;
    }
    const result = schema.safeParse(attrs ?? {});
    if (!result.success) {
      for (const issue of result.error.issues) {
        if (issue.code === "unrecognized_keys") {
          issues.push({
            code: "custom",
            message: `${kind} does not know the attrs: ${issue.keys.join(", ")}`,
            input: attrs,
            path: [...path, "attrs"],
            params: { code: "unknown_attribute", name: issue.keys.join(", ") },
          });
          continue;
        }
        // The attr's own code (`invalid_link`, `too_big`) and its parameters reach the client.
        const [described] = issuesFromZod(new z.ZodError([issue]), attrs ?? {});
        issues.push({
          code: "custom",
          message: issue.message,
          input: attrs,
          params: { ...described?.params, code: described?.code ?? "invalid" },
          path: [
            ...path,
            "attrs",
            ...issue.path.map((p) => (typeof p === "symbol" ? String(p) : p)),
          ],
        });
      }
    }
  }

  /** First pass: known types and attrs, with precise paths. */
  function validateTypes(list: readonly ContentNode[], path: Path, issues: Issues): void {
    list.forEach((node, index) => {
      const nodePath = [...path, index];
      const def = nodes.get(node.type);
      if (def === undefined && node.type !== "text") {
        issues.push({
          code: "custom",
          message: `Unregistered node type: "${node.type}"`,
          params: { code: "unknown_node", name: node.type },
          input: node,
          path: [...nodePath, "type"],
        });
        return;
      }
      validateAttrs(def?.attrs, node.attrs, `Node "${node.type}"`, nodePath, issues);
      node.marks?.forEach((mark, markIndex) => {
        const markPath = [...nodePath, "marks", markIndex];
        const markDef = marks.get(mark.type);
        if (markDef === undefined) {
          issues.push({
            code: "custom",
            message: `Unregistered mark type: "${mark.type}"`,
            params: { code: "unknown_mark", name: mark.type },
            input: mark,
            path: [...markPath, "type"],
          });
          return;
        }
        validateAttrs(markDef.attrs, mark.attrs, `Mark "${mark.type}"`, markPath, issues);
      });
      if (node.content !== undefined) validateTypes(node.content, [...nodePath, "content"], issues);
    });
  }

  /**
   * Second pass: content expressions and allowed marks, checked by
   * ProseMirror. Issues point at the node whose content is invalid.
   */
  function validateContent(
    pm: PMNode,
    json: readonly ContentNode[],
    path: Path,
    issues: Issues,
  ): void {
    const type = pm.type;
    const match = type.contentMatch.matchFragment(pm.content);
    if (match === null || !match.validEnd) {
      const expression = type.spec.content ?? "(leaf)";
      issues.push({
        code: "custom",
        message: `Invalid content for "${type.name}": expected ${expression}`,
        input: json,
        path: [...path, "content"],
      });
      return;
    }
    const base = [...path, "content"];
    json.forEach((child, index) => {
      for (const mark of child.marks ?? []) {
        const markType = pm.type.schema.marks[mark.type];
        if (markType !== undefined && !type.allowsMarkType(markType)) {
          issues.push({
            code: "custom",
            message: `Mark "${mark.type}" is not allowed inside "${type.name}"`,
            input: mark,
            path: [...base, index, "marks"],
          });
        }
      }
    });
    // ProseMirror merges adjacent text nodes; pair the other children by order.
    const blocks = json.flatMap((node, index) => (node.type === "text" ? [] : [{ node, index }]));
    let next = 0;
    pm.forEach((child) => {
      if (child.isText) return;
      const pair = blocks[next];
      next += 1;
      if (pair !== undefined) {
        validateContent(child, pair.node.content ?? [], [...base, pair.index], issues);
      }
    });
  }

  const documentSchema = DocumentSchema.check((ctx) => {
    const issues = ctx.issues;
    const before = issues.length;
    validateTypes(ctx.value.content, ["content"], issues);
    if (issues.length > before) return;

    let schema: PMSchema;
    try {
      schema = toProseMirrorSchema();
    } catch (error) {
      issues.push({
        code: "custom",
        message: `Invalid content registry: ${errorMessage(error)}`,
        input: ctx.value,
        path: [],
      });
      return;
    }
    let doc: PMNode;
    try {
      doc = schema.nodeFromJSON({
        type: "doc",
        content: ctx.value.content.map(withoutAttrs),
      });
    } catch (error) {
      issues.push({
        code: "custom",
        message: errorMessage(error),
        input: ctx.value,
        path: ["content"],
      });
      return;
    }
    validateContent(doc, ctx.value.content, [], issues);
  }).overwrite((value) => ({ ...value, content: value.content.map(normalized) }));

  /** The node as it is stored: its type's `normalize` applied, its content too. */
  function normalized(node: ContentNode): ContentNode {
    const normalize = nodes.get(node.type)?.normalize;
    return {
      ...node,
      ...(normalize !== undefined && node.attrs !== undefined && { attrs: normalize(node.attrs) }),
      ...(node.content !== undefined && { content: node.content.map(normalized) }),
    };
  }

  /** The media a document uses, with the path of each id inside it, in any node type. */
  function mediaReferences(document: ContentDocument): { id: string; path: Path }[] {
    const found: { id: string; path: Path }[] = [];
    const visit = (list: readonly ContentNode[], path: Path) => {
      list.forEach((node, index) => {
        const here = [...path, index];
        mediaIn(nodes.get(node.type)?.attrs, node.attrs ?? {}, [...here, "attrs"], found);
        visit(node.content ?? [], [...here, "content"]);
      });
    };
    visit(document.content, ["content"]);
    return found;
  }

  /** What stops a valid document from being published, by node type (`publish`). */
  function publishProblems(document: ContentDocument): (PublishProblem & { path: Path })[] {
    const found: (PublishProblem & { path: Path })[] = [];
    const visit = (list: readonly ContentNode[], path: Path) => {
      list.forEach((node, index) => {
        const here = [...path, index];
        const publish = nodes.get(node.type)?.publish;
        for (const problem of publish?.(node.attrs ?? {}) ?? []) {
          found.push({ ...problem, path: [...here, "attrs", ...problem.path] });
        }
        visit(node.content ?? [], [...here, "content"]);
      });
    };
    visit(document.content, ["content"]);
    return found;
  }

  /** `documentSchema`, plus what publishing needs (`publish` of each node type). */
  const publishDocumentSchema = documentSchema.check((ctx) => {
    if (ctx.issues.length > 0) return;
    for (const problem of publishProblems(ctx.value)) {
      ctx.issues.push({
        code: "custom",
        message: problem.message,
        input: ctx.value,
        path: problem.path,
        params: { ...problem.params, code: problem.code },
      });
    }
  });

  return {
    mediaReferences,
    publishProblems,
    registerNode,
    unregisterNode,
    registerMark,
    hasNode: (name: string): boolean => name === "text" || nodes.has(name),
    hasMark: (name: string): boolean => marks.has(name),
    getNode: (name: string): NodeTypeDefinition | undefined => nodes.get(name),
    getMark: (name: string): MarkTypeDefinition | undefined => marks.get(name),
    nodeTypes: (): string[] => ["text", ...nodes.keys()],
    markTypes: (): string[] => [...marks.keys()],
    toProseMirrorSchema,
    documentSchema,
    publishDocumentSchema,
  };
}

export type ContentRegistry = ReturnType<typeof createContentRegistry>;
