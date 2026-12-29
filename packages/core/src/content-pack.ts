// The resolver of a content pack (ADR 0063): checks a pack against the site's
// definitions and turns it into a plan the loader writes, without touching
// the database. Which value is a reference follows each field's type, a
// block's attrs and a theme setting's type, never the value's shape. Every
// value is validated with the core's own schemas before anything is written,
// with each reference standing in as a placeholder.
import {
  type BlockAttr,
  type BlockSubattr,
  CONTENT_PACK_SETTINGS,
  type Collection,
  type ContentNode,
  type ContentPack,
  type ContentPackEntryRef,
  ContentPackSchema,
  type ContentRegistry,
  collectionToEntrySchema,
  type Field,
  FRONT_PAGE_INDEX,
  issuesFromZod,
  PACK_ENTRY_LINK_PREFIX,
  parsePackEntryLink,
  type Singleton,
  type Subfield,
  singletonToSchema,
  type Taxonomy,
  type ThemeSetting,
  themeOfSettingKey,
  themeSettingValueSchema,
  type Values,
  withoutNulls,
} from "@coreleaf/schema";
import type { z } from "zod";
import type { ValidationIssue } from "./errors.ts";

type Path = (string | number)[];

/** A block a document may hold, by its node type: its attrs, and whether it loads data. */
export interface PackBlock {
  readonly attrs: readonly BlockAttr[];
  /** The block reads data with a `load` (a form, a map): outside version 1. */
  readonly loads: boolean;
}

/** What a pack is resolved against: the site as the loader finds it. */
export interface PackDefinitions {
  readonly collections: readonly Collection[];
  readonly taxonomies: readonly Taxonomy[];
  readonly singletons: readonly Singleton[];
  /** The registry rich text is validated with, plugins' blocks included. */
  readonly content: ContentRegistry;
  readonly blocks: ReadonlyMap<string, PackBlock>;
  /** The active theme: its name, its settings and its menu locations. */
  readonly theme: {
    readonly name: string;
    readonly settings: readonly ThemeSetting[];
    readonly menuLocations: readonly string[];
  };
  /** `publishedAt` may not be later than this. */
  readonly now: Date;
}

/** What a reference of the pack points at, resolved by the loader. */
export type PackTarget =
  | { readonly kind: "media"; readonly file: string }
  | { readonly kind: "term"; readonly taxonomy: string; readonly slug: string }
  /** An entry's id: a relation, a page setting. */
  | { readonly kind: "entry"; readonly collection: string; readonly slug: string }
  /** An entry's URL: `entry:<collection>/<slug>` in a link. */
  | { readonly kind: "link"; readonly collection: string; readonly slug: string };

/** A reference inside a value, at its path. */
export interface PackRef {
  readonly path: Path;
  readonly target: PackTarget;
}

export interface PlannedEntry {
  readonly collection: string;
  readonly slug: string;
  readonly status: ContentPack["entries"][number]["status"];
  readonly publishedAt: string | null;
  readonly parent: string | null;
  /** Term slugs by taxonomy. */
  readonly terms: Readonly<Record<string, readonly string[]>>;
  /** The values, references still as the pack wrote them. */
  readonly values: Values;
  readonly refs: readonly PackRef[];
  /**
   * Top-level fields holding a reference to an entry or a link: written in
   * the second pass, once every entry exists. The others go in the first.
   */
  readonly later: readonly string[];
}

export interface PlannedSetting {
  readonly key: string;
  readonly value: unknown;
  /** References inside `value` (the whole value: path `[]`). */
  readonly refs: readonly PackRef[];
}

export interface PlannedMenuItem {
  readonly label: string;
  readonly target:
    | PackTarget
    | { readonly kind: "archive"; readonly collection: string }
    | {
        readonly kind: "url";
        readonly url: string;
      };
  readonly children: readonly PlannedMenuItem[];
}

/** A pack checked against the site, in the order the loader writes it. */
export interface PackPlan {
  readonly locale: string;
  readonly media: readonly { readonly file: string; readonly alt: string | null }[];
  /** Parents before their children. */
  readonly terms: readonly {
    readonly taxonomy: string;
    readonly slug: string;
    readonly name: string;
    readonly description: string | null;
    readonly parent: string | null;
  }[];
  /** Parents before their children. */
  readonly entries: readonly PlannedEntry[];
  readonly menus: readonly {
    readonly location: string;
    readonly name: string;
    readonly items: readonly PlannedMenuItem[];
  }[];
  readonly singletons: readonly {
    readonly singleton: string;
    readonly values: Values;
    readonly refs: readonly PackRef[];
  }[];
  readonly settings: readonly PlannedSetting[];
}

