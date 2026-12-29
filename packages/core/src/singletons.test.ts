import { sessionOf } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { SingletonInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { NotFoundError, ValidationError } from "./errors.ts";
import { writeLocaleSettings } from "./locales.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createSingletonsService, type SingletonsService } from "./singletons.ts";

const contact: SingletonInput = {
  slug: "contact",
  label: "Contact",
  fields: [
    { name: "email", label: "Email", type: "text", required: true },
    { name: "phone", label: "Phone", type: "text" },
    { name: "open", label: "Open", type: "boolean", default: true },
    {
      name: "social",
      label: "Social",
      type: "group",
      multiple: true,
      fields: [{ name: "url", label: "URL", type: "text", required: true }],
    },
  ],
};

const NOW = "2026-12-04T12:00:00.000Z";

describe.each(testDialects())("singletons on %s", (dialect) => {
  let test: TestDatabase;
  let singletons: SingletonsService;

  async function boot(definition: SingletonInput = contact) {
    const registry = await createSchemaRegistry({
      database: test.database,
      singletons: [definition],
    });
    return createSingletonsService({ database: test.database, registry, now: () => new Date(NOW) });
  }

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    singletons = await boot();
  });
  afterEach(async () => {
    await test.dispose();
  });

  it("returns defaults for a locale without data", async () => {
    await expect(singletons.get("contact", { actor: SYSTEM_ACTOR })).resolves.toEqual({
      slug: "contact",
      locale: "en",
      values: { email: null, phone: null, open: true, social: [] },
      exists: false,
      invalid: true,
      createdAt: null,
      updatedAt: null,
    });
    await expect(singletons.get("nope", { actor: SYSTEM_ACTOR })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("creates on the first update and then changes only what is sent", async () => {
    await expect(
      singletons.update("contact", { values: { phone: "1" } }, { actor: SYSTEM_ACTOR }),
    ).rejects.toBeInstanceOf(ValidationError);
    const created = await singletons.update(
      "contact",
      {
        values: { email: "hi@example.com", social: [{ url: "https://a" }] },
      },
      { actor: SYSTEM_ACTOR },
    );
    expect(created).toMatchObject({
      exists: true,
      invalid: false,
      values: { email: "hi@example.com", phone: null, open: true, social: [{ url: "https://a" }] },
      createdAt: NOW,
    });
    const changed = await singletons.update(
      "contact",
      { values: { phone: "2", open: false } },
      { actor: SYSTEM_ACTOR },
    );
    expect(changed.values).toMatchObject({ email: "hi@example.com", phone: "2", open: false });
    const cleared = await singletons.update(
      "contact",
      { values: { phone: null } },
      { actor: SYSTEM_ACTOR },
    );
    expect(cleared.values).toMatchObject({ phone: null, social: [{ url: "https://a" }] });
    await expect(
      singletons.update("contact", { values: { email: null } }, { actor: SYSTEM_ACTOR }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      singletons.update("contact", { values: { nope: 1 } }, { actor: SYSTEM_ACTOR }),
    ).rejects.toThrow(/Unknown field/);
  });

  it("keeps one row per enabled locale", async () => {
    await writeLocaleSettings(sessionOf(test.database), {
      defaultLocale: "es",
      enabledLocales: ["es", "en"],
    });
    await singletons.update(
      "contact",
      { values: { email: "es@example.com" } },
      { actor: SYSTEM_ACTOR },
    );
    await singletons.update(
      "contact",
      { locale: "EN", values: { email: "en@example.com" } },
      { actor: SYSTEM_ACTOR },
    );
    expect((await singletons.get("contact", { actor: SYSTEM_ACTOR })).values).toMatchObject({
      email: "es@example.com",
    });
    expect(
      (await singletons.get("contact", { actor: SYSTEM_ACTOR, locale: "en" })).values,
    ).toMatchObject({
      email: "en@example.com",
    });
    await expect(singletons.get("contact", { actor: SYSTEM_ACTOR, locale: "fr" })).rejects.toThrow(
      /Locale not enabled/,
    );
  });

  it("serves data that a later required field made invalid", async () => {
    await singletons.update(
      "contact",
      { values: { email: "hi@example.com" } },
      { actor: SYSTEM_ACTOR },
    );
    const stricter: SingletonInput = {
      ...contact,
      fields: [
        ...contact.fields,
        { name: "address", label: "Address", type: "text", required: true },
      ],
    };
    const changed = await boot(stricter);
    const data = await changed.get("contact", { actor: SYSTEM_ACTOR });
    expect(data).toMatchObject({
      exists: true,
      invalid: true,
      values: { email: "hi@example.com", address: null },
    });
    await expect(
      changed.update("contact", { values: { phone: "1" } }, { actor: SYSTEM_ACTOR }),
    ).rejects.toBeInstanceOf(ValidationError);
    const fixed = await changed.update(
      "contact",
      { values: { address: "Main St" } },
      { actor: SYSTEM_ACTOR },
    );
    expect(fixed.invalid).toBe(false);
  });
});
