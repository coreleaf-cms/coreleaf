// First: on an unsupported Node, the CLI stops here (ADR 0061).
import "./node-version-guard.ts";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import {
  CMS_VERSION,
  type ConfigImportResult,
  ConfigInvalidError,
  checkPackage,
  extractPackageZip,
  type ImportItem,
  isEncryptedValue,
  type PackageCheckProblem,
  SERVER_SHARED_IMPORTS,
  type StorageDriver,
  SYSTEM_ACTOR,
  ValidationError,
} from "@coreleaf/core";
import { getUserByEmail, listSettings, parseDatabaseUrl, sessionOf } from "@coreleaf/db";
import { createBackup } from "./backup/create.ts";
import { restoreBackup } from "./backup/restore.ts";
import { backupSourceOf, POSTGRES_BACKUP_REFUSED } from "./backup/source.ts";
import { createServer, preactVersion, type Server } from "./boot.ts";
import { DevRefused, startDev } from "./commands/dev.ts";
import { PackRefused, packFolder, zipBytes, zipName } from "./commands/pack.ts";
import { loadConfig } from "./config.ts";
import { checkConfig } from "./config-check.ts";
import { readConfigFolder, writeConfigFolder } from "./config-folder.ts";
import { createKeyFile, resolveEncryptionKey } from "./encryption-key.ts";
import { registerSiteImports } from "./shared-imports.ts";
import { loadSiteEnv, siteDirOf } from "./site/site-env.ts";
import { loadSiteConfig } from "./site-config.ts";
import { storageFromConfig } from "./storage.ts";

export interface CliResult {
  output: string;
  /** 0 on success; `config status` gives 1 when the config drifted. */
  exitCode: number;
}

const USAGE = `Usage:
  cli dev [--port <n>]              the server in development for the site's folder: its
                                    themes reload on save, and a change to cms.config.ts or
                                    .env starts it again. Says so when the port is in use
  cli start                         the server in production (NODE_ENV=production, unless
                                    the environment says otherwise)
  cli pack <folder> [out.zip]       packs a theme or a plugin into the zip the admin uploads,
                                    then checks it as an upload; exits with 1 on a problem.
                                    A plugin's zip holds what files of its package.json lists
  cli check <folder|zip> [--json] [--upload]
                                    checks a theme or plugin package without a site: its
                                    manifests and what its islands import; exits with 1 on
                                    a problem (theme check, plugin check: the same). With
                                    --upload, or in a folder without node_modules, as a zip
                                    uploaded from the admin: its server code imports by name
                                    only what the server shares, and bundles the rest. A
                                    .zip is read as the admin reads an upload, and checked
                                    as one; its files' hash names the version it would be
  cli reset-password <email>        the new password is read from stdin
  cli config check                  checks the environment and cms.config.ts without starting
                                    the server nor opening the database: the address it listens
                                    on, its proxies, the media storage's credentials; exits
                                    with 1 on a problem
  cli config status                 exits with 1 on drift or on a secret that cannot be decrypted
  cli config export                 writes the config folder (CMS_CONFIG_DIR)
  cli config import [--prune] [--yes]
                                    shows the plan, asks for confirmation (--yes skips it)
  cli backup <file.tar.gz> [--include-bucket-media]
                                    a copy of the running site (SQLite): its database, the
                                    uploaded plugins and themes, the local media and, with
                                    the option, a bucket's; never the encryption key. Written
                                    with mode 600: it holds users and submissions
  cli restore <file.tar.gz> [--without-key]
                                    puts a backup on an empty site, with the server
                                    stopped. Without the backup's key it stops, unless
                                    --without-key: then the secrets are left out, to be
                                    written again, and a new key file is created
  cli key generate                  creates the encryption key file in CMS_DATA_DIR
  cli media process                 processes images stored without sharp and makes missing
                                    or outdated image variants (WebP); exits with 1 when
                                    one fails or an old file cannot be removed

The site's folder is CMS_SITE_DIR (default: the current directory). Its .env is read
under the environment's own variables, and every relative path starts from it.`;

