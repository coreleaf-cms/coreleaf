/**
 * Runs the storage suite of the S3 driver against a real provider bucket
 * (Cloudflare R2, AWS, Spaces…), by hand and never in CI (ADR 0023). The
 * credentials come from local variables and never enter the repository:
 *
 *   CMS_TEST_S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com \
 *   CMS_TEST_S3_REGION=auto CMS_TEST_S3_BUCKET=<existing bucket> \
 *   CMS_TEST_S3_ACCESS_KEY=… CMS_TEST_S3_SECRET_KEY=… pnpm test:s3-live
 *
 * The bucket must exist; the tests write under a random prefix and remove it.
 */
import { spawnSync } from "node:child_process";

const required = [
  "CMS_TEST_S3_ENDPOINT",
  "CMS_TEST_S3_REGION",
  "CMS_TEST_S3_BUCKET",
  "CMS_TEST_S3_ACCESS_KEY",
  "CMS_TEST_S3_SECRET_KEY",
];
const missing = required.filter((name) => (process.env[name] ?? "") === "");
if (missing.length > 0) {
  console.error(`Set ${missing.join(", ")} to run the S3 suite against a real bucket.`);
  process.exit(1);
}

const result = spawnSync(
  "pnpm",
  ["--filter", "@coreleaf/core", "exec", "vitest", "run", "src/s3-storage.test.ts"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      CMS_TEST_S3_CREATE_BUCKET: process.env["CMS_TEST_S3_CREATE_BUCKET"] ?? "0",
    },
  },
);
process.exit(result.status ?? 1);
