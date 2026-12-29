import { describe, expect, it } from "vitest";
import { CmsConfigSchema } from "./config.ts";
import { StorageConfigSchema } from "./storage.ts";

const s3 = {
  driver: "s3",
  id: "main",
  endpoint: "https://s3.eu-west-1.amazonaws.com/",
  region: "eu-west-1",
  bucket: "site-media",
  accessKeyId: { $env: "S3_ACCESS_KEY_ID" },
  secretAccessKey: { $env: "S3_SECRET_ACCESS_KEY" },
} as const;

describe("media storage config", () => {
  it("defaults to local files", () => {
    expect(CmsConfigSchema.parse({}).media).toEqual({ storage: { driver: "local" } });
  });

  it("accepts an S3-compatible storage with its credentials as references", () => {
    expect(StorageConfigSchema.parse({ ...s3, publicBaseUrl: "https://cdn.example.com/" })).toEqual(
      {
        ...s3,
        endpoint: "https://s3.eu-west-1.amazonaws.com",
        forcePathStyle: false,
        publicBaseUrl: "https://cdn.example.com",
      },
    );
    expect(
      StorageConfigSchema.parse({ ...s3, forcePathStyle: true, prefix: "sites/blog" }),
    ).toMatchObject({ forcePathStyle: true, prefix: "sites/blog" });
  });

  it.each([
    ["a credential by value", { ...s3, secretAccessKey: "abc" }],
    ["an id that is not a slug", { ...s3, id: "Main Storage" }],
    ["no id", { ...s3, id: undefined }],
    ["an endpoint that is not http", { ...s3, endpoint: "ftp://example.com" }],
    ["a public URL with a query", { ...s3, publicBaseUrl: "https://cdn.example.com/?a=1" }],
    ["an invalid bucket", { ...s3, bucket: "Bad_Bucket" }],
    ["a prefix with a leading slash", { ...s3, prefix: "/sites" }],
    ["a prefix with ..", { ...s3, prefix: "a/../b" }],
    ["an unknown driver", { driver: "ftp" }],
    ["an unknown key", { ...s3, acl: "public-read" }],
  ])("rejects %s", (_label, input) => {
    expect(StorageConfigSchema.safeParse(input).success).toBe(false);
  });
});
