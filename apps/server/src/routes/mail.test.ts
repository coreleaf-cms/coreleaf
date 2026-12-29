import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MailEnvelope, MailTransport } from "@coreleaf/core";
import type { MailStatusResponse } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { ADMIN, bootTestServer, signInAdmin, signInAs, testFolder } from "../test-helpers.ts";

/** A transport that keeps what it sends, or refuses every message. */
function memoryTransport(refuse = false) {
  const sent: MailEnvelope[] = [];
  const transport: MailTransport = {
    async send(envelope) {
      if (refuse) throw new Error("535 Authentication failed");
      sent.push(envelope);
    },
  };
  return { sent, transport };
}

async function withMail(transport: MailTransport) {
  const folder = testFolder();
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({
      mail: {
        transport: "smtp",
        host: "smtp.example.com",
        auth: { user: { $env: "SMTP_USER" }, pass: { $env: "SMTP_PASS" } },
        from: { address: "site@example.com", name: "Ana's Bakery" },
      },
    })};\n`,
  );
  return bootTestServer(
    { CMS_SITE_DIR: folder },
    {
      env: { SMTP_USER: "a-token-user", SMTP_PASS: "a-secret-password" },
      mailTransport: transport,
    },
  );
}

describe("Settings › Email (ADR 0059)", () => {
  it("shows the transport read-only, never its credentials' values", async () => {
    const server = await withMail(memoryTransport().transport);
    const admin = await signInAdmin(server);
    const status = await admin.get<MailStatusResponse>("/api/mail/status");
    expect(status.status).toBe(200);
    expect(status.body).toEqual({
      transport: {
        host: "smtp.example.com",
        port: 587,
        secure: false,
        auth: { user: "SMTP_USER", password: "SMTP_PASS", set: true },
        from: { address: "site@example.com", name: "Ana's Bakery" },
        maxPerHour: 100,
      },
      queue: { pending: 0, dead: 0 },
    });
    expect(JSON.stringify(status.body)).not.toMatch(/a-token-user|a-secret-password/);
    const editor = await signInAs(server, "editor");
    expect((await editor.get("/api/mail/status")).status).toBe(403);
    expect((await editor.post("/api/mail/test", {})).status).toBe(403);
  });

  it("sends a test only to the admin who asks, 5 an hour", async () => {
    const { sent, transport } = memoryTransport();
    const server = await withMail(transport);
    const admin = await signInAdmin(server);
    const first = await admin.post("/api/mail/test", {});
    expect(first).toMatchObject({ status: 200, body: { sentTo: ADMIN.email } });
    expect(sent).toEqual([
      {
        from: { address: "site@example.com", name: "Ana's Bakery" },
        to: [ADMIN.email],
        replyTo: null,
        subject: "A test message from your site",
        text: "Your site sent this message from Settings › Email. If you are reading it, your site can send email.\n",
      },
    ]);
    for (let i = 0; i < 4; i += 1)
      expect((await admin.post("/api/mail/test", {})).status).toBe(200);
    const over = await admin.post("/api/mail/test", {});
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(sent).toHaveLength(5);
    // Another admin has their own five.
    const other = await signInAs(server, "admin", "other");
    expect((await other.post("/api/mail/test", {})).status).toBe(200);
    expect(sent.at(-1)?.to).toEqual([expect.stringMatching(/^other-\d+@example\.com$/)]);
  });

  it("says what the server answered when it refuses the test", async () => {
    const server = await withMail(memoryTransport(true).transport);
    const admin = await signInAdmin(server);
    const refused = await admin.post<{ error: { message: string } }>("/api/mail/test", {});
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(
      "The mail server did not take the message: 535 Authentication failed",
    );
  });

  it("has no transport and sends no test without mail in cms.config.ts", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    expect((await admin.get<MailStatusResponse>("/api/mail/status")).body).toEqual({
      transport: null,
      queue: { pending: 0, dead: 0 },
    });
    const refused = await admin.post<{ error: { message: string } }>("/api/mail/test", {});
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(
      "No mail server is configured: set mail in cms.config.ts",
    );
  });
});
