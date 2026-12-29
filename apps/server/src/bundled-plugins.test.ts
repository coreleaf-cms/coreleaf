import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { categories, pages, posts, tags } from "@coreleaf/core";
import { isDestructiveStep, planMigration } from "@coreleaf/db";
import {
  type CollectionInput,
  CollectionSchema,
  type SingletonInput,
  type TaxonomyInput,
  TaxonomySchema,
} from "@coreleaf/schema";
import { PluginManifestSchema } from "@coreleaf/schema/manifests";
import { describe, expect, it } from "vitest";

/** The bundled plugins that declare content types (ADR 0045). */
const WITH_CONTENT = ["@coreleaf/plugin-pages", "@coreleaf/plugin-posts"] as const;

const folderOf = (name: string) =>
  dirname(fileURLToPath(import.meta.resolve(`${name}/package.json`)));
const read = (name: string, file: string): unknown =>
  JSON.parse(readFileSync(join(folderOf(name), file), "utf8"));
const manifestOf = (name: string) => PluginManifestSchema.parse(read(name, "plugin.json"));

/** A definition as the registry stores it: defaults filled in, a bound pattern as plain. */
function storedCollection(input: unknown) {
  const parsed = CollectionSchema.parse(input);
  if (parsed.routing === false || parsed.routing?.setting === undefined) return parsed;
  const { setting: _setting, ...routing } = parsed.routing;
  return { ...parsed, routing };
}

describe("the bundled plugins that took over the core's content types (ADR 0045)", () => {
  it("declare exactly the definitions the core gave them, so a site's adoption changes nothing", () => {
    const pagesPlugin = manifestOf("@coreleaf/plugin-pages");
    expect(pagesPlugin.collections.map(storedCollection)).toEqual([storedCollection(pages)]);
    expect(pagesPlugin.taxonomies).toEqual([]);

    const postsPlugin = manifestOf("@coreleaf/plugin-posts");
    expect(postsPlugin.collections.map(storedCollection)).toEqual([storedCollection(posts())]);
    expect(postsPlugin.taxonomies.map((t) => TaxonomySchema.parse(t))).toEqual(
      [categories, tags].map((t) => TaxonomySchema.parse(t)),
    );
    // Its permalink is its setting, whose default is the core's.
    expect(postsPlugin.settings).toEqual([
      expect.objectContaining({ name: "permalink", type: "text", default: "/:slug" }),
    ]);
  });
});

interface Released {
  version: string;
  collections: CollectionInput[];
  taxonomies: TaxonomyInput[];
  singletons: SingletonInput[];
}

/**
 * What a bundled plugin's content types may do from one release to the next:
 * add, never remove nor rewrite. A site upgrades it at boot, unattended; a
 * change that would lose data needs a migration of its own, with an ADR.
 * `released-definitions.json` holds the definitions of its last release: it
 * is updated when a version is released.
 */
describe.each(WITH_CONTENT)("the content types of %s, against its last release", (name) => {
  const manifest = manifestOf(name);
  const file = read(name, "released-definitions.json") as Released;
  // Read as `plugin.json` reads them: a pattern that follows a setting becomes its default.
  const released = PluginManifestSchema.parse({
    ...(read(name, "plugin.json") as object),
    collections: file.collections,
    taxonomies: file.taxonomies,
    singletons: file.singletons,
  });

  it("take no step that removes or rewrites data", () => {
    const destructive: string[] = [];
    for (const before of released.collections) {
      const after = manifest.collections.find((item) => item.slug === before.slug);
      if (after === undefined) {
        destructive.push(`the collection "${before.slug}" is removed`);
        continue;
      }
      const plan = planMigration({
        kind: "collection",
        previous: storedCollection(before),
        next: storedCollection(after),
      });
      for (const step of plan.steps) {
        if (isDestructiveStep(step) !== false) destructive.push(`${before.slug}: ${step.op}`);
      }
      for (const refusal of plan.refusals) {
        destructive.push(`${before.slug}: ${refusal.field}: ${refusal.message}`);
      }
      const routingOf = (input: unknown) => CollectionSchema.parse(input).routing;
      const was = routingOf(before);
      const is = routingOf(after);
      // A pattern that follows a setting moves with the setting, not with a release.
      const bound = is !== false && is?.setting !== undefined;
      if (!bound && JSON.stringify(was) !== JSON.stringify(is)) {
        destructive.push(`${before.slug}: its URL pattern changes`);
      }
    }
    for (const before of released.singletons) {
      if (!manifest.singletons.some((item) => item.slug === before.slug)) {
        destructive.push(`the singleton "${before.slug}" is removed`);
      }
    }
    for (const before of released.taxonomies) {
      if (!manifest.taxonomies.some((item) => item.slug === before.slug)) {
        destructive.push(`the taxonomy "${before.slug}" is removed`);
      }
    }
    expect(destructive).toEqual([]);
  });

  it("are recorded for its version, or for an older one", () => {
    // Plain versions: x.y.z, compared part by part.
    const parts = (version: string) => version.split(".").map(Number);
    const [a, b] = [parts(file.version), parts(manifest.version)];
    const order = a.map((n, i) => n - (b[i] ?? 0)).find((d) => d !== 0) ?? 0;
    expect(order).toBeLessThanOrEqual(0);
  });
});
