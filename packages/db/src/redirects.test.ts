import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installPlugin } from "./plugins/store.ts";
import {
  countRedirects,
  deleteRedirect,
  deleteRedirects,
  findRedirect,
  insertRedirect,
  listRedirects,
  livePaths,
  updateRedirect,
} from "./redirects.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "./testing.ts";

describe.each(testDialects())("plugins' redirect rules on %s (ADR 0038)", (dialect) => {
  let test: TestDatabase;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    await installPlugin(test.database, { name: "@acme/seo", version: "1.0.0" });
    await installPlugin(test.database, { name: "@acme/other", version: "1.0.0" });
  });
  afterEach(async () => {
    await test.dispose();
  });

  const rule = (source: string, match: "exact" | "prefix" = "exact") => ({
    source,
    match,
    destination: "/new",
    status: 301 as const,
  });

  it("keeps one owner per source and match", async () => {
    const added = await insertRedirect(test.database, "@acme/seo", rule("/old"));
    expect(added).toMatchObject({ plugin: "@acme/seo", source: "/old", status: 301 });
    expect(await insertRedirect(test.database, "@acme/other", rule("/old"))).toBeNull();
    // The same source as a prefix is another rule.
    expect(
      await insertRedirect(test.database, "@acme/other", rule("/old", "prefix")),
    ).not.toBeNull();
    expect(await findRedirect(test.database, "/old", "exact")).toMatchObject({
      plugin: "@acme/seo",
    });
    expect((await listRedirects(test.database)).map((r) => [r.plugin, r.match])).toEqual([
      ["@acme/seo", "exact"],
      ["@acme/other", "prefix"],
    ]);
    expect(await countRedirects(test.database, "@acme/seo")).toBe(1);
  });

  it("changes and removes only its plugin's rules", async () => {
    const added = await insertRedirect(test.database, "@acme/seo", rule("/old"));
    if (added === null) throw new Error("not added");
    expect(await updateRedirect(test.database, "@acme/other", added.id, rule("/x"))).toBeNull();
    const changed = await updateRedirect(test.database, "@acme/seo", added.id, {
      ...rule("/older"),
      status: 302,
    });
    expect(changed).toMatchObject({ source: "/older", status: 302 });
    expect(await deleteRedirect(test.database, "@acme/other", added.id)).toBe(false);
    expect(await deleteRedirect(test.database, "@acme/seo", added.id)).toBe(true);
    await insertRedirect(test.database, "@acme/seo", rule("/a"));
    await insertRedirect(test.database, "@acme/seo", rule("/b"));
    expect(await deleteRedirects(test.database, "@acme/seo")).toBe(2);
    expect(await listRedirects(test.database, "@acme/seo")).toEqual([]);
  });

  it("finds no live path on a site without routes", async () => {
    expect(await livePaths(test.database, ["/a", "/b"])).toEqual(new Set());
  });
});
