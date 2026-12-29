import { ValidationError } from "@coreleaf/core";
import { StorageConfigSchema } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { storageFromConfig } from "./storage.ts";

const s3 = StorageConfigSchema.parse({
  driver: "s3",
  id: "main",
  endpoint: "https://s3.example.com",
  region: "auto",
  bucket: "site",
  publicBaseUrl: "https://media.example.org",
  accessKeyId: { $env: "S3_KEY" },
  secretAccessKey: { $env: "S3_SECRET" },
});
const context = {
  uploadsDir: "/tmp/uploads",
  env: { S3_KEY: "key", S3_SECRET: "secret" },
  baseUrl: "https://example.com",
};

describe("storage from cms.config.ts", () => {
  it("is local by default and S3 when configured", () => {
    expect(storageFromConfig({ driver: "local" }, context).id).toBe("local");
    const storage = storageFromConfig(s3, context);
    expect(storage.id).toBe("s3:main");
    expect(storage.publicUrl?.("2026/12/a.png")).toBe("https://media.example.org/2026/12/a.png");
  });

  it("needs the variables of its credentials", () => {
    const missing = () => storageFromConfig(s3, { ...context, env: { S3_KEY: "key" } });
    expect(missing).toThrow(ValidationError);
    expect(missing).toThrow(/S3_SECRET/);
  });

  it("refuses a public URL on the site's own origin", () => {
    for (const baseUrl of ["https://media.example.org", "https://media.example.org/blog/"]) {
      expect(() => storageFromConfig(s3, { ...context, baseUrl })).toThrow(/another origin/);
    }
    expect(() =>
      storageFromConfig(s3, { ...context, baseUrl: "http://media.example.org" }),
    ).not.toThrow();
  });
});
