import { findRoute, sessionOf, slugHistory } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { CollectionInput, SingletonInput, TaxonomyInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { ConflictError, MigrationError } from "./errors.ts";
import { readLocaleSettings } from "./locales.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createSettingsRegistry, createSettingsService, type SettingsService } from "./settings.ts";
import { createSingletonsService, type SingletonsService } from "./singletons.ts";
import { siteLocaleEffect } from "./site-locale.ts";
import { createTermsService } from "./terms.ts";

const posts: CollectionInput = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [{ name: "title", label: "Title", type: "text", required: true }],
  routing: { pattern: "/:slug" },
};
const contact: SingletonInput = {
  slug: "contact",
  label: "Contact",
  fields: [
    { name: "email", label: "Email", type: "text" },
    {
      name: "social",
      label: "Social",
      type: "group",
      multiple: true,
      fields: [{ name: "url", label: "URL", type: "text", required: true }],
    },
  ],
};
const tags: TaxonomyInput = { slug: "tags", labels: { singular: "Tag", plural: "Tags" } };
const system = { actor: SYSTEM_ACTOR };
const SPANISH = { defaultLocale: "es-MX", enabledLocales: ["es-MX"] };

describe.each(testDialects())("the site's language on %s", (dialect) => {
  let test: TestDatabase;
  let entries: EntriesService;
  let singletons: SingletonsService;
  let settings: SettingsService;
  let terms: ReturnType<typeof createTermsService>;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    const registry = await createSchemaRegistry({
      database: test.database,
      collections: [posts],
      singletons: [contact],
      taxonomies: [tags],
    });
    terms = createTermsService({ database: test.database, registry });
    entries = createEntriesService({ database: test.database, registry });
    singletons = createSingletonsService({ database: test.database, registry });
    settings = createSettingsService({
      database: test.database,
      settings: createSettingsRegistry(),
      env: {},
      effects: { defaultLocale: siteLocaleEffect(test.database, () => registry) },
    });
  });
  afterEach(async () => {
    await test.dispose();
  });

  it("moves the content to the new language once confirmed, routes and singletons included", async () => {
    const hello = await entries.create(
      "posts",
      { values: { title: "Hello" }, status: "published" },
      system,
    );
    await entries.update("posts", hello.id, { slug: "hola" }, system);
    const draft = await entries.create("posts", { values: { title: "Draft" } }, system);
    await entries.trash("posts", draft.id, system);
    await singletons.update(
      "contact",
      { values: { email: "a@example.com", social: [{ url: "https://example.com" }] } },
      system,
    );

    const refused = await settings.update(SPANISH, system).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(MigrationError);
    expect((refused as MigrationError).result).toEqual({
      status: "needsConfirmation",
      locale: { from: "en", to: "es-MX", entries: 2, singletons: 1 },
    });
    // Nothing changed.
    expect((await readLocaleSettings(sessionOf(test.database))).defaultLocale).toBe("en");
    expect((await entries.get("posts", hello.id, system)).locale).toBe("en");

    await settings.update(SPANISH, { ...system, confirm: true });
    const session = sessionOf(test.database);
    expect(await readLocaleSettings(session)).toEqual(SPANISH);
    expect((await entries.get("posts", hello.id, system)).locale).toBe("es-MX");
    expect((await entries.get("posts", draft.id, system)).locale).toBe("es-MX");
    await expect(findRoute(session, "es-MX", "/hola")).resolves.toMatchObject({
      entryId: hello.id,
    });
    await expect(findRoute(session, "en", "/hola")).resolves.toBeNull();
    expect(await slugHistory(session, { type: "entry", id: hello.id })).toMatchObject([
      { slug: "hello", locale: "es-MX" },
    ]);
    await expect(singletons.get("contact", system)).resolves.toMatchObject({
      locale: "es-MX",
      exists: true,
      values: { email: "a@example.com", social: [{ url: "https://example.com" }] },
    });
    // Back to English: everything follows again.
    await settings.update(
      { defaultLocale: "en", enabledLocales: ["en"] },
      { ...system, confirm: true },
    );
    expect((await entries.get("posts", hello.id, system)).locale).toBe("en");
  });

  it("moves term pages too, on a site without entries", async () => {
    await terms.create("tags", { name: "News" }, system);
    await settings.update(SPANISH, { ...system, confirm: true });
    const session = sessionOf(test.database);
    await expect(findRoute(session, "es-MX", "/tags/news")).resolves.toMatchObject({
      kind: "term",
    });
    await expect(findRoute(session, "en", "/tags/news")).resolves.toBeNull();
  });

  it("changes nothing else when the site has no content", async () => {
    await settings.update(SPANISH, system);
    expect(await readLocaleSettings(sessionOf(test.database))).toEqual(SPANISH);
    const created = await entries.create("posts", { values: { title: "Hola" } }, system);
    expect(created.locale).toBe("es-MX");
  });

  it("refuses content in more than one language, until multilingual content exists", async () => {
    await entries.create("posts", { values: { title: "Hello" } }, system);
    await settings.update(
      { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      { ...system, confirm: true },
    );
    await entries.create("posts", { values: { title: "Bonjour" }, locale: "fr" }, system);
    await expect(settings.update(SPANISH, { ...system, confirm: true })).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect((await readLocaleSettings(sessionOf(test.database))).defaultLocale).toBe("en");
  });
});
