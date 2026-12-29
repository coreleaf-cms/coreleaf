import type { BetterAuthOptions } from "better-auth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executorOf } from "../session.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "../testing.ts";
import { authAdapter } from "./adapter.ts";
import { authSchemaOptions } from "./schema.ts";

/**
 * Pages of `findMany` never skip or repeat a row: ties on `sortBy`, and pages
 * asked for without any order, fall back to the id.
 */

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const IDS = [1, 2, 3, 4, 5, 6].map(id);

for (const dialect of testDialects()) {
  describe(`auth adapter order on ${dialect}`, () => {
    let test: TestDatabase;
    const adapter = () => authAdapter(test.database)(authSchemaOptions as BetterAuthOptions);

    beforeAll(async () => {
      test = await openTestDatabase(dialect);
      const executor = executorOf(test.database);
      const at = dialect === "sqlite" ? Date.now() : new Date().toISOString();
      // Inserted in the reverse order of their ids, all with the same name.
      for (const user of [...IDS].reverse()) {
        await executor.run(
          "INSERT INTO cms_users (id, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
          [user, "Same name", `${user}@example.com`, at, at],
        );
      }
    });
    afterAll(() => test.dispose());

    const pages = async (sortBy?: { field: string; direction: "asc" | "desc" }) => {
      const seen: string[] = [];
      for (let offset = 0; offset < IDS.length; offset += 2) {
        const rows = await adapter().findMany<{ id: string }>({
          model: "user",
          limit: 2,
          offset,
          ...(sortBy !== undefined && { sortBy }),
        });
        seen.push(...rows.map((row) => row.id));
      }
      return seen;
    };

    it("breaks ties on the sort field by id, in the same direction", async () => {
      expect(await pages({ field: "name", direction: "asc" })).toEqual(IDS);
      expect(await pages({ field: "name", direction: "desc" })).toEqual([...IDS].reverse());
    });

    it("orders pages by id when no order is asked for", async () => {
      expect(await pages()).toEqual(IDS);
    });
  });
}
