import { join } from "node:path";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { PluginContext } from "@coreleaf/plugin-kit";
import { type CollectionInput, EntryResponseSchema } from "@coreleaf/schema";
import { PERMISSIONS, type Permission, PluginPermissionsSchema } from "@coreleaf/schema/manifests";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEntriesService } from "./entries.ts";
import { createMediaService } from "./media.ts";
import { createPluginContext, PluginPermissionError } from "./plugin-context.ts";
import { temporaryFolders } from "./plugin-fixtures.test-data.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createLocalStorage } from "./storage.ts";

const collection = (slug: string): CollectionInput => ({
  slug,
  labels: { singular: slug, plural: slug },
  fields: [{ name: "title", label: "Title", type: "text" }],
});

/**
 * One denial per permission of the vocabulary (ADR 0034): the call a plugin
 * makes without the permission, and the permission the error must name.
 */
const DENIALS: Partial<Record<Permission, (context: PluginContext) => Promise<unknown>>> = {
  "content:read": (context) => context.content.list("posts"),
  "content:write": (context) => context.content.create("posts", { values: { title: "x" } }),
  "media:read": (context) => context.media.list(),
  "media:write": (context) => context.media.delete("00000000-0000-7000-8000-000000000000"),
  tables: (context) => context.tables.select("submissions", { id: "x" }),
  // A synchronous read: the async wrapper turns its throw into a rejection.
  settings: async (context) => context.settings.get("apiUrl"),
  jobs: (context) => context.jobs.enqueue("sendDigest"),
  "http:fetch": (context) => context.http.fetch("https://api.example.com/"),
  "mail:send": (context) =>
    context.mail.send({ to: ["owner@example.com"], subject: "Hi", text: "Hello" }),
  redirects: (context) => context.redirects.add({ source: "/old", destination: "/new" }),
};

/**
 * Permissions checked when the plugin is read or activated rather than by its
 * context, each with the test that refuses it: in `plugins.test.ts` unless
 * the file is named.
 */
const DENIED_AT_ACTIVATION: Partial<Record<Permission, string>> = {
  "api:routes": "refuses to activate a plugin with routes but without api:routes",
  "webhooks:incoming": "refuses to activate a plugin with webhooks but without webhooks:incoming",
  "forms:public": "refuses to activate a plugin with public forms but without forms:public",
  "render:head": "refuses to activate a plugin with a head but without render:head",
  "render:csp":
    "@coreleaf/schema manifest.test.ts: refuses the block's csp without the permission, and a permission no block uses",
  "cache:visitor": "refuses to activate a plugin with visitor dimensions but without cache:visitor",
  "admin:ui": "refuses to activate a plugin with admin code but without admin:ui",
  "content:define":
    "plugin-content-types.test.ts: refuses its content types without content:define",
};

/**
 * Permissions whose extension point comes in a later task of phase 4. The
 * list must be empty when the phase closes: each task moves its permissions
 * into `DENIALS`.
 */
const PENDING: readonly Permission[] = [];

describe("the permission vocabulary", () => {
  it("has a denial test for every permission, or lists it as pending", () => {
    const tested = [...Object.keys(DENIALS), ...Object.keys(DENIED_AT_ACTIVATION)];
    expect([...tested, ...PENDING].sort()).toEqual([...PERMISSIONS].sort());
    expect(tested.filter((permission) => PENDING.includes(permission as Permission))).toEqual([]);
  });
});

