import { authFlowTestSuite, testAdapter } from "@better-auth/test-utils/adapter";
import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { sessionOf } from "../session.ts";
import { openTestDatabase, testDialects } from "../testing.ts";
import { getUserByEmail } from "../users.ts";
import { isUuidv7 } from "../uuid.ts";
import { authAdapter } from "./adapter.ts";
import { authSchemaOptions } from "./schema.ts";

/**
 * Better Auth on the real CMS tables, created by the core migrations: the
 * schema options must match `cms_users`, `cms_sessions`, `cms_accounts` and
 * `cms_verifications` column by column.
 */
for (const dialect of testDialects()) {
  const test = await openTestDatabase(dialect);
  const { execute } = await testAdapter({
    adapter: () => authAdapter(test.database),
    runMigrations: () => {},
    overrideBetterAuthOptions: (options) => ({ ...options, ...authSchemaOptions }),
    prefixTests: `${dialect}, CMS tables`,
    tests: [
      // Additional fields need columns the CMS tables do not have.
      authFlowTestSuite({ disableTests: { "should sign up with additional fields": true } }),
    ],
    onFinish: () => test.dispose(),
  });
  execute();
}

describe.each(testDialects())("Better Auth on the CMS tables (%s)", (dialect) => {
  it("stores users the users repository reads, and ignores a role in the input", async () => {
    const test = await openTestDatabase(dialect);
    try {
      const auth = betterAuth({
        ...authSchemaOptions,
        database: authAdapter(test.database),
        secret: "a-test-secret-that-is-long-enough-1234",
        baseURL: "http://localhost:3000",
        emailAndPassword: { enabled: true },
      });
      await auth.api.signUpEmail({
        body: {
          name: "Ada",
          email: "ada@example.com",
          password: "correct horse battery",
          role: "admin",
        } as never,
      });
      const user = await getUserByEmail(sessionOf(test.database), "ada@example.com");
      expect(user).toMatchObject({ name: "Ada", role: "contributor", emailVerified: false });
      expect(Date.parse(user?.createdAt ?? "")).not.toBeNaN();
      expect(isUuidv7(user?.id ?? "")).toBe(true);
    } finally {
      await test.dispose();
    }
  });
});
