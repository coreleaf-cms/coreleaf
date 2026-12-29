// The site's config in production, behind Cloudflare Tunnel, with media on
// R2, mail through an SMTP server and daily backups to a bucket of their own.
// Installed as /srv/cms/cms.config.ts, in the site's folder, and checked with
// `/opt/cms/current/bin/cms config check` (the guide "Running in production").
// It needs no node_modules: `@coreleaf/plugin-kit` is the server's (ADR 0061).
import { defineConfig } from "coreleaf";

export default defineConfig({
  // #region server
  // cloudflared runs on this machine: the server listens on 127.0.0.1 only,
  // and reads the visitor's address from CF-Connecting-IP (ADR 0053).
  server: { trustedProxies: "tunnel" },
  // #endregion server
  // #region media
  media: {
    storage: {
      driver: "s3",
      // A name of your choice for this bucket; media remember it.
      id: "media",
      endpoint: "https://your-account-id.r2.cloudflarestorage.com",
      region: "auto",
      bucket: "site-media",
      accessKeyId: { $env: "CMS_S3_ACCESS_KEY_ID" },
      secretAccessKey: { $env: "CMS_S3_SECRET_ACCESS_KEY" },
    },
  },
  // #endregion media
  // #region mail
  // The SMTP server the site sends from: a form's notifications, the admin's
  // test message (ADR 0059). TLS is always required; port 587 uses STARTTLS.
  mail: {
    transport: "smtp",
    host: "smtp.example.com",
    port: 587,
    auth: { user: { $env: "CMS_SMTP_USER" }, pass: { $env: "CMS_SMTP_PASS" } },
    // An address of your domain, which your SPF and DKIM records allow.
    from: { address: "hello@example.com" },
  },
  // #endregion mail
  // #region backups
  // A backup every day to a private bucket of its own, never the media's,
  // with its own credentials; the newest 7 are kept (ADR 0060).
  backups: {
    storage: {
      driver: "s3",
      id: "backups",
      endpoint: "https://your-account-id.r2.cloudflarestorage.com",
      region: "auto",
      bucket: "site-backups",
      accessKeyId: { $env: "CMS_BACKUP_ACCESS_KEY_ID" },
      secretAccessKey: { $env: "CMS_BACKUP_SECRET_ACCESS_KEY" },
    },
    everyHours: 24,
    keep: 7,
  },
  // #endregion backups
});
