import { insertRedirect, installPlugin } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase } from "@coreleaf/db/testing";
import { REDIRECTS_PER_PLUGIN } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRedirects, type Redirects } from "./redirects.ts";

describe("plugins' redirect rules (ADR 0038)", () => {
  let test: TestDatabase;
  let redirects: Redirects;
  const all = () => true;

  beforeEach(async () => {
    test = await openTestDatabase("sqlite");
    await installPlugin(test.database, { name: "@acme/seo", version: "1.0.0" });
    await installPlugin(test.database, { name: "@acme/other", version: "1.0.0" });
    redirects = createRedirects({ database: test.database });
    await redirects.load();
  });
  afterEach(async () => {
    await test.dispose();
  });

  it("takes the exact rule first, then the longest prefix, keeping the rest of the path", async () => {
    const seo = redirects.forPlugin("@acme/seo");
    await seo.add({ source: "/blog", match: "prefix", destination: "/news" });
    await seo.add({
      source: "/blog/2019",
      match: "prefix",
      destination: "https://archive.example.com/2019",
      status: 302,
    });
    await seo.add({ source: "/blog/2019/kept", destination: "/kept" });
    expect(redirects.resolve("/blog", all)).toEqual({ location: "/news", status: 301 });
    expect(redirects.resolve("/blog/a/b", all)).toEqual({ location: "/news/a/b", status: 301 });
    expect(redirects.resolve("/blog/2019/x", all)).toEqual({
      location: "https://archive.example.com/2019/x",
      status: 302,
    });
    expect(redirects.resolve("/blog/2019/kept", all)).toEqual({ location: "/kept", status: 301 });
    // A prefix takes whole segments only.
    expect(redirects.resolve("/blogger", all)).toBeNull();
  });

  it("applies only the running plugins' rules, a shorter prefix of a running one included", async () => {
    await redirects
      .forPlugin("@acme/seo")
      .add({ source: "/a", match: "prefix", destination: "/seo" });
    await redirects
      .forPlugin("@acme/other")
      .add({ source: "/a/b", match: "prefix", destination: "/other" });
    const seoOnly = (plugin: string) => plugin === "@acme/seo";
    expect(redirects.resolve("/a/b/c", all)?.location).toBe("/other/c");
    expect(redirects.resolve("/a/b/c", seoOnly)?.location).toBe("/seo/b/c");
    expect(redirects.resolve("/a/b/c", () => false)).toBeNull();
  });

  it("keeps one owner per source, and names it", async () => {
    await redirects.forPlugin("@acme/seo").add({ source: "/old", destination: "/new" });
    await expect(
      redirects.forPlugin("@acme/other").add({ source: "/old", destination: "/x" }),
    ).rejects.toMatchObject({
      issues: [
        {
          path: ["source"],
          code: "redirect_taken",
          message: '"/old" already redirects for the plugin "@acme/seo"',
        },
      ],
    });
  });

  it("refuses a rule that closes a cycle, or a prefix that grows without end", async () => {
    const seo = redirects.forPlugin("@acme/seo");
    await seo.add({ source: "/a", destination: "/b" });
    await seo.add({ source: "/b", destination: "/c" });
    await expect(seo.add({ source: "/c", destination: "/a?x=1" })).rejects.toMatchObject({
      issues: [{ path: ["destination"], code: "redirect_cycle" }],
    });
    await expect(
      seo.add({ source: "/d", match: "prefix", destination: "/d/e" }),
    ).rejects.toMatchObject({
      issues: [{ path: ["destination"], code: "redirect_cycle" }],
    });
    // Changing a rule is checked against the others, not against its old self.
    const [first] = await seo.list();
    if (first === undefined) throw new Error("no rule");
    await expect(seo.update(first.id, { source: "/a", destination: "/z" })).resolves.toMatchObject({
      destination: "/z",
    });
    expect(redirects.resolve("/a", all)?.location).toBe("/z");
  });

  it("lists, changes and removes only its own rules", async () => {
    const seo = redirects.forPlugin("@acme/seo");
    const other = redirects.forPlugin("@acme/other");
    const rule = await seo.add({ source: "/old", destination: "/new" });
    expect(await other.list()).toEqual([]);
    await expect(other.update(rule.id, { source: "/x", destination: "/y" })).rejects.toThrow(
      /No redirect rule/,
    );
    expect(await other.remove(rule.id)).toBe(false);
    expect(await seo.list()).toMatchObject([{ source: "/old", shadowed: false }]);
    expect(await seo.remove(rule.id)).toBe(true);
    expect(redirects.resolve("/old", all)).toBeNull();
    await seo.add({ source: "/x", destination: "/y" });
    expect(await redirects.removeAll("@acme/seo")).toBe(1);
    expect(redirects.count("@acme/seo")).toBe(0);
  });

  it(`keeps at most ${REDIRECTS_PER_PLUGIN} rules per plugin`, async () => {
    for (let n = 0; n < REDIRECTS_PER_PLUGIN; n++) {
      await insertRedirect(test.database, "@acme/seo", {
        source: `/r${n}`,
        match: "exact",
        destination: "/new",
        status: 301,
      });
    }
    const reloaded = createRedirects({ database: test.database });
    await reloaded.load();
    await expect(
      reloaded.forPlugin("@acme/seo").add({ source: "/one-more", destination: "/new" }),
    ).rejects.toMatchObject({ code: "redirect_limit" });
    // Another plugin still may.
    await expect(
      reloaded.forPlugin("@acme/other").add({ source: "/one-more", destination: "/new" }),
    ).resolves.toMatchObject({ source: "/one-more" });
  }, 60_000);
});
