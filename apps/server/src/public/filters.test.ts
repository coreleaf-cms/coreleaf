// Isolated fixtures: never read or mutate a user's development collections.
import { createTermsService, SYSTEM_ACTOR } from "@coreleaf/core";
import { createTestDatabaseUrl, testDialects } from "@coreleaf/db/testing";
import type { CollectionInput } from "@coreleaf/schema";
import { afterEach, describe, expect, it } from "vitest";
import { bootTestServer, testFolder } from "../test-helpers.ts";

const system = { actor: SYSTEM_ACTOR };
const catalog: CollectionInput = {
  slug: "filter-fixture",
  labels: { singular: "Fixture item", plural: "Fixture catalog" },
  archive: true,
  supports: { taxonomies: ["regions"] },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "price", label: "Price", type: "number", decimals: 2, filterable: true },
    { name: "quantity", label: "Quantity", type: "number", integer: true, filterable: true },
    { name: "area", label: "Area", type: "number", filterable: true },
    {
      name: "kind",
      label: "Kind",
      type: "select",
      options: [
        { value: "a", label: "Type A" },
        { value: "b", label: "Type B" },
      ],
      filterable: true,
    },
    {
      name: "features",
      label: "Features",
      type: "select",
      multiple: true,
      options: [
        { value: "x", label: "Feature X" },
        { value: "y", label: "Feature Y" },
      ],
      filterable: true,
    },
    { name: "available", label: "Available", type: "boolean", filterable: true },
    { name: "released", label: "Release date", type: "date", mode: "date", filterable: true },
    { name: "opened", label: "Opened", type: "date", mode: "datetime", filterable: true },
    { name: "region", label: "Region", type: "term", taxonomy: "regions", filterable: true },
    {
      name: "regions",
      label: "Regions",
      type: "term",
      taxonomy: "regions",
      multiple: true,
      filterable: true,
    },
    { name: "place", label: "Location", type: "location", filterable: true },
  ],
};
const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0)) await dispose();
});

