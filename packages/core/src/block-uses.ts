import { type Database, richTextDefinitions, richTextRows, sessionOf } from "@coreleaf/db";

export const BLOCK_USES_BATCH = 500;

/** Whether a stored document holds a node of one of `types`, at any depth. */
export function holdsNodeType(document: unknown, types: ReadonlySet<string>): boolean {
  const stack: unknown[] = [document];
  while (stack.length > 0) {
    const node = stack.pop();
    if (typeof node !== "object" || node === null) continue;
    const { type, content } = node as { type?: unknown; content?: unknown };
    if (typeof type === "string" && types.has(type)) return true;
    if (Array.isArray(content)) stack.push(...content);
  }
  return false;
}

/**
 * How many entries (and singleton locales) use the block types of each
 * plugin, in their stored rich text (ADR 0036): a walk in batches, like the
 * registration of media in rich text, that only reads.
 */
export async function countBlockUses(
  database: Database,
  plugins: ReadonlyMap<string, ReadonlySet<string>>,
  batchSize = BLOCK_USES_BATCH,
): Promise<Map<string, number>> {
  const counts = new Map([...plugins.keys()].map((name) => [name, 0]));
  if (plugins.size === 0) return counts;
  const session = sessionOf(database);
  for (const definition of await richTextDefinitions(session)) {
    let after: string | null = null;
    for (;;) {
      const rows = await richTextRows(session, definition, after, batchSize, { lock: false });
      if (rows.length === 0) break;
      for (const row of rows) {
        const documents = Object.values(row.values);
        for (const [name, types] of plugins) {
          if (documents.some((document) => holdsNodeType(document, types))) {
            counts.set(name, (counts.get(name) ?? 0) + 1);
          }
        }
      }
      after = rows.at(-1)?.owner ?? null;
      if (rows.length < batchSize) break;
    }
  }
  return counts;
}