/** The first line of the input, or "" when there is none. */
async function readLine(input: NodeJS.ReadableStream): Promise<string> {
  const lines = createInterface({ input, terminal: false });
  const next = await lines[Symbol.asyncIterator]().next();
  lines.close();
  return next.done === true ? "" : next.value;
}

/**
 * CMS command line (ADR 0010, ADR 0014). It runs on the server with
 * database access, so it acts as the system:
 *
 *   echo 'new password' | node src/cli.ts reset-password admin@example.com
 *   node src/cli.ts config import --yes
 */
export async function run(
  args: string[],
  env: Record<string, string | undefined>,
  input: NodeJS.ReadableStream,
): Promise<CliResult> {
  const [command, sub, ...rest] = args;
  // Needs no site: a theme's or plugin's author runs it in the package.
  if (command === "check") return await check(args.slice(1), env);
  if (command === "pack") return await pack(args.slice(1), env);
  if ((command === "theme" || command === "plugin") && sub === "check") {
    return await check(rest, env);
  }
  // Needs no database: run before the first start of a deployment.
  if (command === "config" && sub === "check") return await checkConfig(env);
  // Starts no server: its own connection would hold the database it replaces.
  if (command === "restore") return await restore(args.slice(1), env);
  const known =
    (command === "reset-password" && sub !== undefined) ||
    (command === "config" && (sub === "status" || sub === "export" || sub === "import")) ||
    (command === "key" && sub === "generate") ||
    (command === "backup" && sub !== undefined) ||
    (command === "media" && sub === "process");
  if (!known) throw new Error(USAGE);
  const server = await createServer(loadConfig(env), {
    logger: { info: () => {}, warn: () => {} },
    env,
  });
  try {
    if (command === "reset-password") return await resetPassword(server, sub ?? "", input);
    if (command === "key") return await generateKey(server);
    if (command === "backup") return await backup(server, sub ?? "", rest, env);
    if (command === "media") return await processMedia(server);
    if (sub === "status") return await status(server);
    if (sub === "export") return await exportConfig(server);
    const unknown = rest.filter((flag) => flag !== "--prune" && flag !== "--yes");
    if (unknown.length > 0) throw new Error(`Unknown option ${unknown.join(", ")}\n${USAGE}`);
    return await importConfig(server, input, {
      prune: rest.includes("--prune"),
      yes: rest.includes("--yes"),
    });
  } finally {
    await server.close();
  }
}

/**
 * `cms check <folder>` (ADR 0029, ADR 0036): reads a theme or a plugin as a
 * site would, and the imports of its scripts, without running anything. A
 * relative folder is resolved from where the command was typed (`INIT_CWD`,
 * which pnpm sets), so `pnpm cli check .` checks the folder you are in.
 */
async function check(
  args: readonly string[],
  env: Record<string, string | undefined>,
): Promise<CliResult> {
  const json = args.includes("--json");
  const unknown = args.filter(
    (arg) => arg.startsWith("-") && arg !== "--json" && arg !== "--upload",
  );
  const folders = args.filter((arg) => !arg.startsWith("-"));
  if (unknown.length > 0) throw new Error(`Unknown option ${unknown.join(", ")}\n${USAGE}`);
  const [folder] = folders;
  if (folder === undefined || folders.length > 1) throw new Error(USAGE);
  const target = resolve(env["INIT_CWD"] ?? process.cwd(), folder);
  if (target.endsWith(".zip") && existsSync(target) && statSync(target).isFile()) {
    return await checkZip(target, json);
  }
  return await checkFolder(target, args.includes("--upload"), json, null);
}

/**
 * `cms pack <folder> [out.zip]`: the zip of a theme or a plugin, written,
 * then checked as an upload. A zip that fails the check is removed.
 */