describe.each(testDialects())("public filter fixture on %s", (dialect) => {
  it("filters the API and HTML, normalizes cache keys, preserves pagination and invalidates results", async () => {
    const database = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(database.dispose);
    const server = await bootTestServer({ CMS_DATABASE_URL: database.url });
    await server.registry.taxonomies.create(
      { slug: "regions", labels: { singular: "Region", plural: "Regions" } },
      system,
    );
    await server.registry.collections.create(catalog, system);
    const terms = createTermsService({
      database: server.database,
      registry: server.registry,
      changes: server.changes,
    });
    const center = await terms.create("regions", { name: "Center" }, system);
    const north = await terms.create("regions", { name: "North" }, system);
    const first = {
      title: "Alpha fixture",
      price: "100.50",
      quantity: 2,
      area: 80,
      kind: "a",
      features: ["x", "y"],
      available: true,
      released: "2026-12-10",
      opened: "2026-12-10T12:00:00Z",
      region: center.id,
      regions: [center.id, north.id],
      place: { lat: 20, lng: -100 },
    };
    const second = {
      ...first,
      title: "Beta fixture",
      price: "200.00",
      quantity: 3,
      area: 120,
      kind: "b",
      features: ["y"],
      available: false,
      released: "2026-11-01",
      opened: "2026-11-01T12:00:00Z",
      region: north.id,
      regions: [north.id],
      place: { lat: 30, lng: -110 },
    };
    const alpha = await server.entries.create(
      catalog.slug,
      { values: first, status: "published", terms: { regions: [center.id] } },
      system,
    );
    await server.entries.create(catalog.slug, { values: second, status: "published" }, system);
    await server.entries.create(
      catalog.slug,
      { values: { ...first, title: "Hidden draft" } },
      system,
    );
    const trashed = await server.entries.create(
      catalog.slug,
      { values: { ...first, title: "Hidden trash" }, status: "published" },
      system,
    );
    await server.entries.trash(catalog.slug, trashed.id, system);
    const api = `/api/collections/${catalog.slug}/entries`;
    for (const query of [
      "filter.price.min=100&filter.price.max=101",
      "filter.quantity.max=2",
      "filter.area.min=70&filter.area.max=90",
      "filter.kind=a",
      "filter.features=x",
      "filter.available=true",
      "filter.released.min=2026-12-01",
      "filter.opened.min=2026-12-01T00%3A00%3A00Z",
      "filter.region=center",
      "filter.regions=center",
      "filter.place.bbox=19,-101,21,-99",
      "filter.price.max=150&filter.kind=a&filter.region=center",
    ]) {
      const response = await server.app.request(`${api}?${query}`);
      expect(response.status, query).toBe(200);
      const body = (await response.json()) as { items: { id: string }[]; total: number };
      expect(body.total, query).toBe(1);
      expect(
        body.items.map((item) => item.id),
        query,
      ).toEqual([alpha.id]);
      const html = await server.app.request(`/${catalog.slug}?${query}`);
      expect(html.status, query).toBe(200);
      const text = await html.text();
      expect(text, query).toContain("Alpha fixture");
      expect(text, query).not.toContain("Beta fixture");
      expect(text).not.toContain("Hidden draft");
      expect(text).not.toContain("Hidden trash");
      expect(text).toContain('method="get"');
      expect(text).toContain('name="filter.price.min"');
    }
    const internal = await server.app.request(
      `${api}?termSets=x&ids=bad&fieldFilters=x&visibleTo=x&search=x&slug=unknown`,
    );
    expect(internal.status).toBe(200);
    expect(((await internal.json()) as { total: number }).total).toBe(2);
    const repeated = await server.app.request(`${api}?filter.kind=a&filter.kind=b`);
    expect(((await repeated.json()) as { total: number }).total).toBe(2);
    for (const query of [
      "filter.title=x",
      "filter.unknown=x",
      "filter.kind=unknown",
      "filter.price.min=broken",
      "filter.available=maybe",
      "filter.released.min=2026-02-30",
      "filter.price.min=1&filter.price.min=2",
      "filter.place.bbox=40,0,10,20",
    ]) {
      expect((await server.app.request(`${api}?${query}`)).status, query).toBe(400);
    }
    server.pageCache.clear();
    await server.app.request(`/${catalog.slug}?filter.price.min=0100.50&tracking=one`);
    const before = server.pageCache.stats();
    await server.app.request(`/${catalog.slug}?tracking=two&filter.price.min=100.500`);
    expect(server.pageCache.stats().entries).toBe(before.entries);
    expect(server.pageCache.stats().hits).toBe(before.hits + 1);
    server.pageCache.clear();
    await server.app.request(`/${catalog.slug}?filter.kind=b&filter.kind=a`);
    const ordered = server.pageCache.stats();
    await server.app.request(`/${catalog.slug}?filter.kind=a&filter.kind=b&filter.kind=a`);
    expect(server.pageCache.stats().hits).toBe(ordered.hits + 1);

    const invalid = await server.app.request(`/${catalog.slug}?filter.price.min=broken`);
    expect(invalid.status).toBe(200);
    const invalidText = await invalid.text();
    expect(invalidText).toContain("Alpha fixture");
    expect(invalidText).toContain("Beta fixture");
    expect(invalidText).not.toContain('value="broken"');
    const empty = await server.app.request(`${api}?filter.region=missing-region`);
    expect(((await empty.json()) as { total: number }).total).toBe(0);
    await server.registry.collections.create(
      {
        slug: "mixed-fixture",
        labels: { singular: "Other fixture", plural: "Other fixtures" },
        fields: [{ name: "title", label: "Title", type: "text", required: true }],
        supports: { taxonomies: ["regions"] },
      },
      system,
    );
    await server.entries.create(
      "mixed-fixture",
      { values: { title: "Mixed fixture" }, terms: { regions: [center.id] }, status: "published" },
      system,
    );
    const mixed = await server.app.request("/regions/center?filter.price.min=9999");
    const mixedText = await mixed.text();
    expect(mixed.status).toBe(200);
    expect(mixedText).toContain("Alpha fixture");
    expect(mixedText).toContain("Mixed fixture");
    expect(mixedText).not.toContain('name="filter.price.min"');

    await server.settings.update({ "reading.perPage": 1 }, system);
    const paged = await server.app.request(`/${catalog.slug}?filter.available=false`);
    expect(await paged.text()).toContain("Beta fixture");
    const paginated = await server.app.request(`/${catalog.slug}?filter.kind=a&filter.kind=b`);
    const pageText = await paginated.text();
    expect(pageText).toContain("filter.kind=a&amp;filter.kind=b&amp;page=2");
    expect((await server.app.request(`/${catalog.slug}?filter.kind=a&page=2`)).status).toBe(404);
    await server.entries.update(catalog.slug, alpha.id, { values: { available: false } }, system);
    const updated = await server.app.request(`/${catalog.slug}?filter.available=true`);
    expect(await updated.text()).not.toContain("Alpha fixture");
    const namesBefore = await (await server.app.request(`/${catalog.slug}`)).text();
    expect(namesBefore).toContain("Center");
    await terms.update("regions", center.id, { name: "Central" }, system);
    const namesAfter = await (await server.app.request(`/${catalog.slug}`)).text();
    expect(namesAfter).toContain("Central");
  });

  it("shows index changes in the dry run and applies toggles and renames without data loss", async () => {
    const database = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(database.dispose);
    const server = await bootTestServer({ CMS_DATABASE_URL: database.url });
    const initial: CollectionInput = {
      slug: "index-fixture",
      labels: { singular: "Index fixture", plural: "Index fixtures" },
      fields: [
        { name: "title", label: "Title", type: "text" },
        { name: "price", label: "Price", type: "number" },
        { name: "place", label: "Place", type: "location" },
      ],
    };
    await server.registry.collections.create(initial, system);
    const entry = await server.entries.create(
      initial.slug,
      { values: { title: "Keep me", price: 50, place: { lat: 1, lng: 2 } }, status: "published" },
      system,
    );
    const indexed = {
      ...initial,
      fields: initial.fields.map((field) =>
        field.type === "text" ? field : { ...field, filterable: true },
      ),
    };
    const dry = await server.registry.collections.update(initial.slug, indexed, {
      ...system,
      dryRun: true,
    });
    if (dry.status !== "planned") throw new Error("Expected a dry run");
    expect(dry.preview.steps.filter(({ step }) => step.op === "createIndex")).toHaveLength(2);
    expect(dry.preview.destructive).toBe(false);
    const applied = await server.registry.collections.update(initial.slug, indexed, {
      ...system,
      expectedPlanHash: dry.planHash,
    });
    expect(applied.status).toBe("applied");
    const renamed = {
      ...indexed,
      fields: indexed.fields.map((field) =>
        field.name === "price" ? { ...field, name: "cost" } : field,
      ),
    };
    await server.registry.collections.update(initial.slug, renamed, {
      ...system,
      confirm: true,
      renames: [{ from: "price", to: "cost" }],
    });
    expect((await server.entries.get(initial.slug, entry.id, system)).values).toMatchObject({
      title: "Keep me",
      cost: 50,
      place: { lat: 1, lng: 2 },
    });
    const removed = {
      ...renamed,
      fields: renamed.fields.map((field) => ({ ...field, filterable: false })),
    };
    const dropped = await server.registry.collections.update(initial.slug, removed, {
      ...system,
      dryRun: true,
    });
    if (dropped.status !== "planned") throw new Error("Expected a dry run");
    expect(dropped.preview.steps.filter(({ step }) => step.op === "dropIndex")).toHaveLength(2);
    expect((await server.registry.collections.update(initial.slug, removed, system)).status).toBe(
      "applied",
    );
  });
});
