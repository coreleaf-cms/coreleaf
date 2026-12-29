import { describe, expect, it } from "vitest";
import { CmsConfigSchema } from "./config.ts";
import { MAIL_MAX_RECIPIENTS, MailConfigSchema, MailMessageSchema } from "./mail.ts";

const message = { to: ["owner@example.com"], subject: "New submission: Contact", text: "Hi" };

describe("a plugin's message (ADR 0059)", () => {
  it("takes bare addresses, a subject, plain text and an optional reply-to", () => {
    expect(
      MailMessageSchema.parse({ ...message, replyTo: "visitor@example.org", text: "a\nb" }),
    ).toEqual({ ...message, replyTo: "visitor@example.org", text: "a\nb" });
  });

  it("refuses any other key: no from, cc, bcc, headers or HTML", () => {
    for (const extra of [
      { from: "boss@example.com" },
      { cc: ["x@example.com"] },
      { bcc: ["x@example.com"] },
      { headers: { "X-Test": "1" } },
      { html: "<b>Hi</b>" },
      { attachments: [{ path: "/etc/passwd" }] },
    ]) {
      expect(MailMessageSchema.safeParse({ ...message, ...extra }).success).toBe(false);
    }
  });

  it("refuses CR, LF and any control character in the subject and the addresses", () => {
    for (const subject of ["Hi\r\nBcc: x@example.com", "Hi\nX: y", "Hi\u0000", "Hi\tthere"]) {
      const result = MailMessageSchema.safeParse({ ...message, subject });
      expect(result.success).toBe(false);
    }
    for (const address of [
      "a@example.com\r\nBcc: x@example.com",
      "a@example.com\n",
      "Name <a@example.com>",
      "a@example.com, b@example.com",
    ]) {
      expect(MailMessageSchema.safeParse({ ...message, to: [address] }).success).toBe(false);
      expect(MailMessageSchema.safeParse({ ...message, replyTo: address }).success).toBe(false);
    }
  });

  it("needs one to ten recipients", () => {
    expect(MailMessageSchema.safeParse({ ...message, to: [] }).success).toBe(false);
    const many = Array.from({ length: MAIL_MAX_RECIPIENTS + 1 }, (_, i) => `r${i}@example.com`);
    expect(MailMessageSchema.safeParse({ ...message, to: many }).success).toBe(false);
    expect(MailMessageSchema.safeParse({ ...message, to: many.slice(1) }).success).toBe(true);
  });
});

describe("the mail config (ADR 0059)", () => {
  const smtp = {
    transport: "smtp",
    host: "smtp.example.com",
    auth: { user: { $env: "SMTP_USER" }, pass: { $env: "SMTP_PASS" } },
    from: { address: "site@example.com" },
  };

  it("defaults to STARTTLS on 587 and 100 messages a plugin an hour", () => {
    expect(MailConfigSchema.parse(smtp)).toEqual({
      ...smtp,
      port: 587,
      secure: false,
      maxPerHour: 100,
    });
    expect(CmsConfigSchema.parse({ mail: smtp }).mail).toMatchObject({ host: "smtp.example.com" });
    expect(CmsConfigSchema.parse({}).mail).toBeUndefined();
  });

  it("takes credentials only as environment references, and refuses TLS options", () => {
    expect(
      MailConfigSchema.safeParse({ ...smtp, auth: { user: "me", pass: "secret" } }).success,
    ).toBe(false);
    for (const extra of [
      { tls: { rejectUnauthorized: false } },
      { ignoreTLS: true },
      { requireTLS: false },
      { url: "smtp://x" },
      { proxy: "http://x" },
      { service: "gmail" },
    ]) {
      expect(MailConfigSchema.safeParse({ ...smtp, ...extra }).success).toBe(false);
    }
  });

  it("refuses a sender with a line break or a display name in its address", () => {
    expect(
      MailConfigSchema.safeParse({ ...smtp, from: { address: "a@example.com", name: "A\r\nB" } })
        .success,
    ).toBe(false);
    expect(
      MailConfigSchema.safeParse({ ...smtp, from: { address: "A <a@example.com>" } }).success,
    ).toBe(false);
  });
});
