import { describe, expect, it } from "vitest";
import {
  bootTestServer,
  clientFrom,
  errorOf,
  PASSWORD,
  signIn,
  signInAdmin,
  signInAs,
} from "../test-helpers.ts";

type Me = { id: string; email: string; name: string; role: string; mustChangePassword: boolean };

describe("one's own account", () => {
  it("changes one's own name, and nothing else", async () => {
    const server = await bootTestServer();
    const contributor = await signInAs(server, "contributor", "Cleo");
    const changed = await contributor.patch<Me>("/api/me", { name: "  Cleo M.  " });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ name: "Cleo M.", role: "contributor" });
    const promoted = await contributor.patch("/api/me", { name: "Cleo", role: "admin" });
    expect(promoted.status).toBe(400);
    expect((await contributor.get<Me>("/api/me")).body.role).toBe("contributor");
  });

  it("changes one's own password with the current one, ending the other sessions", async () => {
    const server = await bootTestServer();
    const first = await signInAs(server, "author", "Ann");
    const me = (await first.get<Me>("/api/me")).body;
    const second = await signIn(server, me.email, PASSWORD);

    const wrong = await first.post("/api/me/password", {
      currentPassword: "not my password",
      newPassword: "a brand new password",
    });
    expect(wrong.status).toBe(400);
    expect(errorOf(wrong).issues).toEqual([
      expect.objectContaining({ path: ["body", "currentPassword"] }),
    ]);

    const changed = await first.post("/api/me/password", {
      currentPassword: PASSWORD,
      newPassword: "a brand new password",
    });
    expect(changed.status).toBe(204);
    // A new session for this browser; the other one ended.
    const renewed = clientFrom(server, changed, me.id);
    expect((await renewed.get("/api/me")).status).toBe(200);
    expect((await second.get("/api/me")).status).toBe(401);
    await expect(signIn(server, me.email, "a brand new password")).resolves.toBeDefined();
  });
});

describe("a password set by an admin", () => {
  it("must be changed before anything else", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const editor = await signInAs(server, "editor", "Eli");
    const me = (await editor.get<Me>("/api/me")).body;
    expect(me.mustChangePassword).toBe(false);

    expect(
      (await admin.post(`/api/users/${me.id}/password`, { password: "set by the admin" })).status,
    ).toBe(204);
    // Every session of the user ended.
    expect((await editor.get("/api/me")).status).toBe(401);
    const listed = await admin.get<Me>(`/api/users/${me.id}`);
    expect(listed.body.mustChangePassword).toBe(true);

    const flagged = await signIn(server, me.email, "set by the admin");
    expect((await flagged.get<Me>("/api/me")).body.mustChangePassword).toBe(true);
    for (const res of [
      await flagged.get("/api/collections/posts/entries"),
      await flagged.patch("/api/me", { name: "Eli" }),
      await flagged.get("/api/auth/list-sessions"),
    ]) {
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe("password_change_required");
    }

    const changed = await flagged.post("/api/me/password", {
      currentPassword: "set by the admin",
      newPassword: "chosen by the user",
    });
    expect(changed.status).toBe(204);
    const free = clientFrom(server, changed, me.id);
    expect((await free.get<Me>("/api/me")).body.mustChangePassword).toBe(false);
    expect((await free.get("/api/collections/posts/entries")).status).toBe(200);
  });

  it("still lets the user sign out", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const author = await signInAs(server, "author");
    const id = (await author.get<Me>("/api/me")).body;
    await admin.post(`/api/users/${id.id}/password`, { password: "set by the admin" });
    const flagged = await signIn(server, id.email, "set by the admin");
    expect((await flagged.post("/api/auth/sign-out", {})).status).toBe(200);
    expect((await flagged.get("/api/me")).status).toBe(401);
  });
});
