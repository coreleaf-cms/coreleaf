import {
  authFlowTestSuite,
  caseInsensitiveTestSuite,
  normalTestSuite,
  testAdapter,
  transactionsTestSuite,
  uuidTestSuite,
} from "@better-auth/test-utils/adapter";
import type { BetterAuthOptions } from "better-auth";
import { getAuthTables } from "better-auth/db";
import { executorOf } from "../session.ts";
import { openTestDatabase, testDialects } from "../testing.ts";
import { authAdapter } from "./adapter.ts";

/**
 * Better Auth's own adapter test suites, on both dialects (ADR 0014). The
 * suites change the auth options (renamed tables and fields, extra fields,
 * plugin tables), so the tables are created here from those options; the
 * CMS tables come from the core migrations.
 */

const quote = (identifier: string) => `"${identifier.replaceAll('"', '""')}"`;

function columnType(dialect: "sqlite" | "postgres", type: unknown): string {
  switch (type) {
    case "boolean":
      return dialect === "sqlite" ? "INTEGER" : "BOOLEAN";
    case "date":
      return dialect === "sqlite" ? "INTEGER" : "TIMESTAMPTZ";
    case "number":
      return dialect === "sqlite" ? "REAL" : "DOUBLE PRECISION";
    default:
      return "TEXT";
  }
}

for (const dialect of testDialects()) {
  const test = await openTestDatabase(dialect);
  const executor = executorOf(test.database);
  let created: string[] = [];

  async function runMigrations(options: BetterAuthOptions): Promise<void> {
    for (const table of [...created].reverse()) {
      await executor.run(
        `DROP TABLE IF EXISTS ${quote(table)}${dialect === "postgres" ? " CASCADE" : ""}`,
      );
    }
    created = [];
    const tables = Object.values(getAuthTables(options)).sort(
      (a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER),
    );
    for (const table of tables) {
      const columns = [`${quote("id")} TEXT PRIMARY KEY`];
      for (const [key, field] of Object.entries(table.fields)) {
        const name = field.fieldName ?? key;
        let column = `${quote(name)} ${columnType(dialect, field.type)}`;
        if (field.unique === true) column += " UNIQUE";
        if (field.references !== undefined) {
          const { model, field: targetField, onDelete = "cascade" } = field.references;
          const target = getAuthTables(options)[model];
          const targetColumn = target?.fields[targetField]?.fieldName ?? targetField;
          column += ` REFERENCES ${quote(target?.modelName ?? model)}(${quote(targetColumn)}) ON DELETE ${onDelete.toUpperCase()}`;
        }
        columns.push(column);
      }
      await executor.run(`CREATE TABLE ${quote(table.modelName)} (${columns.join(", ")})`);
      created.push(table.modelName);
    }
  }

  const { execute } = await testAdapter({
    adapter: () => authAdapter(test.database),
    runMigrations,
    prefixTests: dialect,
    tests: [
      normalTestSuite(),
      transactionsTestSuite(),
      caseInsensitiveTestSuite(),
      authFlowTestSuite(),
      uuidTestSuite(),
    ],
    onFinish: () => test.dispose(),
  });
  execute();
}
