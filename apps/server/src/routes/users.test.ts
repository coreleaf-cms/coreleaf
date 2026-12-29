import { describe, expect, it } from "vitest";
import {
  ADMIN,
  anonymous,
  bootTestServer,
  errorOf,
  PASSWORD,
  signIn,
  signInAdmin,
  signInAs,
} from "../test-helpers.ts";

type User = { id: string; email: string; role: string };

describe("user routes", () => {
  it("lets admins manage users", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const created = await admin.post<User>("/api/users", {
      name: "Ed",
      email: "Ed@Example.com",
      role: "editor",
      password: "a long enough password",
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ email: "ed@example.com", role: "editor" });
    // Neither the password nor its hash; `mustChangePassword` is only a flag.
    expect(JSON.stringify(created.body)).not.toMatch(/"password"|a long enough password|hash/i);
    // The admin chose the password: the user changes it at the first sign-in.
    expect(created.body).toMatchObject({ mustChangePassword: true });

    const list = await admin.get<{ items: User[]; total: number }>("/api/users?role=editor");
    expect(list.body.items.map((u) => u.email)).toEqual(["ed@example.com"]);
    const changed = await admin.patch<User>(`/api/users/${created.body.id}`, { role: "author" });
    expect(changed.body.role).toBe("author");
    expect(
      (await admin.post(`/api/users/${created.body.id}/password`, { password: "short" })).status,
    ).toBe(400);
    expect(
      (await admin.post(`/api/users/${created.body.id}/password`, { password: "another long one" }))
        .status,
    ).toBe(204);
    const deleted = await admin.delete(`/api/users/${created.body.id}`);
    expect(deleted.body).toEqual({
      status: "deleted",
      owned: { entries: 0, media: 0 },
      reassigned: { entries: 0, media: 0 },
    });
    expect((await admin.get(`/api/users/${created.body.id}`)).status).toBe(404);
  });

  it("records each user's last successful sign-in, for whoever manages users only", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const created = await admin.post<User & { lastSignInAt: string | null; updatedAt: string }>(
      "/api/users",
      {
        name: "Lu",
        email: "lu@example.com",
        role: "author",
        password: PASSWORD,
      },
    );
    expect(created.body.lastSignInAt).toBeNull();
    const read = async () =>
      (
        await admin.get<{ lastSignInAt: string | null; updatedAt: string }>(
          `/api/users/${created.body.id}`,
        )
      ).body;

    // A wrong password does not count.
    await expect(signIn(server, "lu@example.com", "not the password")).rejects.toThrow(/401/);
    expect((await read()).lastSignInAt).toBeNull();

    const before = Date.now();
    const lu = await signIn(server, "lu@example.com", PASSWORD);
    const after = await read();
    expect(Date.parse(after.lastSignInAt ?? "")).toBeGreaterThanOrEqual(before - 1000);
    // Signing in does not change the account.
    expect(after.updatedAt).toBe(created.body.updatedAt);
    // An author does not read users, nor their sign-ins.
    expect((await lu.get(`/api/users/${created.body.id}`)).status).toBe(403);
    expect(JSON.stringify((await lu.get("/api/me")).body)).not.toContain("lastSignInAt");
  });

  it("protects the last admin and refuses everyone else", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const me = await admin.get<{ id: string; email: string }>("/api/me");
    expect(me.body.email).toBe(ADMIN.email);
    // One's own admin role and account: refused, the role's error on its field.
    const demote = await admin.patch(`/api/users/${me.body.id}`, { role: "editor" });
    expect(demote.status).toBe(400);
    expect(errorOf(demote).issues).toEqual([expect.objectContaining({ path: ["body", "role"] })]);
    expect((await admin.delete(`/api/users/${me.body.id}?dryRun=true`)).status).toBe(409);
    const editor = await signInAs(server, "editor");
    const refused = await editor.get("/api/users");
    expect(refused.status).toBe(403);
    expect(errorOf(refused).details).toEqual({ capability: "users:manage" });
    expect((await anonymous(server).get("/api/users")).status).toBe(401);
  });
});

describe("deleting a user with content", () => {
  it("answers what the user owns first, and reassigns it to an author or above", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const author = await signInAs(server, "author", "Ann");
    const annId = (await author.get<{ id: string }>("/api/me")).body.id;
    expect(
      (await author.post("/api/collections/posts/entries", { values: { title: "Hers" } })).status,
    ).toBe(201);
    const contributor = await signInAs(server, "contributor");
    const contributorId = (await contributor.get<{ id: string }>("/api/me")).body.id;
    const me = (await admin.get<{ id: string }>("/api/me")).body.id;

    const planned = await admin.delete(`/api/users/${annId}?dryRun=true`);
    expect(planned.status).toBe(200);
    expect(planned.body).toEqual({
      status: "planned",
      owned: { entries: 1, media: 0 },
      reassigned: { entries: 0, media: 0 },
    });
    expect((await admin.get(`/api/users/${annId}`)).status).toBe(200);

    const refused = await admin.delete(`/api/users/${annId}?reassignTo=${contributorId}`);
    expect(refused.status).toBe(400);
    expect(errorOf(refused).issues).toEqual([
      expect.objectContaining({ path: ["query", "reassignTo"] }),
    ]);
    const deleted = await admin.delete(`/api/users/${annId}?reassignTo=${me}`);
    expect(deleted.body).toMatchObject({ status: "deleted", reassigned: { entries: 1 } });
  });
});

describe("system routes", () => {
  it("shows hook breaker events to administrators only", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    expect((await admin.get("/api/system/hooks")).body).toEqual({ disabledOwners: [], events: [] });
    const editor = await signInAs(server, "editor");
    expect((await editor.get("/api/system/hooks")).status).toBe(403);
  });

  it("lists authors' public profiles to whoever may see others' entries", async () => {
    const server = await bootTestServer();
    const editor = await signInAs(server, "editor", "Eve");
    const res = await editor.get<{ items: Record<string, unknown>[]; total: number }>(
      "/api/authors",
    );
    expect(res.status).toBe(200);
    expect(res.body.items.map((author) => author["name"])).toContain("Eve");
    for (const author of res.body.items) expect(Object.keys(author).sort()).toEqual(["id", "name"]);
    expect(JSON.stringify(res.body)).not.toMatch(/@example\.com|"role"|editor/);

    const contributor = await signInAs(server, "contributor");
    const refused = await contributor.get("/api/authors");
    expect(refused.status).toBe(403);
    expect(errorOf(refused).details).toEqual({ capability: "content:read_private" });
    expect((await anonymous(server).get("/api/authors")).status).toBe(401);
  });
});
