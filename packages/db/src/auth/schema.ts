import type { BetterAuthOptions } from "better-auth";
import { uuidv7 } from "../uuid.ts";

/**
 * Better Auth options that map its models to the CMS tables (`cms_users`,
 * `cms_sessions`, `cms_accounts`, `cms_verifications`) and their snake_case
 * columns (ADR 0014). Spread them into the auth config with `authAdapter`.
 */
export const authSchemaOptions = {
  user: {
    modelName: "cms_users",
    fields: {
      emailVerified: "email_verified",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
    additionalFields: {
      // Set by the users service only (ADR 0009); users cannot change it.
      role: { type: "string", required: false, defaultValue: "contributor", input: false },
      // Set by the users service when an admin sets the password (phase 2 task 10, D5).
      mustChangePassword: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
        fieldName: "must_change_password",
      },
    },
  },
  session: {
    modelName: "cms_sessions",
    fields: {
      userId: "user_id",
      expiresAt: "expires_at",
      ipAddress: "ip_address",
      userAgent: "user_agent",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
  account: {
    modelName: "cms_accounts",
    fields: {
      userId: "user_id",
      accountId: "account_id",
      providerId: "provider_id",
      accessToken: "access_token",
      refreshToken: "refresh_token",
      idToken: "id_token",
      accessTokenExpiresAt: "access_token_expires_at",
      refreshTokenExpiresAt: "refresh_token_expires_at",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
  verification: {
    modelName: "cms_verifications",
    fields: { expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at" },
  },
  advanced: { database: { generateId: () => uuidv7() } },
} satisfies BetterAuthOptions;
