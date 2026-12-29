import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANONYMOUS_ACTOR, SYSTEM_ACTOR, userActor } from "./access.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createSingletonsService, type SingletonsService } from "./singletons.ts";

/** Internal fields (ADR 0043): kept from the public, given to those who edit. */
describe.each(testDialects())("internal fields on %s", (dialect) => {
  let test: TestDatabase;
  let entries: EntriesService;
  let singletons: SingletonsService;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    const registry = await createSchemaRegistry({
      database: test.database,
      collections: [
        {
          slug: "notes",
          labels: { singular: "Note", plural: "Notes" },
          fields: [
            { name: "title", label: "Title", type: "text", required: true },
            { name: "secret", label: "Secret", type: "text", public: false },
          ],
        },
      ],
      singletons: [
        {
          slug: "contact",
          label: "Contact",
          fields: [
            { name: "email", label: "Email", type: "text" },
            { name: "notes", label: "Notes", type: "text", public: false },
          ],
        },
      ],
    });
    entries = createEntriesService({ database: test.database, registry });
    singletons = createSingletonsService({ database: test.database, registry });
  });
  afterEach(async () => {
    await test.dispose();
  });

  const editor = { actor: userActor("00000000-0000-7000-8000-000000000001", "editor") };
  const author = { actor: userActor("00000000-0000-7000-8000-000000000002", "author") };
  const anonymous = { actor: ANONYMOUS_ACTOR };
  const system = { actor: SYSTEM_ACTOR };

  it("leaves an entry's internal values out for the public, and gives them to editors and the system", async () => {
    const note = await entries.create(
      "notes",
      { values: { title: "Hello", secret: "only editors" }, status: "published" },
      system,
    );
    expect((await entries.get("notes", note.id, anonymous)).values).toEqual({ title: "Hello" });
    const listed = await entries.list("notes", {}, anonymous);
    expect(listed.items.map((item) => item.values)).toEqual([{ title: "Hello" }]);
    for (const reader of [editor, author, system]) {
      expect((await entries.get("notes", note.id, reader)).values).toEqual({
        title: "Hello",
        secret: "only editors",
      });
    }
    // A preview shows the page as the public sees it, whoever asks.
    const preview = await entries.preview("notes", note.id, { values: { title: "Hi" } }, editor);
    expect(preview.values).toEqual({ title: "Hi" });
  });

  it("does not let the public filter by an internal field", async () => {
    await expect(
      entries.list("notes", { filters: { "filter.secret": "x" } }, anonymous),
    ).rejects.toThrow(/not filterable/);
  });

  it("leaves a singleton's internal values out for those who cannot edit singletons", async () => {
    await singletons.update("contact", { values: { email: "a@b.c", notes: "call first" } }, system);
    expect((await singletons.get("contact", anonymous)).values).toEqual({ email: "a@b.c" });
    expect((await singletons.get("contact", author)).values).toEqual({ email: "a@b.c" });
    expect((await singletons.get("contact", editor)).values).toEqual({
      email: "a@b.c",
      notes: "call first",
    });
  });
});
