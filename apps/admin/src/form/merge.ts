import type { Values } from "@coreleaf/schema";

/**
 * A three-way merge by field. Each top-level key is one unit: a rich text
 * document or a multiple group is one field, whatever changed inside it.
 */
export interface Merge {
  /** Keys I changed since `base`. */
  mine: string[];
  /** Keys they changed since `base`. */
  theirs: string[];
  /** Keys we both changed, to different values: the merge is not possible. */
  overlap: string[];
  /** `theirs` with my changes on top; only meaningful when `overlap` is empty. */
  merged: Values;
}

/** Equal as JSON values, with keys in any order and `undefined` as `null`. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === undefined || a === null || b === undefined || b === null) {
    return (a ?? null) === (b ?? null);
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => sameValue(item, b[i]))
    );
  }
  if (typeof a === "object" && typeof b === "object") {
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    return [...keys].every((key) => sameValue(left[key], right[key]));
  }
  return a === b;
}

const changed = (from: Values, to: Values, keys: readonly string[]) =>
  keys.filter((key) => !sameValue(from[key], to[key]));

/**
 * Merges my edits of `base` with their save of it. `base` is the version I
 * started from, `mine` what I have now, `theirs` the latest version.
 */
export function mergeByField(
  keys: readonly string[],
  base: Values,
  mine: Values,
  theirs: Values,
): Merge {
  const changedByMe = changed(base, mine, keys);
  const changedByThem = changed(base, theirs, keys);
  const overlap = changedByMe.filter(
    (key) => changedByThem.includes(key) && !sameValue(mine[key], theirs[key]),
  );
  const merged: Values = { ...theirs };
  for (const key of changedByMe) merged[key] = mine[key] ?? null;
  return { mine: changedByMe, theirs: changedByThem, overlap, merged };
}
