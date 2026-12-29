import { themeLabel } from "@coreleaf/admin-ui";
import type { PluginBlockSpec } from "@coreleaf/editor";
import {
  type Block,
  type BlockAttr,
  blockNodeDefinition,
  type ContentRegistry,
  createBaseContentRegistry,
  type Field,
  type Values,
} from "@coreleaf/schema";
import type { PluginBlocksView } from "@coreleaf/sdk";
import { locationValue } from "../form/values.ts";

/** A plugin's block as the editor shows it (ADR 0036). */
export interface EditorBlock {
  type: string;
  name: string;
  plugin: PluginBlocksView;
  block: Block;
}

/** Every installed plugin's block, by type: running or not, a document may hold it. */
export function editorBlocks(plugins: readonly PluginBlocksView[]): Map<string, EditorBlock> {
  const out = new Map<string, EditorBlock>();
  for (const plugin of plugins) {
    for (const [name, block] of Object.entries(plugin.blocks)) {
      const type = `${plugin.namespace}/${name}`;
      out.set(type, { type, name, plugin, block });
    }
  }
  return out;
}

const registries = new Map<string, ContentRegistry>();

/** The base registry with these blocks, made once per set of blocks. */
export function registryWith(plugins: readonly PluginBlocksView[]): ContentRegistry {
  const key = JSON.stringify(plugins.map((plugin) => [plugin.namespace, plugin.blocks]));
  const known = registries.get(key);
  if (known !== undefined) return known;
  const registry = createBaseContentRegistry();
  for (const plugin of plugins) {
    for (const [name, block] of Object.entries(plugin.blocks)) {
      registry.registerNode(blockNodeDefinition(plugin.namespace, name, block));
    }
  }
  registries.set(key, registry);
  return registry;
}

/** What the editor's extensions need: each block's type and attrs' names. */
export function blockSpecs(blocks: ReadonlyMap<string, EditorBlock>): PluginBlockSpec[] {
  return [...blocks.values()].map(({ type, block }) => ({
    type,
    attrs: block.attrs.map((attr) => attr.name),
  }));
}

/** An image attr is edited as three fields: the media, its text, and "decorative". */
const ALT = "__alt";
const DECORATIVE = "__decorative";

/** The attr a form field stands for: an image's alt text and its "decorative" are the image's. */
export function attrOfField(field: string): string {
  for (const suffix of [ALT, DECORATIVE]) {
    if (field.endsWith(suffix)) return field.slice(0, -suffix.length);
  }
  return field;
}

export interface ImageLabels {
  alt: string;
  decorative: string;
}

/** A group's items are attrs too, one level down. */
type AnyAttr = BlockAttr;

function attrFields(
  attrs: readonly AnyAttr[],
  labelOf: (path: string, label: string) => string,
  images: ImageLabels,
  prefix = "",
): Field[] {
  return attrs.flatMap((attr): Field[] => {
    const label = labelOf(`${prefix}${attr.name}`, attr.label);
    if (attr.type === "media") {
      return [
        { ...attr, label } as Field,
        { name: `${attr.name}${ALT}`, label: images.alt, type: "text", required: false } as Field,
        {
          name: `${attr.name}${DECORATIVE}`,
          label: images.decorative,
          type: "boolean",
          required: false,
        } as Field,
      ];
    }
    if (attr.type === "group") {
      const fields = attrFields(attr.fields as AnyAttr[], labelOf, images, `${attr.name}.`);
      return [{ ...attr, label, fields } as Field];
    }
    return [{ ...attr, label } as Field];
  });
}

/** The fields of a block's form, labelled in the admin's language. */
export function blockFields(block: Block, locale: string, images: ImageLabels): Field[] {
  const labelOf = (path: string, label: string) =>
    themeLabel({ label, translations: block.attrLabels[path] ?? {} }, locale);
  return attrFields(block.attrs, labelOf, images);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function attrsIn(attrs: readonly AnyAttr[], stored: Record<string, unknown>): Values {
  const out: Values = {};
  for (const attr of attrs) {
    const value = stored[attr.name];
    if (attr.type === "media") {
      const image = isRecord(value) ? value : null;
      const alt = image?.["alt"];
      out[attr.name] = typeof image?.["media"] === "string" ? image["media"] : null;
      out[`${attr.name}${ALT}`] = typeof alt === "string" ? alt : null;
      out[`${attr.name}${DECORATIVE}`] = alt === "";
    } else if (attr.type === "group") {
      const fields = attr.fields as AnyAttr[];
      out[attr.name] = attr.multiple
        ? (Array.isArray(value) ? value : []).map((item) =>
            attrsIn(fields, isRecord(item) ? item : {}),
          )
        : isRecord(value)
          ? attrsIn(fields, value)
          : null;
    } else {
      out[attr.name] = value ?? null;
    }
  }
  return out;
}

/** A block's stored attrs as the form's values. */
export function formValuesOf(block: Block, attrs: Record<string, unknown>): Values {
  return attrsIn(block.attrs, attrs);
}

function attrsOut(attrs: readonly AnyAttr[], values: Values): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const attr of attrs) {
    const value = values[attr.name];
    let stored: unknown;
    if (attr.type === "media") {
      const decorative = values[`${attr.name}${DECORATIVE}`] === true;
      const alt = values[`${attr.name}${ALT}`];
      const text = typeof alt === "string" ? alt.trim() : "";
      // `""` is decorative, `null` not described yet: publishing asks for it.
      stored =
        typeof value === "string" && value !== ""
          ? { media: value, alt: decorative ? "" : text === "" ? null : text }
          : null;
    } else if (attr.type === "location") {
      // As a field sends it, then without an empty address: a block's attrs keep no nulls.
      const place = locationValue(value);
      stored = isRecord(place)
        ? Object.fromEntries(Object.entries(place).filter(([, part]) => part !== null))
        : null;
    } else if (attr.type === "group") {
      const fields = attr.fields as AnyAttr[];
      stored = attr.multiple
        ? (Array.isArray(value) ? value : []).map((item) =>
            attrsOut(fields, isRecord(item) ? (item as Values) : {}),
          )
        : isRecord(value)
          ? attrsOut(fields, value as Values)
          : null;
    } else {
      stored = value;
    }
    if (stored !== null && stored !== undefined) out[attr.name] = stored;
  }
  return out;
}

/** The form's values as the block's attrs: empty ones left out. */
export function attrsOf(block: Block, values: Values): Record<string, unknown> {
  return attrsOut(block.attrs, values);
}
