import { routeOfTerm, sessionOf, uuidv7 } from "@coreleaf/db";
import {
  executeTestStatement,
  openTestDatabase,
  selectTestRows,
  type TestDatabase,
  testDialects,
} from "@coreleaf/db/testing";
import type { CollectionInput, TaxonomyInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { createEntriesService } from "./entries.ts";
import { ValidationError } from "./errors.ts";
import { createSchemaRegistry, type RegistryLogger } from "./registry.ts";
import { readSiteNotices } from "./site-notices.ts";
import { createTermsService } from "./terms.ts";

const title = { name: "title", label: "Title", type: "text", required: true } as const;
const pages: CollectionInput = {
  slug: "pages",
  labels: { singular: "Page", plural: "Pages" },
  fields: [title],
  routing: { pattern: "/:path" },
  supports: { hierarchical: true },
};
const products: CollectionInput = {
  slug: "products",
  labels: { singular: "Product", plural: "Products" },
  fields: [title],
  archive: true,
};
const tags: TaxonomyInput = { slug: "tags", labels: { singular: "Tag", plural: "Tags" } };
const system = { actor: SYSTEM_ACTOR };

/** A logger that keeps its warnings. */
function recordingLogger(): RegistryLogger & { warnings: string[] } {
  const warnings: string[] = [];
  return { info: () => {}, warn: (message) => warnings.push(message), warnings };
}

describe.each(testDialects())("routes at boot on %s", (dialect) => {
  let test: TestDatabase;
  const session = () => sessionOf(test.database);
  const boot = (logger = recordingLogger(), taxonomies: TaxonomyInput[] = [tags]) =>
    createSchemaRegistry({
      database: test.database,
      collections: [pages, products],
      taxonomies,
      logger,
    });
  const now = () => (dialect === "sqlite" ? String(Date.now()) : "now()");

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
  });
  afterEach(async () => {
    await test.dispose();
  });

  it("starts a site whose taxonomy slug is reserved, with its terms left without pages and a notice", async () => {
    await boot();
    // A runtime taxonomy `media` of an older site, with a term.
    const definition = JSON.stringify({ slug: "media", labels: { singular: "M", plural: "Ms" } });
    await executeTestStatement(
      test.database,
      `insert into cms_taxonomies (slug, definition, hash, source, created_at, updated_at) values ('media', '${definition}', 'old', 'runtime', ${now()}, ${now()})`,
    );
    const term = uuidv7();
    await executeTestStatement(
      test.database,
      `insert into cms_terms (id, taxonomy, slug, name, created_at, updated_at) values ('${term}', 'media', 'press', 'Press', ${now()}, ${now()})`,
    );

    const logger = recordingLogger();
    const registry = await boot(logger);
    expect(registry.taxonomies.get("media")?.taxonomy.routing).toBe(true);
    await expect(routeOfTerm(session(), term, "en")).resolves.toBeNull();
    const notices = await readSiteNotices(session());
    expect(notices).toEqual([
      expect.objectContaining({ code: "taxonomy_reserved_slug", subject: "taxonomy:media" }),
    ]);
    expect(logger.warnings).toEqual([notices[0]?.message]);

    // Created in the admin, it is refused on `routing`.
    const created = await registry.taxonomies
      .create({ slug: "assets", labels: { singular: "A", plural: "As" } }, system)
      .catch((e: unknown) => e);
    expect(created).toBeInstanceOf(ValidationError);
    expect((created as ValidationError).issues[0]?.path).toEqual(["routing"]);
  });

  it("keeps a term whose path is taken without a page, noticed once, and writes nothing on a second boot", async () => {
    const registry = await boot();
    const entries = createEntriesService({ database: test.database, registry });
    const terms = createTermsService({ database: test.database, registry });
    await terms.create("tags", { name: "News" }, system);
    const travel = await terms.create("tags", { name: "Travel" }, system);
    // A page takes /tags/travel while the term has lost its route (an older site).
    await executeTestStatement(
      test.database,
      `delete from cms_routes where term_id = '${travel.id}'`,
    );
    const parent = await entries.create(
      "pages",
      { values: { title: "Tags" }, status: "published" },
      system,
    );
    await entries.create(
      "pages",
      { values: { title: "Travel" }, parent: parent.id, status: "published" },
      system,
    );

    const first = recordingLogger();
    await boot(first);
    expect(first.warnings).toEqual([
      'The term "travel" of "tags" has no public page: /tags/travel is used by the page "Travel"',
    ]);
    await expect(readSiteNotices(session())).resolves.toMatchObject([
      { code: "term_route_taken", subject: `term:${travel.id}` },
    ]);

    const stored = async () => ({
      routes: await selectTestRows(test.database, "select * from cms_routes order by id"),
      settings: await selectTestRows(test.database, "select * from cms_settings order by key"),
      history: await selectTestRows(test.database, "select * from cms_slug_history order by id"),
    });
    const before = await stored();
    const second = recordingLogger();
    await boot(second);
    expect(second.warnings).toEqual([]);
    expect(await stored()).toEqual(before);
  });

  it("clears the notices of a taxonomy that is no longer defined", async () => {
    await boot(recordingLogger(), [{ ...tags, slug: "media" }]);
    expect(await readSiteNotices(session())).toHaveLength(1);
    await boot(recordingLogger(), [tags]);
    expect(await readSiteNotices(session())).toEqual([]);
  });
});
