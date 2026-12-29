import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { drizzleOf } from "./database.ts";
import { pingDatabase } from "./ping.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "./testing.ts";

describe.each(testDialects())("pingDatabase on %s", (dialect) => {
  let test: TestDatabase;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
  });
  afterEach(async () => {
    await test.dispose();
  });

  it("is true while the database answers", async () => {
    expect(await pingDatabase(test.database)).toBe(true);
  });

  it("is false, never an error, once the database is closed", async () => {
    const closed = await openTestDatabase(dialect);
    await closed.dispose();
    expect(await pingDatabase(closed.database)).toBe(false);
  });

  it("is false when the answer takes longer than the timeout", async () => {
    const handle = drizzleOf(test.database);
    if (handle.dialect !== "sqlite") return;
    // Work ahead on SQLite's queue delays the ping past its timeout.
    let release = (): void => {};
    void handle.queue(() => new Promise<void>((resolve) => (release = resolve)));
    expect(await pingDatabase(test.database, 20)).toBe(false);
    release();
  });
});