export type PackResolution =
  | { readonly ok: true; readonly plan: PackPlan }
  | { readonly ok: false; readonly problems: readonly ValidationIssue[] };

const entryKey = (collection: string, slug: string) => `${collection}/${slug}`;

/**
 * A refused reference still stands in while the values are validated, so its
 * problem is reported once; no plan is made when there is one.
 */
const REFUSED = "refused";
const termKey = (taxonomy: string, slug: string) => `${taxonomy}/${slug}`;

/** What stands in for a reference while the values are validated. */
function placeholder(target: PackTarget): string {
  switch (target.kind) {
    case "media":
      return `pack-media:${target.file}`;
    case "term":
      return `pack-term:${termKey(target.taxonomy, target.slug)}`;
    case "entry":
      return `pack-entry:${entryKey(target.collection, target.slug)}`;
    case "link":
      return `/${target.collection}/${target.slug}`;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** A copy of `values` with every reference given by `resolveTarget`. */
export function bindRefs(
  values: Values,
  refs: readonly PackRef[],
  resolveTarget: (target: PackTarget) => unknown,
): Values {
  const out = structuredClone(values);
  for (const ref of refs) setAt(out, ref.path, resolveTarget(ref.target));
  return out;
}

function setAt(root: Record<string, unknown>, path: Path, value: unknown): void {
  let current: unknown = root;
  for (const [index, step] of path.entries()) {
    if (index === path.length - 1) {
      (current as Record<string | number, unknown>)[step] = value;
      return;
    }
    current = (current as Record<string | number, unknown>)[step];
  }
}

/** Resolves a pack against the site's definitions. */
export function resolveContentPack(input: unknown, definitions: PackDefinitions): PackResolution {
  const parsed = ContentPackSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, problems: issuesFromZod(parsed.error, input) as ValidationIssue[] };
  }
  return new Resolver(parsed.data, definitions).resolve();
}

class Resolver {
  readonly #pack: ContentPack;
  readonly #definitions: PackDefinitions;
  readonly #problems: ValidationIssue[] = [];
  readonly #files: Set<string>;
  readonly #entries: Set<string>;
  readonly #terms: Set<string>;
  readonly #collections: Map<string, Collection>;
  readonly #taxonomies: Map<string, Taxonomy>;

  constructor(pack: ContentPack, definitions: PackDefinitions) {
    this.#pack = pack;
    this.#definitions = definitions;
    this.#files = new Set(pack.media.map((media) => media.file));
    this.#entries = new Set(pack.entries.map((entry) => entryKey(entry.collection, entry.slug)));
    this.#terms = new Set(pack.terms.map((term) => termKey(term.taxonomy, term.slug)));
    this.#collections = new Map(definitions.collections.map((c) => [c.slug, c]));
    this.#taxonomies = new Map(definitions.taxonomies.map((t) => [t.slug, t]));
  }

