import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { describe, expect, it } from "vitest";
import { bootTestServer, type Client, signInAdmin, signInAs, testFolder } from "../test-helpers.ts";
import type { RenderedPage } from "./pipeline.ts";

const system = { actor: SYSTEM_ACTOR };
const PLUGIN = "@cms-test/memberships";
const FIXTURE = fileURLToPath(new URL("../../test-plugins/memberships", import.meta.url));

/** A site with the Memberships fixture, and a page whose block needs `level`. */
async function site() {
  const folder = testFolder();
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ plugins: { packages: [FIXTURE] } })};\n`,
  );
  const rendered: RenderedPage[] = [];
  const server = await bootTestServer(
    { CMS_SITE_DIR: folder },
    { onRendered: (page) => rendered.push(page) },
  );
  for (const step of ["install", "approve", "activate"] as const) {
    await server.plugins[step](PLUGIN, system);
  }
  const admin = await signInAdmin(server);
  const base = `/api/plugins/${PLUGIN}`;
  expect((await admin.put(`${base}/restricted/plans`, { body: "The pro plans" })).status).toBe(204);
  const page = async (title: string, blocks: { content: string; level: string }[]) =>
    (
      await server.entries.create(
        "pages",
        {
          values: {
            title,
            body: {
              type: "doc",
              version: 1,
              content: [
                { type: "paragraph", content: [{ type: "text", text: title }] },
                ...blocks.map((attrs) => ({ type: "memberships/restricted", attrs })),
              ],
            },
          },
          status: "published",
        },
        system,
      )
    ).slug;
  const member = async (level: "free" | "pro" | null) => {
    const client = await signInAs(server, "member", `member-${level ?? "none"}`);
    if (level !== null) {
      const set = await admin.put(`${base}/levels/${client.userId}`, { level });
      expect(set.status).toBe(204);
    }
    return client;
  };
  const visit = async (slug: string, client: Client | null = null) => {
    const res = await server.app.request(
      `/${slug}`,
      client?.cookie == null ? {} : { headers: { cookie: client.cookie } },
    );
    return { res, html: await res.text() };
  };
  /** How many pages rendered since the last call. */
  const renders = () => rendered.splice(0).length;
  return { server, admin, base, page, member, visit, renders };
}

describe("Memberships, content by level (ADR 0042)", () => {
  it("never serves a level's page from the cache to another level; a free member and an anonymous visitor share one", async () => {
    const { page, member, visit, renders } = await site();
    const slug = await page("Plans", [{ content: "plans", level: "pro" }]);
    const free = await member("free");
    const pro = await member("pro");
    const none = await member(null);

    const anonymous = await visit(slug);
    expect(anonymous.html).toContain("For pro members");
    expect(anonymous.html).not.toContain("The pro plans");
    // It varies by visitor: no shared cache keeps it for a member.
    expect(anonymous.res.headers.get("vary")).toBe("Cookie");
    expect(anonymous.res.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    expect(renders()).toBe(1);

    // A free member, and a member without a level, get the anonymous variant from the cache.
    for (const client of [free, none]) {
      const shared = await visit(slug, client);
      expect(shared.html).toBe(anonymous.html);
      expect(shared.res.headers.get("cache-control")).toBe("private, max-age=0, must-revalidate");
    }
    expect(renders()).toBe(0);

    // A pro member: its own variant, rendered once, then from the cache.
    const shown = await visit(slug, pro);
    expect(shown.html).toContain('<div class="members-only">The pro plans</div>');
    expect(renders()).toBe(1);
    expect((await visit(slug, pro)).html).toBe(shown.html);
    expect(renders()).toBe(0);

    // The others still never see it.
    for (const client of [null, free]) {
      const again = await visit(slug, client);
      expect(again.html).not.toContain("The pro plans");
    }
    expect(renders()).toBe(0);
  });

  it("keeps a page that does not ask for the level one variant for everyone", async () => {
    const { page, member, visit, renders } = await site();
    const slug = await page("Open", []);
    const pro = await member("pro");
    const anonymous = await visit(slug);
    expect(anonymous.res.headers.get("vary")).toBeNull();
    expect((await visit(slug, pro)).html).toBe(anonymous.html);
    expect(renders()).toBe(1);
  });

  it("drops every variant when the restricted text changes, and never stores an editor's page", async () => {
    const { server, admin, base, page, member, visit, renders } = await site();
    const slug = await page("Plans", [{ content: "plans", level: "pro" }]);
    const pro = await member("pro");
    await visit(slug);
    await visit(slug, pro);
    renders();
    expect((await admin.put(`${base}/restricted/plans`, { body: "New plans" })).status).toBe(204);
    expect((await visit(slug, pro)).html).toContain("New plans");
    expect((await visit(slug)).html).toContain("For pro members");
    expect(renders()).toBe(2);
    // An editor (no level row: free) renders each time and is never stored.
    const editor = await signInAs(server, "editor");
    for (let n = 0; n < 2; n++) {
      const res = (await visit(slug, editor)).res;
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(renders()).toBe(2);
    expect((await visit(slug)).html).toContain("For pro members");
    expect(renders()).toBe(0);
  });

  it("keeps the restricted text out of the public API: only the level it needs is in the document", async () => {
    const { page, visit, server } = await site();
    const slug = await page("Plans", [{ content: "plans", level: "pro" }]);
    await visit(slug);
    const res = await server.app.request("/api/collections/pages/entries");
    const text = await res.text();
    expect(text).toContain("memberships/restricted");
    expect(text).not.toContain("The pro plans");
  });
});
