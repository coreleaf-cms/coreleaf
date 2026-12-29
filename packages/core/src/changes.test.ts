import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { CollectionInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { type ChangeEventMap, type ChangeEventName, createChangeEvents } from "./changes.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { createSchemaRegistry, type SchemaRegistry } from "./registry.ts";
import { createSettingsRegistry, createSettingsService } from "./settings.ts";
import { createSingletonsService } from "./singletons.ts";
import { createTermsService } from "./terms.ts";

const system = { actor: SYSTEM_ACTOR };

const notes: CollectionInput = {
  slug: "notes",
  labels: { singular: "Note", plural: "Notes" },
  fields: [{ name: "title", label: "Title", type: "text", required: true }],
  supports: { hierarchical: true },
  routing: { pattern: "/notes/:path" },
};

describe("createChangeEvents", () => {
  it("tells every listener, and a listener that throws stops no other", () => {
    const error = vi.fn();
    const changes = createChangeEvents({ error });
    const seen: string[] = [];
    changes.listen(() => {
      throw new Error("boom");
    });
    const stop = changes.listen((name) => void seen.push(name));
    changes.emit("singleton:changed", { slug: "contact" });
    stop();
    changes.emit("singleton:changed", { slug: "contact" });
    expect(seen).toEqual(["singleton:changed"]);
    // The failing listener stays: each event logs its failure.
    expect(error).toHaveBeenCalledTimes(2);
  });
});

describe.each(testDialects())("change events on %s", (dialect) => {
  let test: TestDatabase;
  let registry: SchemaRegistry;
  let entries: EntriesService;
  let events: [ChangeEventName, ChangeEventMap[ChangeEventName]][];
  const changes = () => {
    const bus = createChangeEvents();
    bus.listen((name, event) => void events.push([name, event]));
    return bus;
  };

  beforeEach(async () => {
    events = [];
    test = await openTestDatabase(dialect);
    registry = await createSchemaRegistry({
      database: test.database,
      collections: [notes],
      changes: changes(),
    });
    entries = createEntriesService({ database: test.database, registry, changes: changes() });
  });
  afterEach(async () => {
    await test.dispose();
  });

  const entryEvents = () => events.filter(([name]) => name === "entries:changed");

  it("tells nothing while a draft stays a draft: ten saves, no event", async () => {
    const draft = await entries.create("notes", { values: { title: "Draft" } }, system);
    for (let i = 0; i < 10; i += 1) {
      await entries.update("notes", draft.id, { values: { title: `Draft ${i}` } }, system);
    }
    await entries.trash("notes", draft.id, system);
    await entries.restore("notes", draft.id, system);
    await entries.deletePermanently("notes", draft.id, system);
    expect(entryEvents()).toEqual([]);
  });

  it("tells when the site shows the entry before or after: publish, edit, unpublish, trash, delete", async () => {
    const note = await entries.create("notes", { values: { title: "Note" } }, system);
    const once = { collection: "notes", ids: [note.id] };
    await entries.update("notes", note.id, { status: "published" }, system);
    expect(entryEvents()).toEqual([["entries:changed", once]]);
    await entries.update("notes", note.id, { values: { title: "Edited" } }, system);
    await entries.update("notes", note.id, { status: "draft" }, system);
    // A draft again: its next save tells nothing.
    await entries.update("notes", note.id, { values: { title: "Quiet" } }, system);
    expect(entryEvents()).toHaveLength(3);

    const published = await entries.create(
      "notes",
      { values: { title: "Live" }, status: "published" },
      system,
    );
    await entries.trash("notes", published.id, system);
    expect(entryEvents().slice(3)).toEqual([
      ["entries:changed", { collection: "notes", ids: [published.id] }],
      ["entries:changed", { collection: "notes", ids: [published.id] }],
    ]);
    // In the trash, the site no longer shows it: deleting it for good tells nothing.
    await entries.deletePermanently("notes", published.id, system);
    expect(entryEvents()).toHaveLength(5);
  });

  it("tells a move with every entry whose path changed", async () => {
    const parent = await entries.create(
      "notes",
      { values: { title: "Parent" }, status: "published" },
      system,
    );
    const child = await entries.create(
      "notes",
      { values: { title: "Child" }, status: "published" },
      system,
    );
    const grandchild = await entries.create(
      "notes",
      { values: { title: "Grandchild" }, status: "published", parent: child.id },
      system,
    );
    events = [];
    const current = await entries.get("notes", child.id, system);
    await entries.move(
      "notes",
      child.id,
      { parentId: parent.id, expectedVersion: current.version },
      { ...system, confirm: true },
    );
    expect(entryEvents()).toEqual([
      ["entries:changed", { collection: "notes", ids: [child.id, grandchild.id] }],
    ]);
  });

  it("tells a term's changes, a singleton's, the settings stored and a definition's, never a dry run", async () => {
    await registry.taxonomies.create(
      { slug: "moods", labels: { singular: "Mood", plural: "Moods" } },
      system,
    );
    expect(events).toEqual([["definitions:changed", {}]]);
    events = [];
    await registry.taxonomies.update(
      "moods",
      { slug: "moods", labels: { singular: "Feeling", plural: "Feelings" } },
      { ...system, dryRun: true },
    );
    expect(events).toEqual([]);

    const terms = createTermsService({ database: test.database, registry, changes: changes() });
    const calm = await terms.create("moods", { name: "Calm" }, system);
    await terms.update("moods", calm.id, { name: "Serene" }, system);
    await terms.delete("moods", calm.id, system);
    expect(events).toEqual([
      ["term:changed", { taxonomy: "moods", id: calm.id }],
      ["term:changed", { taxonomy: "moods", id: calm.id }],
      ["term:changed", { taxonomy: "moods", id: calm.id }],
    ]);

    events = [];
    await registry.singletons.create(
      {
        slug: "contact",
        label: "Contact",
        fields: [{ name: "email", label: "Email", type: "text" }],
      },
      system,
    );
    const singletons = createSingletonsService({
      database: test.database,
      registry,
      changes: changes(),
    });
    await singletons.update("contact", { values: { email: "a@example.com" } }, system);
    expect(events).toEqual([
      ["definitions:changed", {}],
      ["singleton:changed", { slug: "contact" }],
    ]);

    events = [];
    const settings = createSettingsService({
      database: test.database,
      settings: createSettingsRegistry(),
      env: {},
      changes: changes(),
    });
    await settings.update({ siteName: "Leaf", "reading.perPage": 5 }, system);
    expect(events).toEqual([["settings:changed", { keys: ["reading.perPage", "siteName"] }]]);
  });
});
