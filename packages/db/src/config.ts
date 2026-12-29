import { z } from "zod";

/** Where the database lives (ADR 0006). */
export const DatabaseConfigSchema = z.discriminatedUnion("dialect", [
  z.strictObject({
    dialect: z.literal("sqlite"),
    /** File path, or `:memory:` for a temporary database. */
    file: z.string().min(1),
  }),
  z.strictObject({
    dialect: z.literal("postgres"),
    url: z.url({ protocol: /^postgres(ql)?$/ }),
  }),
]);

export type DatabaseConfig = z.infer<typeof DatabaseConfigSchema>;

/**
 * Parses a database URL: `postgres://…` or `postgresql://…` for Postgres,
 * `sqlite:<path>` (or `sqlite::memory:`) for SQLite.
 */
export function parseDatabaseUrl(url: string): DatabaseConfig {
  if (url.startsWith("sqlite:")) {
    return DatabaseConfigSchema.parse({ dialect: "sqlite", file: url.slice("sqlite:".length) });
  }
  if (/^postgres(ql)?:\/\//.test(url)) {
    return DatabaseConfigSchema.parse({ dialect: "postgres", url });
  }
  throw new Error(`Unsupported database URL: use sqlite:<path> or postgres://… (got "${url}")`);
}
