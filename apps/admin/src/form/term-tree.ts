/** What the tree needs of a term. */
export interface TreeTerm {
  id: string;
  name: string;
  parent: string | null;
  position: number | null;
}

/**
 * The terms in reading order, each with its depth: children under their
 * parent, siblings by position and then by name. A term whose parent is not
 * in the list shows at the top level.
 */
export function termRows<T extends TreeTerm>(terms: readonly T[]): { term: T; depth: number }[] {
  const ids = new Set(terms.map((term) => term.id));
  const children = new Map<string | null, T[]>();
  for (const term of terms) {
    const parent = term.parent !== null && ids.has(term.parent) ? term.parent : null;
    children.set(parent, [...(children.get(parent) ?? []), term]);
  }
  const order = (a: T, b: T) =>
    (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) ||
    a.name.localeCompare(b.name);
  const rows: { term: T; depth: number }[] = [];
  const seen = new Set<string>();
  const visit = (parent: string | null, depth: number) => {
    for (const term of [...(children.get(parent) ?? [])].sort(order)) {
      if (seen.has(term.id)) continue;
      seen.add(term.id);
      rows.push({ term, depth });
      visit(term.id, depth + 1);
    }
  };
  visit(null, 0);
  return rows;
}

/** The ids of a term and everything under it: what cannot be its parent. */
export function withDescendants(terms: readonly TreeTerm[], id: string): Set<string> {
  const found = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const term of terms) {
      if (term.parent !== null && found.has(term.parent) && !found.has(term.id)) {
        found.add(term.id);
        grew = true;
      }
    }
  }
  return found;
}