async function pack(
  args: readonly string[],
  env: Record<string, string | undefined>,
): Promise<CliResult> {
  const [folder, out, ...extra] = args;
  if (folder === undefined || folder.startsWith("-") || extra.length > 0) throw new Error(USAGE);
  const from = env["INIT_CWD"] ?? process.cwd();
  let packed: ReturnType<typeof packFolder>;
  try {
    packed = packFolder(resolve(from, folder));
  } catch (error) {
    if (!(error instanceof PackRefused)) throw error;
    return { output: error.message, exitCode: 1 };
  }
  const zip = resolve(from, out ?? zipName(packed.name, packed.version));
  const bytes = zipBytes(packed.entries);
  writeFileSync(zip, bytes);
  const checked = await checkZip(zip, false);
  if (checked.exitCode !== 0) rmSync(zip, { force: true });
  const head =
    checked.exitCode === 0
      ? `Packed ${packed.kind} ${packed.name}@${packed.version} into ${zip} (${packed.entries.length} files, ${bytes.length} bytes)`
      : `The zip of ${packed.name}@${packed.version} failed the upload check and was removed`;
  return {
    output: `${head}
${checked.output}`,
    exitCode: checked.exitCode,
  };
}

/**
 * A zip, read as the admin reads an upload (ADR 0044): extracted with every
 * check of an upload into a temporary folder, then checked as an upload. Its
 * files' hash is the version's, whatever the zip's dates or order.
 */
