import { isAbsolute, join, resolve } from "node:path";
import { parseEncryptionKey } from "@coreleaf/core";
import { MIN_PASSWORD_LENGTH } from "@coreleaf/schema";
import { z } from "zod";
import { servesHttps } from "./http/https.ts";
import { LOG_LEVELS } from "./log/logger.ts";
import { siteDirOf } from "./site/site-env.ts";

const optional = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value.trim() === "" ? undefined : value));

/** Server settings from environment variables (ADR 0014). */
/** `CMS_MAX_UPLOAD_BYTES` when unset: 64 MB. */
export const DEFAULT_HARD_UPLOAD_LIMIT = 64 * 1024 * 1024;

/** `CMS_MAX_JSON_BYTES` when unset: 2 MiB. */
export const DEFAULT_MAX_JSON_BYTES = 2 * 1024 * 1024;

/** The largest `CMS_MAX_JSON_BYTES` accepted: 32 MiB. */
export const MAX_JSON_BYTES_LIMIT = 32 * 1024 * 1024;

export const ServerConfigSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    HOST: z.string().min(1).optional(),
    NODE_ENV: z.string().optional(),
    /** The least severe level the log writes (ADR 0055). Default: info. */
    CMS_LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
    /** `1` logs whole client addresses, for debugging; otherwise /24 and /48 (ADR 0055). */
    CMS_LOG_FULL_IP: z.enum(["0", "1"]).optional(),
    /**
     * The site's folder (ADR 0061): `cms.config.ts`, `.env`, the exported
     * config and, by default, the data. Every relative path, in these
     * variables and in `cms.config.ts`, starts from it. Default: the current
     * directory. The CMS never writes in its own folder.
     */
    CMS_SITE_DIR: optional,
    /**
     * The site's data: the defaults of the database, the uploads and the
     * encryption key file derive from it (ADR 0025).
     */
    CMS_DATA_DIR: z.string().min(1).default("./data"),
    /** `sqlite:<path>` or `postgres://…`. Default: `sqlite:<CMS_DATA_DIR>/cms.db`. */
    CMS_DATABASE_URL: optional,
    /** The site's code definitions (ADR 0010, ADR 0016). */
    CMS_CONFIG_FILE: z.string().min(1).default("./cms.config.ts"),
    /** Where the config created in the admin is exported to and imported from (ADR 0010). */
    CMS_CONFIG_DIR: z.string().min(1).default("./config"),
    /**
     * Confirms destructive changes of code definitions for one boot, such as
     * a new URL pattern that moves published entries. Unset it afterwards.
     */
    CMS_CONFIRM_DESTRUCTIVE: optional.pipe(z.enum(["1", "true"]).optional()),
    /**
     * Boots without any plugin other than the bundled ones, to recover a
     * site a plugin broke (ADR 0033). Unset it once the plugin is fixed.
     */
    CMS_SAFE_MODE: optional.pipe(z.enum(["1", "true"]).optional()),
    /**
     * Set by `cms dev`: the installer's box for the starter's sample content
     * starts checked (ADR 0063). Unset elsewhere, so a deployed site never
     * loads it by mistake.
     */
    CMS_DEV: optional.pipe(z.enum(["1"]).optional()),
    /**
     * The hard upload limit, in bytes: the request body of an upload and the
     * setting `media.maxBytes` can never be larger. A proxy in front (nginx
     * `client_max_body_size`) must allow it too.
     */
    CMS_MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(DEFAULT_HARD_UPLOAD_LIMIT),
    /**
     * The largest request body of the API besides uploads, in bytes: JSON
     * and the preview's form (ADR 0017). Checked before the body is read.
     */
    CMS_MAX_JSON_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_JSON_BYTES_LIMIT)
      .default(DEFAULT_MAX_JSON_BYTES),
    /** Folder of the local media storage (ADR 0015). Default: `<CMS_DATA_DIR>/uploads`. */
    CMS_UPLOADS_DIR: optional,
    /**
     * The key of the secrets entered in the admin: 32 bytes in base64 (ADR 0025).
     * Without it, the key file `<CMS_DATA_DIR>/encryption.key` is used.
     */
    CMS_ENCRYPTION_KEY: optional.pipe(
      z
        .string()
        .refine((text) => {
          try {
            parseEncryptionKey(text);
            return true;
          } catch {
            return false;
          }
        }, "CMS_ENCRYPTION_KEY must be 32 bytes in base64. Generate one with: node -e \"console.log(require('node:crypto').randomBytes(32).toString('base64'))\"")
        .optional(),
    ),
    CMS_AUTH_SECRET: z
      .string({
        error:
          "CMS_AUTH_SECRET is required. Generate one with: node -e \"console.log(require('node:crypto').randomBytes(32).toString('base64url'))\"",
      })
      .min(32, "CMS_AUTH_SECRET must have at least 32 characters"),
    /** Required in production: cookies and trusted origins depend on it. */
    CMS_BASE_URL: optional.pipe(z.url().optional()),
    CMS_ADMIN_EMAIL: optional.pipe(z.email().optional()),
    CMS_ADMIN_PASSWORD: optional.pipe(
      z
        .string()
        .min(
          MIN_PASSWORD_LENGTH,
          `CMS_ADMIN_PASSWORD must have at least ${MIN_PASSWORD_LENGTH} characters`,
        )
        .optional(),
    ),
  })
  .superRefine((config, ctx) => {
    if (config.NODE_ENV === "production" && config.CMS_BASE_URL === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["CMS_BASE_URL"],
        message: "CMS_BASE_URL is required in production (e.g. https://example.com)",
      });
    }
    if ((config.CMS_ADMIN_EMAIL === undefined) !== (config.CMS_ADMIN_PASSWORD === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["CMS_ADMIN_EMAIL"],
        message: "Set both CMS_ADMIN_EMAIL and CMS_ADMIN_PASSWORD, or neither",
      });
    }
  })
  .transform((config) => {
    // Every path is absolute from here on, from the site's folder (ADR 0061).
    const site = siteDirOf(config);
    const from = (path: string) => resolve(site, path);
    const dataDir = from(config.CMS_DATA_DIR);
    return {
      ...config,
      CMS_SITE_DIR: site,
      CMS_DATA_DIR: dataDir,
      CMS_CONFIG_FILE: from(config.CMS_CONFIG_FILE),
      CMS_CONFIG_DIR: from(config.CMS_CONFIG_DIR),
      CMS_DATABASE_URL:
        config.CMS_DATABASE_URL === undefined
          ? `sqlite:${join(dataDir, "cms.db")}`
          : sqliteFrom(site, config.CMS_DATABASE_URL),
      CMS_UPLOADS_DIR:
        config.CMS_UPLOADS_DIR === undefined
          ? join(dataDir, "uploads")
          : from(config.CMS_UPLOADS_DIR),
      production: config.NODE_ENV === "production",
      confirmDestructive: config.CMS_CONFIRM_DESTRUCTIVE !== undefined,
      baseUrl: config.CMS_BASE_URL ?? `http://localhost:${config.PORT}`,
      // Secure cookies and HSTS follow the base URL, not NODE_ENV (ADR 0054).
      https: servesHttps(config.CMS_BASE_URL ?? "http://localhost"),
    };
  });

/** A SQLite URL's file from the site's folder; other URLs as they are. */
function sqliteFrom(site: string, url: string): string {
  if (!url.startsWith("sqlite:")) return url;
  const file = url.slice("sqlite:".length);
  return file === ":memory:" || isAbsolute(file) ? url : `sqlite:${resolve(site, file)}`;
}

export type ServerConfig = z.output<typeof ServerConfigSchema>;

/** Reads and validates the server config; the error lists every problem. */
export function loadConfig(env: Record<string, string | undefined>): ServerConfig {
  const result = ServerConfigSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) =>
        issue.path.length === 0
          ? `- ${issue.message}`
          : `- ${issue.path.join(".")}: ${issue.message}`,
      )
      .join("\n");
    throw new Error(`Invalid server configuration:\n${problems}`);
  }
  return result.data;
}
