import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execute, select } from "../internal/raw.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "../testing.ts";
import { describeCollection, describeSingleton } from "./describe.ts";
import { createTableSetStatements } from "./dialect.ts";
import { everyField, storeInfo } from "./fixtures.test-data.ts";

describe.each(testDialects())("generated tables on %s", (dialect) => {
  let test: TestDatabase;
  beforeEach(async () => {
    test = await openTestDatabase(dialect);
  });
  afterEach(async () => {
    await test.dispose();
  });

  async function create(set: ReturnType<typeof describeCollection>) {
    for (const statement of createTableSetStatements(dialect, set)) {
      await execute(test.database, statement);
    }
  }

  it("creates every table of a collection", async () => {
    const set = describeCollection(everyField);
    await create(set);
    for (const table of set.tables) {
      await expect(select(test.database, `select * from "${table.name}"`)).resolves.toEqual([]);
    }
  });

  it("creates every table of a singleton", async () => {
    const set = describeSingleton(storeInfo);
    await create(set);
    for (const table of set.tables) {
      await expect(select(test.database, `select * from "${table.name}"`)).resolves.toEqual([]);
    }
  });

  it("deletes the collection row and its join rows with the entry", async () => {
    await create(describeCollection(everyField));
    const now = dialect === "sqlite" ? String(Date.now()) : "now()";
    const id = "0193a3a0-0000-7000-8000-000000000001";
    await execute(
      test.database,
      `insert into cms_collections (slug, definition, hash, source, created_at, updated_at) values ('every-field', '{}', 'h', 'code', ${now}, ${now})`,
    );
    await execute(
      test.database,
      `insert into cms_entries (id, collection, slug, status, locale, created_at, updated_at) values ('${id}', 'every-field', 'a', 'draft', 'en', ${now}, ${now})`,
    );
    await execute(
      test.database,
      `insert into cms_c_every_field (entry_id, title) values ('${id}', 'A')`,
    );
    await execute(
      test.database,
      `insert into cms_c_every_field__colors (entry_id, value, position) values ('${id}', 'red', 0)`,
    );
    await execute(
      test.database,
      `insert into cms_c_every_field__related (entry_id, target_id, position) values ('${id}', '${id}', 0)`,
    );
    await execute(test.database, `delete from cms_entries where id = '${id}'`);
    for (const table of [
      "cms_c_every_field",
      "cms_c_every_field__colors",
      "cms_c_every_field__related",
    ]) {
      await expect(select(test.database, `select * from ${table}`)).resolves.toEqual([]);
    }
  });

  it("refuses duplicate values in a join table", async () => {
    await create(describeCollection(everyField));
    const now = dialect === "sqlite" ? String(Date.now()) : "now()";
    const id = "0193a3a0-0000-7000-8000-000000000002";
    await execute(
      test.database,
      `insert into cms_collections (slug, definition, hash, source, created_at, updated_at) values ('every-field', '{}', 'h', 'code', ${now}, ${now})`,
    );
    await execute(
      test.database,
      `insert into cms_entries (id, collection, slug, status, locale, created_at, updated_at) values ('${id}', 'every-field', 'b', 'draft', 'en', ${now}, ${now})`,
    );
    await execute(test.database, `insert into cms_c_every_field (entry_id) values ('${id}')`);
    const insert = (position: number) =>
      execute(
        test.database,
        `insert into cms_c_every_field__colors (entry_id, value, position) values ('${id}', 'red', ${position})`,
      );
    await insert(0);
    await expect(insert(1)).rejects.toThrow();
  });
});
