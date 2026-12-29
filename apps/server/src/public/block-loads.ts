import type { RunningBlockLoader } from "@coreleaf/core";
import type { BlockLoadContext, PluginHeadPage, PluginSite } from "@coreleaf/plugin-kit";
import type { BlockDataState } from "@coreleaf/render";

/** How long a block's `load` may take before its block shows its fallback (ADR 0036). */
export const BLOCK_LOAD_TIMEOUT_MS = 1000;

/** The distinct loads a page runs, and how long they may take in all (ADR 0036, amended). */
export const BLOCK_LOAD_LIMITS = { loads: 30, totalMs: 2000 } as const;

/** A rich text document the page shows, and where it is: a block's notice names it. */
export interface LoadDocument {
  /** `entry:<id>` or `singleton:<slug>`. */
  readonly source: string;
  /** The field's path, or `*` for a whole entry. */
  readonly field: string;
  readonly document: unknown;
  /** Shown by the layout: on every page of the site. */
  readonly layout?: boolean | undefined;
}

/** Why a block shows its fallback, or keeps pages out of the cache. */
export type BlockNoticeReason = "failed" | "timeout" | "limit" | "missing" | "private";

/**
 * A notice for System (counted, like an island's): the block, why, and where
 * it is. Never a value of the block nor of the visitor.
 */
export interface BlockNotice {
  readonly block: string;
  readonly plugin: string | null;
  readonly reason: BlockNoticeReason;
  readonly source: string | null;
  readonly field: string | null;
  readonly layout: boolean;
}

/** A tag a load declares: printable, short. */
const TAG = /^[\x21-\x7e]{1,200}$/;

/** What the blocks of a page loaded, and what the page cache must know of it. */
export interface LoadedBlocks {
  /** A node's data; `missing` when its load failed or did not run for it. */
  state(node: {
    type: string;
    attrs?: Readonly<Record<string, unknown>> | undefined;
  }): BlockDataState;
  /** `plugin:<name>` of each plugin that loaded, and the tags its loads declared. */
  readonly tags: ReadonlySet<string>;
  /** Whether the page may be stored: no load failed, none was private, none was missing. */
  cacheable(): boolean;
  /** The blocks that showed their fallback while the page rendered (call it after). */
  missed(): readonly BlockNotice[];
}

/** The key of a block's load: its type and its attrs, keys sorted. */
export function blockDataKey(type: string, attrs: unknown): string {
  return `${type}\u0000${stable(attrs ?? {})}`;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

interface Found {
  readonly type: string;
  readonly attrs: Readonly<Record<string, unknown>>;
  /** Where it is first. */
  readonly at: LoadDocument;
}

/** The nodes of types with a loader, anywhere in the values. */
function collect(
  value: unknown,
  at: LoadDocument,
  loaders: ReadonlyMap<string, RunningBlockLoader>,
  found: Map<string, Found>,
  depth = 0,
): void {
  if (depth > 64 || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) collect(item, at, loaders, found, depth + 1);
    return;
  }
  const record = value as { type?: unknown; attrs?: unknown };
  const { type } = record;
  if (typeof type === "string" && loaders.has(type)) {
    const attrs = (record.attrs ?? {}) as Readonly<Record<string, unknown>>;
    const key = blockDataKey(type, attrs);
    // The layout's place wins: it says the block is on every page.
    const known = found.get(key);
    if (known === undefined || (at.layout === true && known.at.layout !== true)) {
      found.set(key, { type, attrs, at });
    }
  }
  for (const item of Object.values(record)) collect(item, at, loaders, found, depth + 1);
}

/**
 * Runs the loads of the plugins' blocks found in the documents a page shows
 * (the route's entry, a listing's entries, and the rich text of the singletons
 * and entries the template and the layout query), once per type and attrs,
 * in parallel: a second each, two in all, thirty at most. A load that throws,
 * times out or is past the limit leaves its block on its fallback and the
 * page out of the cache, and so does a block the render meets without a load;
 * each is a notice for System.
 */
