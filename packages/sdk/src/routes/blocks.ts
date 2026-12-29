import { BlockAttrSchema, PluginCspSchema } from "@coreleaf/schema";
import { z } from "zod";
import { defineRoute, json } from "../route.ts";
import { ThemeLabelViewSchema } from "./entries.ts";

/** A block of `plugin.json`, as validated: its labels as views, for OpenAPI. */
export const BlockViewSchema = z.strictObject({
  label: ThemeLabelViewSchema,
  description: ThemeLabelViewSchema.optional(),
  attrs: z.array(BlockAttrSchema),
  /** Translations of the attrs' labels, by attr name or `group.item`, then by locale. */
  attrLabels: z.record(z.string(), z.record(z.string(), z.string())),
  /** The origins its pages need from the plugin's settings (ADR 0049). */
  csp: PluginCspSchema.optional(),
});

/**
 * The blocks of installed plugins, for the editor (ADR 0036): what documents
 * may hold. A plugin that does not run keeps its blocks, locked.
 */
export const PluginBlocksViewSchema = z.strictObject({
  plugin: z.string(),
  label: ThemeLabelViewSchema,
  /** Loaded in this process: its blocks can be inserted and edited. */
  running: z.boolean(),
  namespace: z.string(),
  /** By name: the node type is `<namespace>/<name>`. */
  blocks: z.record(z.string(), BlockViewSchema),
});

export type PluginBlocksView = z.infer<typeof PluginBlocksViewSchema>;

export const BlocksResponseSchema = z.strictObject({ plugins: z.array(PluginBlocksViewSchema) });

export type BlocksResponse = z.infer<typeof BlocksResponseSchema>;

/** Not in `api`: only the rich text editor, loaded lazily, reads them. */
export const blocksApi = {
  list: defineRoute({
    method: "GET",
    path: "/api/blocks",
    summary: "The blocks of installed plugins, for the editor",
    response: json(BlocksResponseSchema),
  }),
};