  #problem(path: Path, message: string, code: string): void {
    this.#problems.push({ path, message, code });
  }

  resolve(): PackResolution {
    const terms = this.#resolveTerms();
    const entries = this.#resolveEntries();
    const menus = this.#resolveMenus();
    const singletons = this.#resolveSingletons();
    const settings = this.#resolveSettings();
    if (this.#problems.length > 0) return { ok: false, problems: this.#problems };
    return {
      ok: true,
      plan: {
        locale: this.#pack.locale,
        media: this.#pack.media.map((media) => ({ file: media.file, alt: media.alt ?? null })),
        terms,
        entries,
        menus,
        singletons,
        settings,
      },
    };
  }

  // Terms ---------------------------------------------------------------------

  #resolveTerms(): PackPlan["terms"] {
    this.#pack.terms.forEach((term, i) => {
      const taxonomy = this.#taxonomies.get(term.taxonomy);
      if (taxonomy === undefined) {
        this.#problem(
          ["terms", i, "taxonomy"],
          `The site has no taxonomy "${term.taxonomy}"`,
          "pack_unknown",
        );
      } else if (term.parent !== null && !taxonomy.hierarchical) {
        this.#problem(
          ["terms", i, "parent"],
          `The taxonomy "${term.taxonomy}" is flat: its terms have no parent`,
          "pack_not_hierarchical",
        );
      }
    });
    return parentsFirst(this.#pack.terms, (term) => term.taxonomy).map((term) => ({
      taxonomy: term.taxonomy,
      slug: term.slug,
      name: term.name,
      description: term.description ?? null,
      parent: term.parent,
    }));
  }

  // Entries -------------------------------------------------------------------

  #resolveEntries(): PlannedEntry[] {
    const planned = new Map<ContentPack["entries"][number], PlannedEntry>();
    this.#pack.entries.forEach((entry, i) => {
      const here: Path = ["entries", i];
      const collection = this.#collections.get(entry.collection);
      if (collection === undefined) {
        this.#problem(
          [...here, "collection"],
          `The site has no collection "${entry.collection}"`,
          "pack_unknown",
        );
        return;
      }
      if (entry.parent !== null && !collection.supports.hierarchical) {
        this.#problem(
          [...here, "parent"],
          `The collection "${entry.collection}" is not hierarchical: its entries have no parent`,
          "pack_not_hierarchical",
        );
      }
      if (
        entry.publishedAt !== undefined &&
        Date.parse(entry.publishedAt) > this.#definitions.now.getTime()
      ) {
        this.#problem(
          [...here, "publishedAt"],
          "A published date may not be in the future",
          "pack_future_date",
        );
      }
      for (const taxonomy of Object.keys(entry.terms)) {
        if (!collection.supports.taxonomies.includes(taxonomy)) {
          this.#problem(
            [...here, "terms", taxonomy],
            `The collection "${entry.collection}" does not use the taxonomy "${taxonomy}"`,
            "pack_unknown",
          );
        }
      }
      const refs: PackRef[] = [];
      const values = this.#values(collection.fields, entry.fields, [...here, "fields"], refs);
      const mode = entry.status === "published" ? "publish" : "draft";
      this.#validate(
        collectionToEntrySchema(collection, {
          mode,
          document: this.#definitions.content.documentSchema,
          publishDocument: this.#definitions.content.publishDocumentSchema,
        }),
        values,
        refs,
        [...here, "fields"],
      );
      const later = [
        ...new Set(
          refs
            .filter((ref) => ref.target.kind === "entry" || ref.target.kind === "link")
            .map((ref) => String(ref.path[0])),
        ),
      ];
      planned.set(entry, {
        collection: entry.collection,
        slug: entry.slug,
        status: entry.status,
        publishedAt:
          entry.publishedAt === undefined ? null : new Date(entry.publishedAt).toISOString(),
        parent: entry.parent,
        terms: entry.terms,
        values,
        refs,
        later,
      });
    });
    return parentsFirst(this.#pack.entries, (entry) => entry.collection).flatMap((entry) => {
      const plan = planned.get(entry);
      return plan === undefined ? [] : [plan];
    });
  }

  /**
   * The values of `fields` from the pack's `input`, with each reference
   * recorded in `refs` at its path from the values' root. Unknown fields are
   * problems; the shapes of other values are left to the core's schemas.
   */
  #values(
    fields: readonly (Field | Subfield)[],
    input: Record<string, unknown>,
    here: Path,
    refs: PackRef[],
    root: Path = [],
  ): Values {
    const byName = new Map(fields.map((field) => [field.name, field]));
    const out: Values = {};
    for (const [name, value] of Object.entries(input)) {
      const field = byName.get(name);
      if (field === undefined) {
        this.#problem([...here, name], `No field "${name}" here`, "pack_unknown");
        continue;
      }
      out[name] = this.#value(field, value, [...here, name], refs, [...root, name]);
    }
    return out;
  }

  #value(field: Field | Subfield, value: unknown, here: Path, refs: PackRef[], at: Path): unknown {
    if (value === null || value === undefined) return value;
    const each = (multiple: boolean, one: (item: unknown, here: Path, at: Path) => unknown) => {
      if (!multiple) return one(value, here, at);
      if (!Array.isArray(value)) {
        this.#problem(here, "A list is expected here", "pack_reference");
        return value;
      }
      return value.map((item, i) => one(item, [...here, i], [...at, i]));
    };
    switch (field.type) {
      case "media":
        return each(field.multiple, (item, path, to) => this.#fileRef(item, path, refs, to));
      case "relation":
        return each(field.multiple, (item, path, to) => {
          const ref = this.#entryRef(item, path, field.to) ?? {
            collection: field.to,
            slug: REFUSED,
          };
          refs.push({ path: to, target: { kind: "entry", ...ref } });
          return item;
        });
      case "term":
        return each(field.multiple, (item, path, to) => {
          if (typeof item !== "string" || !this.#terms.has(termKey(field.taxonomy, item))) {
            this.#problem(
              path,
              `No term of "${field.taxonomy}" with this slug in the pack`,
              "pack_reference",
            );
          }
          const slug = typeof item === "string" ? item : REFUSED;
          refs.push({ path: to, target: { kind: "term", taxonomy: field.taxonomy, slug } });
          return item;
        });
      case "group":
        return each(field.multiple, (item, path, to) =>
          isObject(item) ? this.#values(field.fields, item, path, refs, to) : item,
        );
      case "richText":
        return this.#document(value, here, refs, at);
      default:
        return value;
    }
  }

  /** `{ "file": … }` of the pack's media. */
  #fileRef(value: unknown, here: Path, refs: PackRef[], at: Path): unknown {
    if (!isObject(value) || typeof value["file"] !== "string" || Object.keys(value).length !== 1) {
      this.#problem(here, 'A media file is written { "file": "media/…" }', "pack_reference");
      refs.push({ path: at, target: { kind: "media", file: REFUSED } });
      return value;
    }
    if (!this.#files.has(value["file"])) {
      this.#problem(here, `"${value["file"]}" is not in the pack's media`, "pack_reference");
    }
    refs.push({ path: at, target: { kind: "media", file: value["file"] } });
    return value;
  }

  /** `{ "collection", "slug" }` of an entry of the pack, in `collection` when given. */
  #entryRef(value: unknown, here: Path, collection?: string): ContentPackEntryRef | null {
    const ref =
      isObject(value) &&
      typeof value["collection"] === "string" &&
      typeof value["slug"] === "string"
        ? { collection: value["collection"], slug: value["slug"] }
        : null;
    if (ref === null) {
      this.#problem(here, 'An entry is written { "collection": …, "slug": … }', "pack_reference");
      return null;
    }
    if (collection !== undefined && ref.collection !== collection) {
      this.#problem(here, `This relation points at entries of "${collection}"`, "pack_reference");
      return null;
    }
    if (!this.#entries.has(entryKey(ref.collection, ref.slug))) {
      this.#problem(
        here,
        `No entry "${entryKey(ref.collection, ref.slug)}" in the pack`,
        "pack_reference",
      );
      return null;
    }
    return ref;
  }

  /** An `entry:` link: its target, or `null` for any other link (left as written). */
  #link(href: unknown, here: Path, refs: PackRef[], at: Path): void {
    if (typeof href !== "string" || !href.startsWith(PACK_ENTRY_LINK_PREFIX)) return;
    const ref = parsePackEntryLink(href);
    if (ref === null) {
      this.#problem(
        here,
        "A link to an entry is written entry:<collection>/<slug>",
        "pack_reference",
      );
    } else if (!this.#entries.has(entryKey(ref.collection, ref.slug))) {
      this.#problem(
        here,
        `No entry "${entryKey(ref.collection, ref.slug)}" in the pack`,
        "pack_reference",
      );
    }
    const target = ref ?? { collection: REFUSED, slug: REFUSED };
    refs.push({ path: at, target: { kind: "link", ...target } });
  }

  // Rich text -----------------------------------------------------------------

  #document(value: unknown, here: Path, refs: PackRef[], at: Path): unknown {
    if (!isObject(value) || !Array.isArray(value["content"])) return value;
    const copy = structuredClone(value) as { content: ContentNode[] };
    this.#nodes(copy.content, [...here, "content"], refs, [...at, "content"]);
    return copy;
  }

  #nodes(nodes: unknown[], here: Path, refs: PackRef[], at: Path): void {
    nodes.forEach((node, index) => {
      if (!isObject(node)) return;
      const path = [...here, index];
      const to = [...at, index];
      const attrs = isObject(node["attrs"]) ? node["attrs"] : undefined;
      const type = node["type"];
      if (type === "image" && attrs !== undefined && attrs["media"] !== undefined) {
        this.#fileRef(attrs["media"], [...path, "attrs", "media"], refs, [...to, "attrs", "media"]);
      }
      const block = typeof type === "string" ? this.#definitions.blocks.get(type) : undefined;
      if (block !== undefined) {
        if (block.loads) {
          this.#problem(
            [...path, "type"],
            `The block "${String(type)}" reads data of its plugin: version 1 of the pack cannot hold it`,
            "pack_block_load",
          );
        } else if (attrs !== undefined) {
          node["attrs"] = this.#blockAttrs(block.attrs, attrs, [...path, "attrs"], refs, [
            ...to,
            "attrs",
          ]);
        }
      }
      if (Array.isArray(node["marks"])) {
        node["marks"].forEach((mark, m) => {
          if (isObject(mark) && mark["type"] === "link" && isObject(mark["attrs"])) {
            this.#link(mark["attrs"]["href"], [...path, "marks", m, "attrs", "href"], refs, [
              ...to,
              "marks",
              m,
              "attrs",
              "href",
            ]);
          }
        });
      }
      if (Array.isArray(node["content"])) {
        this.#nodes(node["content"], [...path, "content"], refs, [...to, "content"]);
      }
    });
  }

  /** A block's attrs: images by file (`{ "file", "alt" }`) and `url` attrs that may link to entries. */
  #blockAttrs(
    attrs: readonly (BlockAttr | BlockSubattr)[],
    input: Record<string, unknown>,
    here: Path,
    refs: PackRef[],
    at: Path,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...input };
    for (const attr of attrs) {
      const value = input[attr.name];
      if (value === undefined || value === null) continue;
      const path = [...here, attr.name];
      const to = [...at, attr.name];
      if (attr.type === "media") {
        if (!isObject(value) || typeof value["file"] !== "string") {
          this.#problem(
            path,
            'A block\'s image is written { "file": "media/…", "alt": … }',
            "pack_reference",
          );
          continue;
        }
        const { file, alt } = value;
        this.#fileRef({ file }, path, refs, [...to, "media"]);
        out[attr.name] = { media: file, alt: alt ?? null };
      } else if (attr.type === "url") {
        this.#link(value, path, refs, to);
      } else if (attr.type === "group") {
        const items = attr.multiple && Array.isArray(value) ? value : [value];
        const resolved = items.map((item, i) => {
          const itemPath = attr.multiple ? [...path, i] : path;
          const itemAt = attr.multiple ? [...to, i] : to;
          return isObject(item)
            ? this.#blockAttrs(attr.fields, item, itemPath, refs, itemAt)
            : item;
        });
        out[attr.name] = attr.multiple ? resolved : resolved[0];
      }
    }
    return out;
  }

  // Validation ----------------------------------------------------------------

  /** Validates `values` with every reference standing in, and reports at the pack's paths. */
  #validate(schema: z.ZodType, values: Values, refs: readonly PackRef[], here: Path): void {
    const standIn = withoutNulls(bindRefs(values, refs, placeholder));
    const result = schema.safeParse(standIn);
    if (!result.success) {
      for (const issue of issuesFromZod(result.error, standIn, here)) {
        this.#problems.push(issue as ValidationIssue);
      }
    }
  }

  // Menus ---------------------------------------------------------------------

  #resolveMenus(): PackPlan["menus"] {
    const offered = new Set(this.#definitions.theme.menuLocations);
    return this.#pack.menus.map((menu, i) => {
      if (!offered.has(menu.location)) {
        this.#problem(
          ["menus", i, "location"],
          `The theme "${this.#definitions.theme.name}" has no menu location "${menu.location}"`,
          "pack_unknown",
        );
      }
      const item = (
        input: ContentPack["menus"][number]["items"][number],
        path: Path,
      ): PlannedMenuItem => {
        const target: PlannedMenuItem["target"] =
          input.entry !== undefined
            ? { kind: "entry", ...input.entry }
            : input.term !== undefined
              ? { kind: "term", ...input.term }
              : input.archive !== undefined
                ? { kind: "archive", collection: input.archive }
                : { kind: "url", url: input.url ?? "" };
        if (
          target.kind === "archive" &&
          this.#collections.get(target.collection)?.archive !== true
        ) {
          this.#problem(
            [...path, "archive"],
            `The collection "${target.collection}" has no archive`,
            "pack_unknown",
          );
        }
        if (target.kind === "term" && !this.#taxonomies.has(target.taxonomy)) {
          this.#problem(
            [...path, "term"],
            `The site has no taxonomy "${target.taxonomy}"`,
            "pack_unknown",
          );
        }
        return {
          label: input.label,
          target,
          children: (input.children ?? []).map((child, c) => item(child, [...path, "children", c])),
        };
      };
      return {
        location: menu.location,
        name: menu.name,
        items: menu.items.map((entry, j) => item(entry, ["menus", i, "items", j])),
      };
    });
  }

  // Singletons ----------------------------------------------------------------

  #resolveSingletons(): PackPlan["singletons"] {
    const bySlug = new Map(this.#definitions.singletons.map((s) => [s.slug, s]));
    return this.#pack.singletons.flatMap((input, i) => {
      const here: Path = ["singletons", i];
      const singleton = bySlug.get(input.singleton);
      if (singleton === undefined) {
        this.#problem(
          [...here, "singleton"],
          `The site has no singleton "${input.singleton}"`,
          "pack_unknown",
        );
        return [];
      }
      const refs: PackRef[] = [];
      const values = this.#values(singleton.fields, input.fields, [...here, "fields"], refs);
      this.#validate(
        singletonToSchema(singleton, {
          mode: "publish",
          document: this.#definitions.content.documentSchema,
          publishDocument: this.#definitions.content.publishDocumentSchema,
        }).partial(),
        values,
        refs,
        [...here, "fields"],
      );
      return [{ singleton: input.singleton, values, refs }];
    });
  }

  // Settings ------------------------------------------------------------------

  #resolveSettings(): PlannedSetting[] {
    const out: PlannedSetting[] = [];
    for (const [key, value] of Object.entries(this.#pack.settings)) {
      if (value === undefined) continue;
      const here: Path = ["settings", key];
      if (key === "reading.frontPage" || key === "reading.postsPage") {
        if (value === null || value === FRONT_PAGE_INDEX) {
          out.push({ key, value, refs: [] });
          continue;
        }
        const ref = this.#entryRef(value, here);
        if (ref === null) continue;
        if (this.#collections.get(ref.collection)?.frontPage !== true) {
          this.#problem(
            here,
            `Entries of "${ref.collection}" cannot be the front page or the posts page`,
            "pack_reference",
          );
          continue;
        }
        out.push({ key, value, refs: [{ path: [], target: { kind: "entry", ...ref } }] });
      } else if (key === "site.logo" || key === "site.icon") {
        const refs: PackRef[] = [];
        if (value !== null) this.#fileRef(value, here, refs, []);
        out.push({ key, value, refs });
      } else if (key in CONTENT_PACK_SETTINGS) {
        out.push({ key, value, refs: [] });
      } else {
        const setting = this.#themeSetting(key, here);
        if (setting === undefined) continue;
        const refs: PackRef[] = [];
        if (setting.type === "media" && value !== null) this.#fileRef(value, here, refs, []);
        if (setting.type === "url") this.#link(value, here, refs, []);
        const standIn = refs[0] === undefined ? value : placeholder(refs[0].target);
        const result = themeSettingValueSchema(setting).safeParse(standIn);
        if (!result.success) {
          for (const issue of issuesFromZod(result.error, standIn, here)) {
            this.#problems.push(issue as ValidationIssue);
          }
          continue;
        }
        out.push({ key, value, refs });
      }
    }
    return out;
  }

  #themeSetting(key: string, here: Path): ThemeSetting | undefined {
    const parsed = themeOfSettingKey(key);
    const theme = this.#definitions.theme;
    if (parsed === null || parsed.theme !== theme.name) {
      this.#problem(
        here,
        `Only the active theme's settings can be set: theme.settings.${theme.name}.<name>`,
        "pack_setting",
      );
      return undefined;
    }
    const setting = theme.settings.find((s) => s.name === parsed.name);
    if (setting === undefined) {
      this.#problem(
        here,
        `The theme "${theme.name}" has no setting "${parsed.name}"`,
        "pack_unknown",
      );
    }
    return setting;
  }
}

/** Parents before their children, within each group (a collection, a taxonomy); order kept otherwise. */
function parentsFirst<T extends { slug: string; parent: string | null }>(
  items: readonly T[],
  group: (item: T) => string,
): T[] {
  const byKey = new Map(items.map((item) => [`${group(item)}/${item.slug}`, item]));
  const done = new Set<T>();
  const out: T[] = [];
  const visit = (item: T, seen: Set<T>) => {
    if (done.has(item) || seen.has(item)) return;
    seen.add(item);
    const parent = item.parent === null ? undefined : byKey.get(`${group(item)}/${item.parent}`);
    if (parent !== undefined) visit(parent, seen);
    done.add(item);
    out.push(item);
  };
  for (const item of items) visit(item, new Set());
  return out;
}