describe.each(testDialects())("a plugin's context on %s", (dialect) => {
  const folders = temporaryFolders();
  let test: TestDatabase;
  let make: (permissions: unknown) => PluginContext;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    const dir = folders.create();
    const registry = await createSchemaRegistry({
      database: test.database,
      collections: [collection("posts"), collection("pages")],
    });
    const entries = createEntriesService({ database: test.database, registry });
    const media = createMediaService({
      database: test.database,
      storage: createLocalStorage({ root: join(dir, "uploads") }),
      tempDir: join(dir, "tmp"),
      registry,
      images: null,
    });
    make = (permissions) =>
      createPluginContext({
        plugin: { name: "@acme/forms", version: "1.0.0", segment: "acme_forms" },
        permissions: PluginPermissionsSchema.parse(permissions),
        tables: {},
        database: test.database,
        entries,
        media,
        // The server's responders add profiles, routes and URLs; these stand in for them.
        respond: {
          entry: async (entry) => ({ ...entry, author: null, route: null }),
          media: async (item) => ({
            ...item,
            url: `/media/${item.storageKey}`,
            variants: [],
            createdBy: null,
          }),
        },
        // createPluginSettings gives these; plugin-settings.test.ts covers them.
        jobs: { enqueue: async () => ({ id: "job", created: true }) },
        settings: {
          get: () => "value",
          set: async () => {},
          secret: async () => "secret",
          secretStatus: async () => ({ source: "encrypted", available: true }),
          setSecret: async () => {},
        },
        logger: { info: () => {}, warn: () => {}, error: () => {} },
      });
  });
  afterEach(async () => {
    await test.dispose();
  });
  afterAll(() => {
    folders.dispose();
  });

  it.each(Object.entries(DENIALS))(
    "refuses %s to a plugin that did not declare it",
    async (permission, call) => {
      const error = await call(make({})).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PluginPermissionError);
      expect((error as PluginPermissionError).permission).toBe(permission);
      expect((error as Error).message).toMatch(
        `The plugin "@acme/forms" has no permission "${permission}"`,
      );
    },
  );

  it("limits content to the collections it lists, writing including reading", async () => {
    const context = make({
      "content:read": { collections: ["posts"] },
      "content:write": { collections: ["pages"] },
    });
    expect(await context.content.list("posts")).toEqual({ items: [], total: 0 });
    expect(await context.content.list("pages")).toEqual({ items: [], total: 0 });
    await expect(context.content.create("posts", { values: { title: "x" } })).rejects.toThrow(
      'has no permission "content:write" for the collection "posts"',
    );
    const reader = make({ "content:read": { collections: ["posts"] } });
    await expect(
      reader.content.get("pages", "00000000-0000-7000-8000-000000000000"),
    ).rejects.toThrow('has no permission "content:read" for the collection "pages"');
  });

  it("checks what a plugin asks of content.list", async () => {
    const context = make({ "content:read": { collections: ["posts"] } });
    await expect(context.content.list("posts", { limit: 1000 })).rejects.toThrow();
    await expect(context.content.list("posts", { visibleTo: null } as never)).rejects.toThrow();
  });

  it("gives entries and media in the REST API's shape, the contract of @coreleaf/schema", async () => {
    const context = make({ "content:write": { collections: ["posts"] }, "media:read": true });
    const created = await context.content.create("posts", { values: { title: "Hello" } });
    expect(EntryResponseSchema.parse(created)).toMatchObject({
      collection: "posts",
      values: { title: "Hello" },
      author: null,
      route: null,
    });
    const listed = await context.content.list("posts", { q: created.slug });
    expect(listed.total).toBe(1);
    expect(listed.items.map((item) => EntryResponseSchema.parse(item).id)).toEqual([created.id]);
    expect(
      EntryResponseSchema.parse(await context.content.trash("posts", created.id)),
    ).toMatchObject({ id: created.id });
    expect(await context.media.list({ q: "nothing" })).toEqual({ items: [], total: 0 });
    await expect(context.media.list({ limit: 101 })).rejects.toThrow();
  });

  it("grants media:read with media:write", async () => {
    expect(await make({ "media:write": true }).media.list()).toMatchObject({ items: [], total: 0 });
  });

  it("cannot reach the core's tables or another plugin's through its own", async () => {
    const context = make({ tables: true });
    await expect(context.tables.select("cms_users", { id: "x" })).rejects.toThrow(
      'No table "cms_users" in the plugin "@acme/forms"',
    );
    await expect(context.tables.select("cms_p_other_orders", { id: "x" })).rejects.toThrow(
      /No table/,
    );
  });

  it("gives a frozen context: a plugin cannot swap a service", () => {
    const context = make({});
    expect(Object.isFrozen(context)).toBe(true);
    expect(Object.isFrozen(context.content)).toBe(true);
  });
});
