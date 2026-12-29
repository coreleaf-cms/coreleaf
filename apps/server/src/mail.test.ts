import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecureContext, TLSSocket } from "node:tls";
import type { MailEnvelope } from "@coreleaf/core";
import { SmtpMailConfigSchema } from "@coreleaf/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSmtpTransport, SMTP_TIMEOUTS, smtpMessage, smtpOptions } from "./mail.ts";

/** A self-signed certificate for `localhost`, made with OpenSSL for these tests. */
let certificate: { cert: string; key: string };
let folder: string;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "cms-smtp-"));
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1"],
      ...["-keyout", join(folder, "key.pem"), "-out", join(folder, "cert.pem")],
      ...["-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1"],
    ],
    { stdio: "ignore" },
  );
  certificate = {
    cert: readFileSync(join(folder, "cert.pem"), "utf8"),
    key: readFileSync(join(folder, "key.pem"), "utf8"),
  };
}, 30_000);
afterAll(() => rmSync(folder, { recursive: true, force: true }));

interface Received {
  tls: boolean;
  auth: string | null;
  from: string;
  to: string[];
  data: string;
}

/**
 * Just enough SMTP for the transport: EHLO, STARTTLS (unless `starttls` is
 * false), AUTH PLAIN after TLS, MAIL, RCPT, DATA and QUIT.
 */
