import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "./cli.ts";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function site(config: string, extra: Record<string, string> = {}) {
  const folder = mkdtempSync(join(tmpdir(), "cms-config-check-"));
  folders.push(folder);
  const file = join(folder, "cms.config.ts");
  writeFileSync(file, config);
  return {
    NODE_ENV: "production",
    CMS_BASE_URL: "https://example.com",
    CMS_AUTH_SECRET: "a".repeat(32),
    CMS_DATA_DIR: join(folder, "data"),
    CMS_CONFIG_FILE: file,
    ...extra,
  };
}

const R2 = `export default {
  server: { trustedProxies: "tunnel" },
  media: {
    storage: {
      driver: "s3",
      id: "media",
      endpoint: "https://account.r2.cloudflarestorage.com",
      region: "auto",
      bucket: "site-media",
      accessKeyId: { $env: "CMS_S3_ACCESS_KEY_ID" },
      secretAccessKey: { $env: "CMS_S3_SECRET_ACCESS_KEY" },
    },
  },
};
`;

const check = (env: Record<string, string>) => run(["config", "check"], env, process.stdin);

describe("cli config check", () => {
  it("says what the server would start with, without opening the database", async () => {
    const env = site(R2, { CMS_S3_ACCESS_KEY_ID: "id", CMS_S3_SECRET_ACCESS_KEY: "secret" });
    const result = await check(env);
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("Base URL: https://example.com (https: Secure cookies, HSTS)");
    expect(result.output).toContain("Listens on: 127.0.0.1, port 3000");
    expect(result.output).toContain('Trusted proxies: "tunnel"');
    expect(result.output).toContain('Media storage: s3 "media", bucket site-media');
    expect(result.output).not.toContain("Problem");
    // Nothing was created: no database, no data folder.
    expect(() => rmSync(env.CMS_DATA_DIR)).toThrow(/ENOENT/);
  });

  it("fails on a missing credential and on a tunnel asked to listen everywhere", async () => {
    const result = await check(site(R2, { HOST: "0.0.0.0" }));
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain("Problem: ");
    expect(result.output).toContain("forge a visitor's address");
    expect(result.output).toContain("CMS_S3_ACCESS_KEY_ID, which is not set");
  });

  it("fails on the environment and on a config that is not valid", async () => {
    const env = site("export default { server: { trustedProxies: [] } };\n");
    const missing = await check({ ...env, CMS_AUTH_SECRET: "" });
    expect(missing.exitCode).toBe(1);
    expect(missing.output).toContain("CMS_AUTH_SECRET");
    const invalid = await check(env);
    expect(invalid.exitCode).toBe(1);
    expect(invalid.output).toContain("trustedProxies");
  });

  it("checks the mail server's credentials (ADR 0059)", async () => {
    const mail = `export default {
  mail: {
    transport: "smtp",
    host: "smtp.example.com",
    auth: { user: { $env: "CMS_SMTP_USER" }, pass: { $env: "CMS_SMTP_PASS" } },
    from: { address: "hello@example.com" },
  },
};
`;
    const missing = await check(site(mail));
    expect(missing.exitCode).toBe(1);
    expect(missing.output).toContain("Mail: smtp smtp.example.com:587, from hello@example.com");
    expect(missing.output).toContain("CMS_SMTP_USER, which is not set");
    const set = await check(site(mail, { CMS_SMTP_USER: "user", CMS_SMTP_PASS: "pass" }));
    expect(set.exitCode).toBe(0);
    expect((await check(site("export default {};\n"))).output).toContain(
      "Mail: none: the site sends no email",
    );
  });

  it("notes a production base URL without https", async () => {
    const result = await check(
      site("export default {};\n", { CMS_BASE_URL: "http://example.com" }),
    );
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("Note: CMS_BASE_URL is http://example.com: without https");
  });

  it("describes scheduled backups, and names their missing credentials and Postgres as problems (ADR 0060)", async () => {
    const config = `export default {
  backups: {
    storage: {
      driver: "s3",
      id: "backups",
      endpoint: "https://account.r2.cloudflarestorage.com",
      region: "auto",
      bucket: "site-backups",
      accessKeyId: { $env: "CMS_BACKUP_KEY" },
      secretAccessKey: { $env: "CMS_BACKUP_SECRET" },
    },
    keep: 14,
  },
};`;
    const keys = { CMS_BACKUP_KEY: "k", CMS_BACKUP_SECRET: "s" };
    const good = await check(site(config, keys));
    expect(good.exitCode).toBe(0);
    expect(good.output).toContain(
      'Backups: every 24 h to s3 "backups", bucket site-backups, keeping 14',
    );
    const missing = await check(site(config));
    expect(missing.output).toContain(
      "backups.storage.accessKeyId: The backups' bucket needs the environment variable CMS_BACKUP_KEY, which is not set",
    );
    const postgres = await check(
      site(config, { ...keys, CMS_DATABASE_URL: "postgres://cms@localhost/cms" }),
    );
    expect(postgres.exitCode).toBe(1);
    expect(postgres.output).toContain("Problem: backups is set, but the database is Postgres");
  });

  it("checks defaultTheme against the site's themes, and notes when settings overrides it (ADR 0064)", async () => {
    const none = await check(site("export default {};"));
    expect(none.output).toContain("Theme: the base theme until one is chosen in Appearance");

    const base = await check(site('export default { defaultTheme: "@coreleaf/theme-base" };'));
    expect(base.exitCode).toBe(0);
    expect(base.output).toContain(
      "Theme: @coreleaf/theme-base until another is chosen in Appearance",
    );

    const missing = await check(site('export default { defaultTheme: "starter" };'));
    expect(missing.exitCode).toBe(1);
    expect(missing.output).toContain(
      'Problem: defaultTheme is "starter", but neither the base theme nor any theme listed in themes has that name.',
    );

    const fixed = await check(
      site(`export default {
  defaultTheme: "@coreleaf/theme-base",
  settings: { "theme.active": "@coreleaf/theme-base" },
};`),
    );
    expect(fixed.output).toContain("Theme: @coreleaf/theme-base, fixed in settings");
    expect(fixed.output).toContain(
      'Note: defaultTheme ("@coreleaf/theme-base") has no effect: settings sets "theme.active" to "@coreleaf/theme-base", which wins.',
    );
  });
});
