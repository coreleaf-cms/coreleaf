import type { RichTextContext } from "./rich-text.ts";

/**
 * Node and mark types rendered without a component, counted per type instead
 * of logged per request: a block of a removed plugin on a popular page would
 * otherwise write a line for every visit. Settings → System shows them with
 * the theme's other notices (task 2).
 */
export interface UnknownType {
  readonly kind: "node" | "mark";
  readonly type: string;
  readonly count: number;
  /** The last path where it was found. */
  readonly lastPath: string;
}

export interface UnknownTypeLog {
  /** The `onUnknown` callback for rendering the page at `path`. */
  forPath(path: string): NonNullable<RichTextContext["onUnknown"]>;
  /** Every type seen, most frequent first. */
  entries(): UnknownType[];
}

/** At most this many types are kept; past it, new ones are not added. */
export const MAX_UNKNOWN_TYPES = 200;

export function createUnknownTypeLog(): UnknownTypeLog {
  const seen = new Map<
    string,
    { kind: "node" | "mark"; type: string; count: number; lastPath: string }
  >();
  return {
    forPath: (path) => (kind, type) => {
      const key = `${kind}:${type}`;
      const entry = seen.get(key);
      if (entry !== undefined) {
        entry.count += 1;
        entry.lastPath = path;
      } else if (seen.size < MAX_UNKNOWN_TYPES) {
        seen.set(key, { kind, type, count: 1, lastPath: path });
      }
    },
    entries: () =>
      [...seen.values()]
        .map((entry) => ({ ...entry }))
        .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
  };
}
