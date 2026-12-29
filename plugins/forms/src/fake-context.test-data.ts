import type {
  MailMessageInput,
  PluginContext,
  PluginRow,
  PluginSelectOptions,
  PluginValue,
} from "@coreleaf/plugin-kit";

/** What a test sees of a fake context: its rows, its calls. */
export interface FakeContext {
  readonly context: PluginContext;
  readonly rows: Map<string, PluginRow[]>;
  readonly enqueued: { name: string; payload: unknown; key: string | undefined }[];
  readonly fetched: { url: string; init: RequestInit & { headers?: Record<string, string> } }[];
  /** The messages `context.mail.send` took, with their options. */
  readonly mailed: { message: MailMessageInput; keepUntil: Date | undefined }[];
  readonly selects: { table: string; after: PluginRow | undefined }[];
  readonly settings: Map<string, unknown>;
  readonly secrets: Map<string, string>;
  readonly logs: string[];
}

const compare = (a: PluginValue | undefined, b: PluginValue | undefined) =>
  String(a ?? "") < String(b ?? "") ? -1 : String(a ?? "") > String(b ?? "") ? 1 : 0;

/**
 * A plugin context for the forms plugin's tests: its tables in memory, with
 * the repository's filters, orders and pages (equality, then the order's
 * columns, rows after `after`), its settings and secrets in maps, and the
 * jobs and requests it makes recorded.
 */
export function fakeContext(
  options: {
    answer?: (url: string) => Response;
    entryPaths?: Record<string, string>;
    /** Rows a table gives without being stored, made on demand. */
    generated?: Record<string, (index: number) => PluginRow>;
    generatedCount?: number;
    /** Makes `context.mail.send` throw, as the core does without a transport. */
    mailFails?: boolean;
  } = {},
): FakeContext {
  const rows = new Map<string, PluginRow[]>();
  const enqueued: FakeContext["enqueued"] = [];
  const fetched: FakeContext["fetched"] = [];
  const mailed: FakeContext["mailed"] = [];
  const selects: FakeContext["selects"] = [];
  const settings = new Map<string, unknown>();
  const secrets = new Map<string, string>();
  const logs: string[] = [];
  const table = (name: string) => {
    const list = rows.get(name) ?? [];
    rows.set(name, list);
    return list;
  };
  const matches = (row: PluginRow, where: PluginRow) =>
    Object.entries(where).every(([column, value]) => row[column] === value);

  function select(name: string, where: PluginRow, opts: PluginSelectOptions = {}): PluginRow[] {
    selects.push({ table: name, after: opts.after });
    const make = options.generated?.[name];
    const by = opts.order?.columns ?? ["id"];
    const sign = opts.order?.direction === "desc" ? -1 : 1;
    const limit = opts.limit ?? 100;
    if (make !== undefined) {
      // Made in order, from the one after `after`: a stream that never sits in memory.
      const count = options.generatedCount ?? 0;
      const start = opts.after === undefined ? 0 : Number(String(opts.after["id"]).slice(-12)) + 1;
      const made: PluginRow[] = [];
      for (let i = start; i < count && made.length < limit; i += 1) made.push(make(i));
      return made;
    }
    const sorted = table(name)
      .filter((row) => matches(row, where))
      .sort((a, b) => {
        for (const column of by) {
          const order = compare(a[column], b[column]);
          if (order !== 0) return order * sign;
        }
        return 0;
      });
    const after = opts.after;
    const from =
      after === undefined
        ? sorted
        : sorted.filter(
            (row) => by.map((c) => compare(row[c], after[c])).find((o) => o !== 0) === sign,
          );
    return from.slice(0, limit).map((row) => ({ ...row }));
  }

  const context: PluginContext = {
    plugin: { name: "@coreleaf/plugin-forms", version: "0.1.0" },
    logger: {
      info: (message) => void logs.push(message),
      warn: (message) => void logs.push(message),
      error: (message) => void logs.push(message),
    },
    links: { entryPath: async (id) => options.entryPaths?.[id] ?? null },
    jobs: {
      async enqueue(name, payload, opts) {
        enqueued.push({ name, payload, key: opts?.key });
        return { id: `job-${enqueued.length}`, created: true };
      },
    },
    http: {
      async fetch(url, init) {
        fetched.push({ url: String(url), init: init as never });
        return options.answer?.(String(url)) ?? new Response(null, { status: 204 });
      },
    },
    mail: {
      async send(message, opts) {
        if (options.mailFails === true) throw new Error("No mail transport is configured");
        mailed.push({ message, keepUntil: opts?.keepUntil });
      },
    },
    redirects: {
      list: async () => [],
      add: async () => never(),
      update: async () => never(),
      remove: async () => false,
    },
    pages: { invalidate: () => {} },
    settings: {
      get: (name) => settings.get(name) ?? null,
      async set(values) {
        for (const [name, value] of Object.entries(values)) settings.set(name, value);
      },
      async secret(name) {
        const value = secrets.get(name);
        if (value === undefined) throw new Error(`The secret "${name}" is not configured`);
        return value;
      },
      async secretStatus(name) {
        return secrets.has(name)
          ? { source: "encrypted", available: true }
          : { source: null, available: false };
      },
      async setSecret(name, value) {
        secrets.set(name, value);
      },
    },
    tables: {
      async insert(name, row) {
        table(name).push({ ...row });
      },
      select: async (name, where, opts) => select(name, where, opts),
      count: async (name, where) => table(name).filter((row) => matches(row, where)).length,
      async update(name, where, values) {
        const found = table(name).filter((row) => matches(row, where));
        for (const row of found) Object.assign(row, values);
        return found.length;
      },
      async delete(name, where, opts) {
        const below = opts?.below;
        const [column, limit] = below === undefined ? [] : (Object.entries(below)[0] ?? []);
        const list = table(name);
        const kept = list.filter(
          (row) =>
            !(matches(row, where) && (column === undefined || compare(row[column], limit) < 0)),
        );
        rows.set(name, kept);
        return list.length - kept.length;
      },
    },
    content: {
      list: async () => never(),
      get: async () => never(),
      create: async () => never(),
      update: async () => never(),
      trash: async () => never(),
    },
    media: {
      list: async () => never(),
      get: async () => never(),
      updateAlt: async () => never(),
      delete: async () => never(),
    },
  };
  return { context, rows, enqueued, fetched, mailed, selects, settings, secrets, logs };
}

function never(): never {
  throw new Error("The forms plugin does not use this");
}
