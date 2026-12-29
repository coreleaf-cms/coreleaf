import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/dialects/postgres/schema.ts",
  out: "./migrations/postgres",
});
