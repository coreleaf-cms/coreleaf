import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { CMS_VERSION, discoverThemes } from "@coreleaf/core";
import { baseThemeDir, preactVersion } from "./boot.ts";
import { loadConfig } from "./config.ts";
import { smtpOptions } from "./mail.ts";
import { listenHost } from "./proxy/client-address.ts";
import { loadSiteConfig } from "./site-config.ts";
import { backupStorageFromConfig, storageFromConfig } from "./storage.ts";

export interface ConfigCheckResult {
  output: string;
  exitCode: number;
}

const describeProxies = (trusted: unknown): string =>
  trusted === undefined
    ? "none: the client's address is the connection's"
    : typeof trusted === "string"
      ? `"${trusted}"`
      : (trusted as readonly string[]).join(", ");

/**
 * Checks what a server would start with, without starting it nor opening the
 * database: the environment, `cms.config.ts`, the address it listens on and
 * the media storage's and the mail server's credentials (ADR 0053, ADR 0023,
 * ADR 0059). For a deployment, before
 * the first start and after editing either; exits with 1 on a problem.
 */
export async function checkConfig(
  env: Record<string, string | undefined>,
): Promise<ConfigCheckResult> {
  const problems: string[] = [];
  const notes: string[] = [];
  let config: ReturnType<typeof loadConfig>;
  try {
    config = loadConfig(env);
  } catch (error) {
    return { output: error instanceof Error ? error.message : String(error), exitCode: 1 };
  }
  const file = resolve(config.CMS_CONFIG_FILE);
  if (!existsSync(file)) notes.push(`No ${file}: the site would start with the defaults`);
  let site: Awaited<ReturnType<typeof loadSiteConfig>>;
  try {
    site = await loadSiteConfig(config.CMS_CONFIG_FILE, {
      info: () => {},
      warn: (message) => notes.push(message),
    });
  } catch (error) {
    return {
      output: `${file}:\n${error instanceof Error ? error.message : String(error)}`,
      exitCode: 1,
    };
  }
  const { trustedProxies } = site.server;
  let host = config.HOST ?? "all addresses";
  try {
    host = listenHost(trustedProxies, config.HOST) ?? host;
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }
  try {
    storageFromConfig(site.storage, {
      uploadsDir: config.CMS_UPLOADS_DIR,
      env,
      baseUrl: config.baseUrl,
    });
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }
  if (site.mail !== null) {
    try {
      smtpOptions(site.mail, { env });
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (site.backups !== null) {
    if (!config.CMS_DATABASE_URL.startsWith("sqlite:")) {
      problems.push(
        "backups is set, but the database is Postgres: scheduled backups are SQLite only. Back up Postgres with pg_dump, and remove backups from cms.config.ts (ADR 0060).",
      );
    }
    try {
      backupStorageFromConfig(site.backups.storage, env);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  const defaultTheme = defaultThemeCheck(site, config.CMS_SITE_DIR);
  if (defaultTheme.problem !== null) problems.push(defaultTheme.problem);
  if (defaultTheme.note !== null) notes.push(defaultTheme.note);
  if (config.production && !config.https) {
    notes.push(
      `CMS_BASE_URL is ${config.baseUrl}: without https, cookies are not Secure and there is no HSTS (ADR 0054). Use the address visitors use.`,
    );
  }
  const database = config.CMS_DATABASE_URL.split(":")[0];
  const lines = [
    `Config: ${existsSync(file) ? file : "defaults"}`,
    `Base URL: ${config.baseUrl}${config.https ? " (https: Secure cookies, HSTS)" : ""}`,
    `Listens on: ${host}, port ${config.PORT}`,
    `Trusted proxies: ${describeProxies(trustedProxies)}`,
    `Database: ${database}; data folder ${resolve(config.CMS_DATA_DIR)}`,
    `Media storage: ${site.storage.driver === "s3" ? `s3 "${site.storage.id}", bucket ${site.storage.bucket}` : `local files in ${resolve(config.CMS_UPLOADS_DIR)}`}`,
    `Backups: ${site.backups === null ? "none scheduled: make them with cms backup" : `every ${site.backups.everyHours} h to s3 "${site.backups.storage.id}", bucket ${site.backups.storage.bucket}, keeping ${site.backups.keep}`}`,
    `Theme: ${defaultTheme.line}`,
    `Mail: ${site.mail === null ? "none: the site sends no email" : `smtp ${site.mail.host}:${site.mail.port}, from ${site.mail.from.address}`}`,
    `Encryption key: ${env["CMS_ENCRYPTION_KEY"] ? "CMS_ENCRYPTION_KEY" : `the file in the data folder, created at the first start; keep a copy (ADR 0025)`}`,
    ...notes.map((note) => `Note: ${note}`),
    ...problems.map((problem) => `Problem: ${problem}`),
  ];
  return { output: lines.join("\n"), exitCode: problems.length > 0 ? 1 : 0 };
}

/**
 * What `defaultTheme` does (ADR 0064): a name the site has no theme by is a
 * problem (the site would start with the base theme), and `theme.active` in
 * `settings` leaves it without effect.
 */
function defaultThemeCheck(
  site: Awaited<ReturnType<typeof loadSiteConfig>>,
  siteDir: string,
): { line: string; problem: string | null; note: string | null } {
  const locked = site.settings["theme.active"];
  const name = site.defaultTheme;
  if (name === null) {
    return {
      line:
        typeof locked === "string"
          ? `${locked}, fixed in settings`
          : "the base theme until one is chosen in Appearance",
      problem: null,
      note: null,
    };
  }
  const found = discoverThemes({
    baseDir: baseThemeDir(),
    themes: site.themes,
    siteDir,
    coreVersion: CMS_VERSION,
    preactVersion: preactVersion(),
  }).find((theme) => theme.name === name || theme.source === name);
  const problem =
    found === undefined
      ? `defaultTheme is "${name}", but neither the base theme nor any theme listed in themes has that name. The site would start with the base theme.`
      : found.problem === null
        ? null
        : `defaultTheme is "${name}", which cannot be used (${found.problem.field}: ${found.problem.message}). The site would start with the base theme.`;
  if (typeof locked === "string") {
    return {
      line: `${locked}, fixed in settings`,
      problem,
      note: `defaultTheme ("${name}") has no effect: settings sets "theme.active" to "${locked}", which wins.`,
    };
  }
  return { line: `${name} until another is chosen in Appearance`, problem, note: null };
}