async function checkZip(zip: string, json: boolean): Promise<CliResult> {
  const temp = mkdtempSync(join(tmpdir(), "cms-check-"));
  try {
    let extracted: Awaited<ReturnType<typeof extractPackageZip>>;
    try {
      extracted = await extractPackageZip(zip, join(temp, "package"));
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      const messages = error.issues.map((issue) => issue.message);
      if (json) {
        return {
          output: JSON.stringify({ zip, upload: true, kind: null, problems: messages }, null, 2),
          exitCode: 1,
        };
      }
      return {
        output: [
          `Checked ${zip}`,
          ...messages.map((message) => `ERROR zip: ${message}`),
          `${messages.length} ${messages.length === 1 ? "problem" : "problems"}.`,
        ].join("\n"),
        exitCode: 1,
      };
    }
    return await checkFolder(extracted.root, true, json, { zip, hash: extracted.hash });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function checkFolder(
  dir: string,
  uploadAsked: boolean,
  json: boolean,
  zip: { zip: string; hash: string } | null,
): Promise<CliResult> {
  // Without node_modules, nothing but the server's shared names can resolve its imports (ADR 0044).
  const upload = uploadAsked || !existsSync(join(dir, "node_modules"));
  const result = await checkPackage(
    dir,
    { coreVersion: CMS_VERSION, preactVersion: preactVersion() },
    { upload },
  );
  const exitCode = result.problems.length > 0 ? 1 : 0;
  if (json) {
    const where = zip === null ? { folder: dir } : zip;
    return { output: JSON.stringify({ ...where, upload, ...result }, null, 2), exitCode };
  }
  const what =
    result.kind === null
      ? dir
      : `${result.kind} ${result.name ?? "(no name)"}${result.version === null ? "" : `@${result.version}`}`;
  const lines = [`Checked ${what}`];
  if (zip !== null) lines.push(`From ${zip.zip}; its files' hash: ${zip.hash}`);
  if (upload && result.kind === "plugin") {
    lines.push(
      `As an upload: its server code imports by name only ${SERVER_SHARED_IMPORTS.join(", ")} and Node's modules; bundle anything else.`,
    );
  } else if (upload && result.kind === "theme") {
    lines.push(
      "As an upload: a theme runs no code on the server; its scripts are islands' assets.",
    );
  }
  if (result.kind !== null && result.scripts.length > 0) {
    const n = result.scripts.length;
    lines.push(`Read the imports of ${n} ${n === 1 ? "script" : "scripts"}.`);
  }
  const where = (problem: PackageCheckProblem) => {
    if (problem.file === null) return problem.field;
    const at = `${problem.file}${problem.line === null ? "" : `:${problem.line}:${problem.column ?? 1}`}`;
    return problem.field === problem.file ? at : `${at} (${problem.field})`;
  };
  for (const problem of result.problems) lines.push(`ERROR ${where(problem)}: ${problem.message}`);
  // Warnings do not fail the check: a conditional may guard what they name (ADR 0058).
  for (const warning of result.warnings)
    lines.push(`WARNING ${where(warning)}: ${warning.message}`);
  lines.push(
    exitCode === 0
      ? "No problems."
      : `${result.problems.length} ${result.problems.length === 1 ? "problem" : "problems"}.`,
  );
  if (result.warnings.length > 0) {
    const n = result.warnings.length;
    lines.push(`${n} ${n === 1 ? "warning" : "warnings"}.`);
  }
  return { output: lines.join("\n"), exitCode };
}

/**
 * Creates the key file for a site installed without one (ADR 0025). Refuses
 * when the environment gives the key, when the file exists, and when the
 * database holds encrypted values, which a new key would orphan.
 */
async function generateKey(server: Server): Promise<CliResult> {
  const { encryption } = server;
  if (encryption.source === "env") {
    throw new Error("CMS_ENCRYPTION_KEY is set: it is the key, and a key file would be ignored");
  }
  if (encryption.source === "file") throw new Error(`The key file exists: ${encryption.file}`);
  const encrypted = (await listSettings(sessionOf(server.database))).filter((setting) =>
    isEncryptedValue(setting.value),
  );
  if (encrypted.length > 0) {
    throw new Error(
      `The database has secrets encrypted with a key that is missing (${encrypted.map((s) => s.key).join(", ")}); a new key cannot read them. Restore the key file, or enter those secrets again after creating a key.`,
    );
  }
  const created = createKeyFile(server.dataDir);
  return {
    output: [
      `Created the encryption key file ${created.file} (permissions 600).`,
      "Back it up with the database: without it, the secrets entered in the admin cannot be read.",
    ].join("\n"),
    exitCode: 0,
  };
}

async function resetPassword(
  server: Server,
  email: string,
  input: NodeJS.ReadableStream,
): Promise<CliResult> {
  const user = await getUserByEmail(sessionOf(server.database), email.toLowerCase());
  if (user === null) throw new Error(`No user with email ${email}`);
  const password = await readLine(input);
  await server.users.setPassword(user.id, password.trim(), { actor: SYSTEM_ACTOR });
  return {
    output: `Password changed for ${user.email}; their sessions were signed out`,
    exitCode: 0,
  };
}

/** `cms media process` (ADR 0023). */
async function processMedia(server: Server): Promise<CliResult> {
  const report = await server.media.process({ actor: SYSTEM_ACTOR });
  const lines = [
    report.processed === 0
      ? "No images needed processing."
      : `Processed ${report.processed} ${report.processed === 1 ? "image" : "images"}.`,
  ];
  if (report.variants > 0) {
    lines.push(
      `Generated ${report.variants} image ${report.variants === 1 ? "variant" : "variants"}.`,
    );
  }
  if (report.moved.length > 0) {
    const n = report.moved.length;
    lines.push(
      `The URL of ${n} media ${n === 1 ? "item" : "items"} changed; external links copied before stop working.`,
    );
    for (const item of report.moved) lines.push(`  ${item.from} -> ${item.to}`);
  }
  for (const item of report.failed) {
    lines.push(`Could not process ${item.filename} (${item.id}): ${item.reason}`);
  }
  if (report.orphans.removed > 0) {
    lines.push(`Removed ${report.orphans.removed} files left in the storage.`);
  }
  if (report.orphans.left.length > 0) {
    lines.push(
      `Could not remove ${report.orphans.left.length} old files; they are retried on the next run:`,
    );
    for (const key of report.orphans.left) lines.push(`  ${key}`);
  }
  if (report.processed > 0) {
    // The page cache lives in the server's memory: pages cached before still link the old files.
    lines.push("Restart the server so that cached pages link the new files.");
  }
  const incomplete = report.failed.length > 0 || report.orphans.left.length > 0;
  return { output: lines.join("\n"), exitCode: incomplete ? 1 : 0 };
}

async function status(server: Server): Promise<CliResult> {
  const result = await server.config.status({ actor: SYSTEM_ACTOR });
  const lines = [
    result.lastSync === null
      ? "Never exported or imported."
      : `Last ${result.lastSync.action}: ${result.lastSync.at}`,
    result.drift
      ? "Drift: the config in the database differs from the last export or import."
      : "No drift.",
  ];
  for (const secret of result.secrets) {
    const where =
      secret.source === "env"
        ? (secret.env ?? "")
        : secret.source === "encrypted"
          ? "encrypted"
          : "not configured";
    const state =
      secret.error !== null ? `ERROR: ${secret.error}` : secret.available ? "set" : "MISSING";
    lines.push(`Secret ${secret.key}: ${where} ${state}${secret.required ? " (required)" : ""}`);
  }
  // Notices do not fail the status: the site works around them.
  for (const notice of result.notices) lines.push(`Notice: ${notice.message}`);
  const media = await server.media.status();
  lines.push(`Media storage: ${media.storage}`);
  for (const other of media.otherStorages) {
    lines.push(
      `ERROR: ${other.count} media ${other.count === 1 ? "item is" : "items are"} in the storage ${other.storage}, not in the configured ${media.storage}; they answer 404`,
    );
  }
  lines.push(
    media.processing === "available"
      ? "Media processing: available (sharp)."
      : "Media processing: UNAVAILABLE. Install sharp and run `cms media process`.",
  );
  // A secret that cannot be decrypted is an error, like drift (ADR 0025);
  // so are media no storage serves (ADR 0023).
  const unreadable = result.secrets.some((secret) => secret.error !== null);
  const orphaned = media.otherStorages.length > 0;
  return {
    output: lines.join("\n"),
    exitCode: result.drift || unreadable || orphaned ? 1 : 0,
  };
}

/** `cms restore <file>` (ADR 0060): a file relative to where the command was typed. */
async function restore(
  args: readonly string[],
  env: Record<string, string | undefined>,
): Promise<CliResult> {
  const unknown = args.filter((arg) => arg.startsWith("-") && arg !== "--without-key");
  const files = args.filter((arg) => !arg.startsWith("-"));
  if (unknown.length > 0) throw new Error(`Unknown option ${unknown.join(", ")}\n${USAGE}`);
  const [archive] = files;
  if (archive === undefined || files.length > 1) throw new Error(USAGE);
  const config = loadConfig(env);
  const database = parseDatabaseUrl(config.CMS_DATABASE_URL);
  if (database.dialect !== "sqlite") throw new Error(POSTGRES_BACKUP_REFUSED);
  const dataDir = resolve(config.CMS_DATA_DIR);
  const siteConfigFile = resolve(config.CMS_CONFIG_FILE);
  let storage: StorageDriver | undefined;
  if (existsSync(siteConfigFile)) {
    const site = await loadSiteConfig(siteConfigFile, { info: () => {}, warn: () => {} });
    if (site.storage.driver !== "local") {
      storage = storageFromConfig(site.storage, {
        uploadsDir: config.CMS_UPLOADS_DIR,
        env,
        baseUrl: config.baseUrl,
      });
    }
  }
  const result = await restoreBackup(
    {
      dataDir,
      databaseFile: resolve(database.file),
      uploadsDir: resolve(config.CMS_UPLOADS_DIR),
      siteConfigFile,
      encryption: resolveEncryptionKey(env["CMS_ENCRYPTION_KEY"], dataDir),
    },
    {
      archive: resolve(env["INIT_CWD"] ?? process.cwd(), archive),
      withoutKey: args.includes("--without-key"),
      storage,
    },
  );
  const { manifest } = result;
  const lines = [
    `Restored the backup of ${manifest.createdAt} (CMS ${manifest.coreVersion}). Start the server: it migrates the database to this version first, if needed.`,
    `Dropped ${result.sessions} session(s), so everyone signs in again, and ${result.mail} queued message(s).`,
  ];
  if (result.createdKeyFile !== null) {
    lines.push(
      `Created a new encryption key file, ${result.createdKeyFile}: keep a copy of it outside this server.`,
    );
  }
  if (result.lostSecrets.length > 0) {
    lines.push(
      `Left out ${result.lostSecrets.length} secret(s) encrypted with the backup's key (${manifest.encryptionKeyId}): ${result.lostSecrets.join(", ")}. Write them again in the admin; System lists them. They stay in the backup: a restore with its key brings them back.`,
    );
  }
  if (result.restoredConfig !== null) {
    lines.push(
      `Wrote the backup's cms.config.ts to ${result.restoredConfig}, not in use: compare it with yours.`,
    );
  }
  if (manifest.environment.length > 0) {
    lines.push(
      `The backup's cms.config.ts names these environment variables: ${manifest.environment.join(", ")}.`,
    );
  }
  for (const warning of result.warnings) lines.push(`! ${warning}`);
  return { output: lines.join("\n"), exitCode: 0 };
}

/** `cms backup <file>` (ADR 0060): a file relative to where the command was typed. */
async function backup(
  server: Server,
  target: string,
  flags: readonly string[],
  env: Record<string, string | undefined>,
): Promise<CliResult> {
  const unknown = flags.filter((flag) => flag !== "--include-bucket-media");
  if (target.startsWith("-") || unknown.length > 0) {
    throw new Error(
      `Unknown option ${[target, ...unknown].filter((f) => f.startsWith("-")).join(", ")}\n${USAGE}`,
    );
  }
  const source = await backupSourceOf(server);
  const result = await createBackup(source, {
    file: resolve(env["INIT_CWD"] ?? process.cwd(), target),
    includeBucketMedia: flags.includes("--include-bucket-media"),
  });
  const lines = [
    `Backed up the site to ${result.file} (${result.bytes} bytes, mode 600).`,
    "It holds users and form submissions: keep it as private as the server.",
    result.manifest.encryptionKeyId === null
      ? "The site has no encryption key, so the backup has no secrets to read."
      : `It holds no encryption key (key ${result.manifest.encryptionKeyId}): keep the key file or CMS_ENCRYPTION_KEY somewhere else, or the secrets cannot be read after a restore.`,
  ];
  if (source.storage.id !== "local" && !result.manifest.storage.includesBucketMedia) {
    lines.push(
      `The media in the bucket (${source.storage.id}) are not in it: copy the bucket on its own, or run with --include-bucket-media.`,
    );
  }
  for (const key of result.missingMedia)
    lines.push(`! ${key} was deleted while the backup was made`);
  return { output: lines.join("\n"), exitCode: 0 };
}
async function exportConfig(server: Server): Promise<CliResult> {
  let report = { written: [] as string[], removed: [] as string[], kept: [] as string[] };
  const snapshot = await server.config.export(
    async (files) => {
      report = await writeConfigFolder(server.configDir, files);
    },
    { actor: SYSTEM_ACTOR },
  );
  const lines = [`Exported ${report.written.length} file(s) to ${server.configDir}`];
  for (const path of report.removed) lines.push(`  removed ${path}`);
  for (const path of report.kept) lines.push(`  kept ${path} (not a config file)`);
  for (const notice of snapshot.notices) lines.push(`! ${notice}`);
  return { output: lines.join("\n"), exitCode: 0 };
}

const SYMBOL: Record<ImportItem["action"], string> = {
  create: "+",
  update: "~",
  remove: "-",
  unchanged: "=",
  keep: "=",
};

/** The plan, one line per change. */
function describePlan(result: ConfigImportResult, ignored: string[]): string[] {
  const lines: string[] = [];
  for (const item of result.items) {
    if (item.action === "unchanged") continue;
    const note =
      item.action === "keep"
        ? " (no file; kept, --prune removes it)"
        : item.destructive
          ? " (removes or rewrites data)"
          : "";
    lines.push(`${SYMBOL[item.action]} ${item.action} ${item.kind} ${item.slug}${note}`);
    for (const problem of item.problems) lines.push(`    ${problem}`);
  }
  for (const change of result.settings) lines.push(`~ setting ${change.key}`);
  for (const path of ignored) lines.push(`  ignored ${path} (not a config file)`);
  for (const notice of result.notices) lines.push(`! ${notice}`);
  return lines;
}

/** The problems of each invalid file, as `details.files` of `config_invalid` lists them. */
function describeInvalidFiles(error: ConfigInvalidError): string[] {
  const lines = ["The config folder has invalid files; nothing changed:"];
  for (const { file, issues } of error.files) {
    lines.push(`  ${file}`);
    for (const issue of issues) {
      const where = issue.path.length === 0 ? "" : `${issue.path.join(".")}: `;
      lines.push(`    ${where}${issue.message}`);
    }
  }
  return lines;
}

async function importConfig(
  server: Server,
  input: NodeJS.ReadableStream,
  options: { prune: boolean; yes: boolean },
): Promise<CliResult> {
  const { files, ignored } = await readConfigFolder(server.configDir);
  const access = { actor: SYSTEM_ACTOR, prune: options.prune };
  let plan: ConfigImportResult;
  try {
    plan = await server.config.import(files, { ...access, dryRun: true });
  } catch (error) {
    if (error instanceof ConfigInvalidError) {
      return { output: describeInvalidFiles(error).join("\n"), exitCode: 1 };
    }
    throw error;
  }
  const lines = describePlan(plan, ignored);
  if (plan.status === "notApplicable") {
    return { output: ["The import cannot be applied:", ...lines].join("\n"), exitCode: 1 };
  }
  if (plan.status === "unchanged") {
    return { output: ["Nothing to import.", ...lines].join("\n"), exitCode: 0 };
  }
  if (!options.yes) {
    process.stderr.write(`${["Plan:", ...lines].join("\n")}\nApply? [y/N] `);
    const answer = (await readLine(input)).trim().toLowerCase();
    if (answer !== "y" && answer !== "yes") {
      return { output: "Cancelled; nothing changed.", exitCode: 1 };
    }
  }
  // Exactly the plan shown: if the site changed meanwhile, nothing is applied.
  const result = await server.config.import(files, {
    ...access,
    confirm: true,
    expectedPlanHash: plan.planHash,
  });
  if (result.status === "planChanged") {
    return {
      output: "The plan changed while it was shown; nothing changed. Run the import again.",
      exitCode: 1,
    };
  }
  const done = [`Imported from ${server.configDir}:`, ...describePlan(result, ignored)];
  if (result.items.some((item) => item.action !== "unchanged" && item.action !== "keep")) {
    done.push("Restart running servers so they load the imported definitions.");
  }
  return { output: done.join("\n"), exitCode: 0 };
}

/**
 * The command line's entry, for `node dist/cli.js` (the release archive's
 * `bin/cms`) and for `bin/cms.js` (a site that installed `coreleaf`).
 */
export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const [entryCommand] = argv;
  if (entryCommand === "dev") {
    // The server runs in a child process, which reads the site's `.env` itself:
    // so the environment it gets is the one before that file (the alpha, task 2).
    try {
      const session = await startDev({ env: { ...process.env }, args: argv.slice(1) });
      for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, session.stop);
      process.exitCode = await session.done;
    } catch (error) {
      console.error(error instanceof DevRefused || error instanceof Error ? error.message : error);
      process.exitCode = 1;
    }
    return;
  }
  if (entryCommand === "start") {
    // Production, unless the environment says otherwise; the server reads the site's `.env`.
    process.env["NODE_ENV"] ??= "production";
    await import("./main.ts");
    return;
  }
  // The site's `.env`, under what the environment already says, and its
  // files' imports by name from the server's copies (ADR 0061).
  loadSiteEnv(process.env);
  registerSiteImports(siteDirOf(process.env));
  try {
    const { output, exitCode } = await run([...argv], process.env, process.stdin);
    console.log(output);
    process.exitCode = exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

if (import.meta.main) await main();
