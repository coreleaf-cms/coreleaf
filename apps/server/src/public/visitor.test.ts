import { SYSTEM_ACTOR } from "@coreleaf/core";
import { describe, expect, it } from "vitest";
import { bootTestServer, type Client, signInAdmin, signInAs } from "../test-helpers.ts";
import type { RenderedPage } from "./pipeline.ts";

/** Who asks for public pages, read from the session's signed cookie (ADR 0042). */
async function site() {
  const rendered: RenderedPage[] = [];
  const server = await bootTestServer({}, { onRendered: (page) => rendered.push(page) });
  await server.entries.create(
    "pages",
    { values: { title: "About" }, status: "published" },
    { actor: SYSTEM_ACTOR },
  );
  const visit = async (cookie: string | null = null) => {
    const res = await server.app.request("/about", cookie === null ? {} : { headers: { cookie } });
    await res.text();
    return res;
  };
  /** How many pages rendered since the last call. */
  const renders = () => rendered.splice(0).length;
  return { server, visit, renders };
}

/** Only the session token: the signed copy of the session is gone or never came. */
const tokenOnly = (client: Client) =>
  (client.cookie ?? "")
    .split("; ")
    .filter((pair) => pair.startsWith("cms.session_token="))
    .join("; ");

describe("visitors of the public site (ADR 0042)", () => {
  it("serves a member the cached page, private to the browser", async () => {
    const { server, visit, renders } = await site();
    const member = await signInAs(server, "member");
    expect(member.cookie).toContain("cms.session_data=");
    const first = await visit(member.cookie);
    expect(first.headers.get("cache-control")).toBe("private, max-age=0, must-revalidate");
    expect(first.headers.get("vary")).toBe("Cookie");
    expect(first.headers.get("set-cookie")).toBeNull();
    expect(renders()).toBe(1);
    // The same page, for an anonymous visitor and for the member again.
    expect((await visit()).headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    await visit(member.cookie);
    expect(renders()).toBe(0);
  });

  it("never serves or stores an editor's page", async () => {
    const { server, visit, renders } = await site();
    const author = await signInAs(server, "author");
    for (let n = 0; n < 2; n++) {
      const res = await visit(author.cookie);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(renders()).toBe(2);
    await visit();
    expect(renders()).toBe(1);
  });

  it("renews a missing or forged copy of the session with one read, and keeps that answer out of the cache", async () => {
    const { server, visit, renders } = await site();
    const member = await signInAs(server, "member");
    await visit();
    renders();
    const forged = (member.cookie ?? "").replace(
      /cms\.session_data=([^;]{8})/,
      "cms.session_data=AAAAAAAA",
    );
    for (const cookie of [tokenOnly(member), forged]) {
      const renewed = await visit(cookie);
      expect(renewed.headers.get("cache-control"), cookie).toBe("private, no-store");
      const set = renewed.headers.getSetCookie().join("\n");
      expect(set).toContain("cms.session_data=");
      expect(renders()).toBe(1);
      // With the renewed copy, the cached page again.
      const copy = renewed.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
      await visit(`${tokenOnly(member)}; ${copy}`);
      expect(renders()).toBe(0);
    }
  });

  it("keeps the admin's API on the database: a revoked session stops at once, its signed copy aside", async () => {
    const { server } = await site();
    const admin = await signInAdmin(server);
    const editor = await signInAs(server, "editor", "Eve");
    expect((await editor.get("/api/authors")).status).toBe(200);
    // Changing the role revokes the user's sessions; the cookie's copy is still signed and fresh.
    await admin.request("PATCH", `/api/users/${editor.userId}`, { role: "member" });
    expect((await editor.get("/api/authors")).status).toBe(401);
    const member = await signInAs(server, "member");
    expect((await member.get<{ capabilities: string[] }>("/api/me")).body.capabilities).toEqual([]);
    expect((await member.get("/api/authors")).status).toBe(403);
  });

  it("never lists a member as an author", async () => {
    const { server } = await site();
    const admin = await signInAdmin(server);
    const member = await signInAs(server, "member", "Reader");
    await signInAs(server, "author", "Writer");
    const authors = await admin.get<{ items: { id: string; name: string }[] }>("/api/authors");
    const names = authors.body.items.map((item) => item.name);
    expect(names).toContain("Writer");
    expect(names).not.toContain("Reader");
    expect(member.userId).not.toBeNull();
  });
});