async function fakeSmtp(options: { starttls: boolean }) {
  const received: Received[] = [];
  const server: Server = createServer((raw) => {
    let socket: Socket | TLSSocket = raw;
    let tls = false;
    let auth: string | null = null;
    let from = "";
    let to: string[] = [];
    let data: string | null = null;
    let buffer = "";
    const reply = (line: string) => socket.write(`${line}\r\n`);
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        if (data !== null) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end === -1) return;
          data += buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          received.push({ tls, auth, from, to, data });
          data = null;
          reply("250 OK queued");
          continue;
        }
        const end = buffer.indexOf("\r\n");
        if (end === -1) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const verb = line.split(" ")[0]?.toUpperCase();
        if (verb === "EHLO") {
          const extensions = [
            ...(options.starttls && !tls ? ["STARTTLS"] : []),
            ...(tls ? ["AUTH PLAIN"] : []),
          ];
          if (extensions.length === 0) reply("250 localhost");
          else {
            reply("250-localhost");
            for (const [i, extension] of extensions.entries()) {
              reply(`${i === extensions.length - 1 ? "250 " : "250-"}${extension}`);
            }
          }
        } else if (verb === "STARTTLS" && options.starttls) {
          reply("220 Ready to start TLS");
          raw.removeListener("data", onData);
          socket = new TLSSocket(raw, {
            isServer: true,
            secureContext: createSecureContext(certificate),
          });
          socket.on("data", onData);
          socket.on("error", () => {});
          tls = true;
        } else if (verb === "AUTH") {
          auth = Buffer.from(line.split(" ")[2] ?? "", "base64").toString("utf8");
          reply("235 Authenticated");
        } else if (verb === "MAIL") {
          from = line;
          to = [];
          reply("250 OK");
        } else if (verb === "RCPT") {
          to.push(line);
          reply("250 OK");
        } else if (verb === "DATA") {
          data = "";
          reply("354 Go ahead");
        } else if (verb === "QUIT") {
          reply("221 Bye");
          socket.end();
        } else {
          reply("502 Not implemented");
        }
      }
    };
    raw.on("data", onData);
    raw.on("error", () => {});
    reply("220 localhost ESMTP fake");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return {
    port: address.port,
    received,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const config = (port: number) =>
  SmtpMailConfigSchema.parse({
    transport: "smtp",
    // An address, not a name: no DNS lookup to wait for.
    host: "127.0.0.1",
    port,
    auth: { user: { $env: "SMTP_USER" }, pass: { $env: "SMTP_PASS" } },
    from: { address: "site@example.com" },
  });
const env = { SMTP_USER: "site", SMTP_PASS: "s3cret" };

const envelope: MailEnvelope = {
  from: { address: "site@example.com", name: "Ana's Bakery" },
  to: ["owner@example.com", "sales@example.com"],
  replyTo: "visitor@example.org",
  subject: "New submission: Contacto — ñandú",
  text: "Name: Ana\nMessage: Hola\n.\nEnd",
};
const signal = new AbortController().signal;

// A TLS handshake and a whole SMTP dialogue: a busy machine needs more than 5 s.
describe("the SMTP transport (ADR 0059)", { timeout: 30_000 }, () => {
  it("fixes its options: TLS required, certificates checked, no file or URL access", () => {
    const options = smtpOptions(config(587), { env });
    expect(options).toEqual({
      host: "127.0.0.1",
      port: 587,
      secure: false,
      requireTLS: true,
      tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
      auth: { user: "site", pass: "s3cret" },
      ...SMTP_TIMEOUTS,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    // TLS from the start: nothing to upgrade.
    const secure = smtpOptions({ ...config(465), secure: true }, { env });
    expect(secure).toMatchObject({ secure: true, requireTLS: false });
    expect(secure.tls).toEqual({ rejectUnauthorized: true, minVersion: "TLSv1.2" });
  });

  it("needs its credentials' variables, naming the missing one", () => {
    expect(() => smtpOptions(config(587), { env: { SMTP_USER: "site" } })).toThrow(
      "The mail transport needs the environment variable SMTP_PASS, which is not set",
    );
  });

  it("gives the mailer only the envelope's keys", () => {
    expect(smtpMessage(envelope)).toEqual({
      from: { name: "Ana's Bakery", address: "site@example.com" },
      to: ["owner@example.com", "sales@example.com"],
      replyTo: "visitor@example.org",
      subject: envelope.subject,
      text: envelope.text,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    expect(Object.keys(smtpMessage({ ...envelope, replyTo: null }))).not.toContain("replyTo");
  });

  it("delivers over STARTTLS, authenticated, with the site as sender and nothing more", async () => {
    const server = await fakeSmtp({ starttls: true });
    try {
      const transport = createSmtpTransport(config(server.port), {
        env,
        testCa: certificate.cert,
      });
      await transport.send(envelope, signal);
      const [message] = server.received;
      expect(message).toMatchObject({
        tls: true,
        auth: "\u0000site\u0000s3cret",
        from: "MAIL FROM:<site@example.com>",
        to: ["RCPT TO:<owner@example.com>", "RCPT TO:<sales@example.com>"],
      });
      const headers = (message?.data ?? "").split("\r\n\r\n")[0] ?? "";
      const names = headers
        .split("\r\n")
        .filter((line) => /^[A-Za-z-]+:/.test(line))
        .map((line) => line.slice(0, line.indexOf(":")).toLowerCase());
      expect(names.sort()).toEqual(
        [
          "from",
          "to",
          "reply-to",
          "subject",
          "message-id",
          "date",
          "mime-version",
          "content-type",
          "content-transfer-encoding",
        ].sort(),
      );
      expect(headers).toContain('From: "Ana\'s Bakery" <site@example.com>');
      expect(headers).toContain("Reply-To: visitor@example.org");
    } finally {
      await server.close();
    }
  });

  it("refuses a server that does not offer STARTTLS: it never sends in plain text", async () => {
    const server = await fakeSmtp({ starttls: false });
    try {
      const transport = createSmtpTransport(config(server.port), {
        env,
        testCa: certificate.cert,
      });
      await expect(transport.send(envelope, signal)).rejects.toThrow();
      expect(server.received).toEqual([]);
    } finally {
      await server.close();
    }
  });

  it("refuses a certificate it cannot verify", async () => {
    const server = await fakeSmtp({ starttls: true });
    try {
      const transport = createSmtpTransport(config(server.port), { env });
      await expect(transport.send(envelope, signal)).rejects.toThrow();
      expect(server.received).toEqual([]);
    } finally {
      await server.close();
    }
  });
});
