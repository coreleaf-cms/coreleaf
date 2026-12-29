/** What the tree needs of an entry. */
export interface TreeEntry {
  id: string;
  parent: string | null;
  position: number | null;
  createdAt: string;
}

export interface TreeNode<T extends TreeEntry> {
  entry: T;
  children: TreeNode<T>[];
}

/** Siblings in the server's order: position (none last), then creation, then id. */
function compare(a: TreeEntry, b: TreeEntry): number {
  if (a.position !== b.position) {
    if (a.position === null) return 1;
    if (b.position === null) return -1;
    return a.position - b.position;
  }
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The entries as a tree. An entry whose parent is not among them (in the
 * trash, or not loaded) shows at the top, so nothing is hidden.
 */
export function buildTree<T extends TreeEntry>(entries: readonly T[]): TreeNode<T>[] {
  const nodes = new Map(
    entries.map((entry) => [entry.id, { entry, children: [] as TreeNode<T>[] }]),
  );
  const roots: TreeNode<T>[] = [];
  for (const node of nodes.values()) {
    const parent = node.entry.parent === null ? undefined : nodes.get(node.entry.parent);
    (parent?.children ?? roots).push(node);
  }
  const sort = (list: TreeNode<T>[]) => {
    list.sort((a, b) => compare(a.entry, b.entry));
    for (const node of list) sort(node.children);
  };
  sort(roots);
  return roots;
}

/** The ids of an entry and everything under it. */
export function subtreeIds<T extends TreeEntry>(
  roots: readonly TreeNode<T>[],
  id: string,
): Set<string> {
  const found = new Set<string>();
  const collect = (node: TreeNode<T>) => {
    found.add(node.entry.id);
    for (const child of node.children) collect(child);
  };
  const walk = (list: readonly TreeNode<T>[]): boolean =>
    list.some((node) => {
      if (node.entry.id !== id) return walk(node.children);
      collect(node);
      return true;
    });
  walk(roots);
  return found;
}

/** Every node with its depth, in reading order. */
export function flatten<T extends TreeEntry>(
  roots: readonly TreeNode<T>[],
  depth = 0,
): { entry: T; depth: number }[] {
  return roots.flatMap((node) => [
    { entry: node.entry, depth },
    ...flatten(node.children, depth + 1),
  ]);
}

/** Where an entry may move: any entry but itself and its descendants. */
export function parentChoices<T extends TreeEntry>(
  roots: readonly TreeNode<T>[],
  id: string,
): { entry: T; depth: number }[] {
  const excluded = subtreeIds(roots, id);
  return flatten(roots).filter(({ entry }) => !excluded.has(entry.id));
}