export async function loadBlocks(options: {
  loaders: ReadonlyMap<string, RunningBlockLoader>;
  documents: readonly LoadDocument[];
  page: PluginHeadPage;
  /** The site's public data (ADR 0034). */
  site: PluginSite;
  /** The visitor's value of a dimension, recorded as read (ADR 0042). */
  visitor?: ((dimension: string) => string | null) | undefined;
  warn?: ((message: string) => void) | undefined;
  timeoutMs?: number | undefined;
  limits?: { readonly loads: number; readonly totalMs: number } | undefined;
}): Promise<LoadedBlocks> {
  const limits = options.limits ?? BLOCK_LOAD_LIMITS;
  const timeoutMs = Math.min(options.timeoutMs ?? BLOCK_LOAD_TIMEOUT_MS, limits.totalMs);
  const found = new Map<string, Found>();
  if (options.loaders.size > 0) {
    for (const at of options.documents) collect(at.document, at, options.loaders, found);
  }
  const states = new Map<string, BlockDataState>();
  const shown = new Map<string, number>();
  const tags = new Set<string>();
  const notices: BlockNotice[] = [];
  const notice = (at: Found, plugin: string | null, reason: BlockNoticeReason) =>
    notices.push({
      block: at.type,
      plugin,
      reason,
      source: at.at.source,
      field: at.at.field,
      layout: at.at.layout === true,
    });
  let failed = false;
  let personal = false;
  let missed = false;
  const deadline = Date.now() + limits.totalMs;

  const run = [...found];
  for (const [key, over] of run.slice(limits.loads)) {
    failed = true;
    states.set(key, { status: "missing" });
    notice(over, options.loaders.get(over.type)?.plugin ?? null, "limit");
  }
  await Promise.all(
    run.slice(0, limits.loads).map(async ([key, block]) => {
      const { type, attrs } = block;
      const loader = options.loaders.get(type);
      if (loader === undefined) return;
      const declared: string[] = [];
      let settled = false;
      let own = false;
      const ctx: BlockLoadContext = Object.freeze({
        context: loader.context,
        page: options.page,
        site: options.site,
        tag(...given: string[]) {
          for (const tag of given) {
            if (!TAG.test(tag))
              throw new Error(`"${tag}" is not a tag: 1 to 200 printable characters`);
            declared.push(tag);
          }
        },
        private() {
          if (!settled) {
            personal = true;
            own = true;
          }
        },
        visitor(dimension: string) {
          return options.visitor?.(dimension) ?? null;
        },
      });
      let timer: NodeJS.Timeout | undefined;
      let late = false;
      try {
        const wait = Math.max(0, Math.min(timeoutMs, deadline - Date.now()));
        const data = await Promise.race([
          Promise.resolve().then(() => loader.load(Object.freeze({ ...attrs }), ctx)),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              late = true;
              reject(new Error(`it did not answer within ${wait / 1000} s`));
            }, wait);
          }),
        ]);
        states.set(key, { status: "loaded", data });
        tags.add(`plugin:${loader.plugin}`);
        for (const tag of declared) tags.add(`plugin:${loader.plugin}:${tag}`);
        // A personal block of the layout keeps every page of the site out of the cache.
        if (own && block.at.layout === true) notice(block, loader.plugin, "private");
      } catch (error) {
        failed = true;
        states.set(key, { status: "missing" });
        notice(block, loader.plugin, late ? "timeout" : "failed");
        options.warn?.(
          `The block "${type}" of "${loader.plugin}" on ${options.page.path} shows its fallback: its load failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        settled = true;
        clearTimeout(timer);
      }
    }),
  );

  return {
    state(node) {
      const key = blockDataKey(node.type, node.attrs);
      const state = states.get(key);
      if (state === undefined) {
        missed = true;
        // Rendered, never collected: a document the page shows by another way.
        notices.push({
          block: node.type,
          plugin: options.loaders.get(node.type)?.plugin ?? null,
          reason: "missing",
          source: null,
          field: null,
          layout: false,
        });
        return { status: "missing" };
      }
      if (state.status !== "loaded") return state;
      const appearance = (shown.get(key) ?? 0) + 1;
      shown.set(key, appearance);
      return { ...state, appearance };
    },
    tags,
    cacheable: () => !failed && !personal && !missed,
    missed: () => notices,
  };
}
