import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { CORE_MIGRATIONS_TABLE } from "../../names.ts";

const MIGRATIONS = fileURLToPath(new URL("../../../migrations/postgres", import.meta.url));

export type PostgresDrizzle = ReturnType<typeof drizzle>;

export function openPostgres(url: string) {
  const client = postgres(url, { onnotice: () => {} });
  const db = drizzle({ client });
  return {
    db,
    client,
    migrate: async (): Promise<void> => {
      await migrate(db, {
        migrationsFolder: MIGRATIONS,
        migrationsTable: CORE_MIGRATIONS_TABLE,
        migrationsSchema: "public",
      });
    },
    close: async (): Promise<void> => {
      await client.end({ timeout: 5 });
    },
  };
}
