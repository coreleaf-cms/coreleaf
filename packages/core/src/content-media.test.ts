import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findMediaReferences, insertMedia, sessionOf, uuidv7 } from "@coreleaf/db";
import {
  executeTestStatement,
  openTestDatabase,
  type TestDatabase,
  testDialects,
} from "@coreleaf/db/testing";
import type { CollectionInput, SingletonInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { createEntriesService } from "./entries.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createSingletonsService } from "./singletons.ts";

/** The one-time registration of media used in already stored rich text (ADR 0022). */

const notes: CollectionInput = {
  slug: "notes",
  labels: { singular: "Note", plural: "Notes" },
  fields: [
    { name: "title", label: "Title", type: "text" },
    { name: "body", label: "Body", type: "richText" },
  ],
};
const about: SingletonInput = {
  slug: "about",
  label: "About",
  fields: [{ name: "story", label: "Story", type: "richText" }],
};

const actor = { actor: SYSTEM_ACTOR };
const doc = (media: string) => ({
  type: "doc" as const,
  version: 1 as const,
  content: [{ type: "image", attrs: { media, alt: "" } }],
});

describe.each(testDialects())("content media of stored documents on %s", (dialect) => {
  let test: TestDatabase;
  let snapshots: string;
  let logs: string[];

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    snapshots = mkdtempSync(join(tmpdir(), "cms-content-media-"));
    logs = [];
  });
  afterEach(async () => {
    await test.dispose();
    rmSync(snapshots, { recursive: true, force: true });
  });

  const boot = () =>
    createSchemaRegistry({
      database: test.database,
      collections: [notes],
      singletons: [about],
      snapshotDirectory: snapshots,
      logger: { info: (message) => logs.push(message), warn: (message) => logs.push(message) },
    });

  async function addMedia(): Promise<string> {
    const id = uuidv7();
    await insertMedia(sessionOf(test.database), {
      id,
      storageKey: `${id}.png`,
      filename: "a.png",
      mime: "image/png",
      size: 1,
      width: null,
      height: null,
      alt: null,
      checksum: null,
      storage: "local",
      variants: null,
      variantsRecipe: null,
      createdBy: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    return id;
  }

  it("registers them once, resuming a stopped run", async () => {
    const registry = await boot();
    const entries = createEntriesService({ database: test.database, registry });
    const singletons = createSingletonsService({ database: test.database, registry });
    const media = [await addMedia(), await addMedia(), await addMedia()] as const;
    for (const id of media.slice(0, 2)) {
      await entries.create("notes", { values: { title: id, body: doc(id) } }, actor);
    }
    await singletons.update("about", { values: { story: doc(media[2]) } }, actor);
    // As a database from before the table: documents stored, nothing registered.
    await executeTestStatement(test.database, "DELETE FROM cms_content_media");

    const used = async (id: string) => {
      const found = await findMediaReferences(sessionOf(test.database), id, []);
      return found.entries.length + found.singletons.length;
    };
    const stop = () => Promise.reject(new Error("stopped"));
    await expect(registry.indexContentMedia({ batchSize: 1, afterBatch: stop })).rejects.toThrow(
      "stopped",
    );
    expect((await Promise.all(media.map(used))).reduce((a, b) => a + b)).toBe(1);

    const next = await boot();
    expect(await next.indexContentMedia({ batchSize: 1 })).toBe(2);
    expect(await Promise.all(media.map(used))).toEqual([1, 1, 1]);
    expect(logs.some((line) => line.includes("resuming"))).toBe(true);

    // A second start has nothing to do and says nothing.
    logs = [];
    expect(await (await boot()).indexContentMedia()).toBeNull();
    expect(logs).toEqual([]);
  });

  it("is recorded as done on a new database, in silence", async () => {
    const registry = await boot();
    expect(await registry.indexContentMedia()).toBe(0);
    expect(await registry.indexContentMedia()).toBeNull();
    expect(logs).toEqual([]);
  });
});
