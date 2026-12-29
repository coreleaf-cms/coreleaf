import { createHash, randomBytes } from "node:crypto";
import { AwsClient } from "aws4fetch";
import { describe, expect, it } from "vitest";
import { ValidationError } from "./errors.ts";
import { createS3Storage, type S3StorageOptions } from "./s3-storage.ts";
import { describeStorageContract } from "./storage-contract.test-suite.ts";

/**
 * The shared storage suite against a real S3-compatible server when
 * `CMS_TEST_S3_ENDPOINT` names one: RustFS in CI (next to Postgres), or a real
 * provider with `pnpm test:s3-live`. Skipped otherwise. Each test works under
 * its own prefix of one bucket, removed afterwards.
 *
 * - `CMS_TEST_S3_ACCESS_KEY`, `CMS_TEST_S3_SECRET_KEY`: required with the endpoint.
 * - `CMS_TEST_S3_REGION` (default `us-east-1`), `CMS_TEST_S3_BUCKET` (default `cms-test`).
 * - `CMS_TEST_S3_CREATE_BUCKET=0`: the bucket exists; never create it (real providers).
 * - `CMS_TEST_S3_VIRTUAL_HOST=1`: also run the suite with virtual-host addressing
 *   (`<bucket>.<endpoint host>`), when the server and the DNS support it.
 */
const env = (name: string) => {
  const value = process.env[name];
  return value === undefined || value === "" ? undefined : value;
};
const endpoint = env("CMS_TEST_S3_ENDPOINT")?.replace(/\/+$/, "");
const region = env("CMS_TEST_S3_REGION") ?? "us-east-1";
const bucket = env("CMS_TEST_S3_BUCKET") ?? "cms-test";

/** A URL of the bucket: path-style or virtual-host. */
function bucketUrl(base: string, pathStyle: boolean): string {
  const url = new URL(base);
  return pathStyle ? `${url.origin}/${bucket}` : `${url.protocol}//${bucket}.${url.host}`;
}
const objectUrl = (base: string, key: string) =>
  `${bucketUrl(base, true)}/${key.split("/").map(encodeURIComponent).join("/")}`;

if (endpoint === undefined) {
  describe.skip("storage contract: s3 (set CMS_TEST_S3_ENDPOINT to run it)", () => {
    it("runs against an S3-compatible server", () => {});
  });
} else {
  const base = endpoint;
  const accessKeyId = env("CMS_TEST_S3_ACCESS_KEY");
  const secretAccessKey = env("CMS_TEST_S3_SECRET_KEY");
  if (accessKeyId === undefined || secretAccessKey === undefined) {
    throw new Error("CMS_TEST_S3_ENDPOINT needs CMS_TEST_S3_ACCESS_KEY and CMS_TEST_S3_SECRET_KEY");
  }
  const credentials = { accessKeyId, secretAccessKey };
  const admin = new AwsClient({ ...credentials, service: "s3", region, retries: 0 });
  let bucketReady: Promise<void> | null = null;

  const ensureBucket = () => {
    bucketReady ??= (async () => {
      const head = await admin.fetch(bucketUrl(base, true), { method: "HEAD" });
      if (head.ok) return;
      if (env("CMS_TEST_S3_CREATE_BUCKET") === "0") {
        throw new Error(`The test bucket ${bucket} is not available: HTTP ${head.status}`);
      }
      const created = await admin.fetch(bucketUrl(base, true), { method: "PUT" });
      const text = await created.text();
      if (!created.ok && !text.includes("BucketAlreadyOwnedByYou")) {
        throw new Error(`Could not create the test bucket: HTTP ${created.status} ${text}`);
      }
    })();
    return bucketReady;
  };

  /** Removes every object under the prefix (list, then delete one by one). */
  async function removePrefix(prefix: string): Promise<void> {
    const list = await admin.fetch(
      `${bucketUrl(base, true)}?list-type=2&prefix=${encodeURIComponent(`${prefix}/`)}`,
    );
    const keys = [...(await list.text()).matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]);
    for (const key of keys) {
      if (key !== undefined)
        await (await admin.fetch(objectUrl(base, key), { method: "DELETE" })).text();
    }
  }

  const freshPrefix = () => `run-${randomBytes(6).toString("hex")}`;
  const options = (
    prefix: string,
    overrides: Partial<S3StorageOptions> = {},
  ): S3StorageOptions => ({
    id: "test",
    endpoint: base,
    region,
    bucket,
    forcePathStyle: true,
    prefix,
    ...credentials,
    ...overrides,
  });
  const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
    yield bytes;
  }

  const styles: [string, boolean][] = [["path-style", true]];
  if (env("CMS_TEST_S3_VIRTUAL_HOST") === "1") styles.push(["virtual-host", false]);
  for (const [style, forcePathStyle] of styles) {
    describeStorageContract(`s3, ${style}`, async () => {
      await ensureBucket();
      const prefix = freshPrefix();
      return {
        storage: createS3Storage(options(prefix, { forcePathStyle })),
        cleanup: () => removePrefix(prefix),
      };
    });
  }

  /** What the server itself must refuse or keep: an emulator that skips them hides bugs. */
  describe("s3 server checks", () => {
    const bytes = new TextEncoder().encode("%PDF-1.7 test");
    const put = {
      size: bytes.byteLength,
      sha256: sha(bytes),
      contentType: "application/pdf",
      contentDisposition: 'attachment; filename="a.pdf"',
    };

    it("refuses requests signed with a wrong secret", async () => {
      await ensureBucket();
      const prefix = freshPrefix();
      const wrong = createS3Storage(options(prefix, { secretAccessKey: `${secretAccessKey}x` }));
      await expect(wrong.put("2026/12/a.pdf", once(bytes), put)).rejects.toMatchObject({
        name: "StorageRequestError",
        status: 403,
      });
      const right = createS3Storage(options(prefix));
      await right.put("2026/12/a.pdf", once(bytes), put);
      // A refused read is an error, never a missing file.
      await expect(wrong.get("2026/12/a.pdf")).rejects.toMatchObject({ status: 403 });
      await expect(wrong.exists("2026/12/a.pdf")).rejects.toMatchObject({ status: 403 });
      await removePrefix(prefix);
    });

    it("refuses a body that does not match the signed SHA-256", async () => {
      await ensureBucket();
      const prefix = freshPrefix();
      const key = `${prefix}/2026/12/tampered.txt`;
      const response = await admin.fetch(objectUrl(base, key), {
        method: "PUT",
        headers: {
          "content-type": "text/plain",
          "content-length": "3",
          "x-amz-content-sha256": sha(new TextEncoder().encode("xyz")),
        },
        body: "abc",
      });
      await response.text();
      expect(response.ok).toBe(false);
      expect(response.status).toBeGreaterThanOrEqual(400);
      const head = await admin.fetch(objectUrl(base, key), { method: "HEAD" });
      expect(head.status).toBe(404);
      await removePrefix(prefix);
    });

    it("keeps the type, disposition and cache headers given on put", async () => {
      await ensureBucket();
      const prefix = freshPrefix();
      const storage = createS3Storage(options(prefix));
      await storage.put("2026/12/a.pdf", once(bytes), put);
      for (const method of ["HEAD", "GET"]) {
        const response = await admin.fetch(objectUrl(base, `${prefix}/2026/12/a.pdf`), { method });
        if (method === "GET") expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
        expect(response.headers.get("content-type"), method).toBe("application/pdf");
        expect(response.headers.get("content-disposition"), method).toBe(
          'attachment; filename="a.pdf"',
        );
        expect(response.headers.get("cache-control"), method).toBe(
          "public, max-age=31536000, immutable",
        );
      }
      await removePrefix(prefix);
    });
  });
}

describe("s3 storage without a server", () => {
  const storage = createS3Storage({
    id: "main",
    endpoint: "https://s3.example.com",
    region: "auto",
    bucket: "site",
    prefix: "blog",
    publicBaseUrl: "https://cdn.example.com/",
    accessKeyId: "key",
    secretAccessKey: "secret",
  });

  it("is identified by its configuration id", () => {
    expect(storage.id).toBe("s3:main");
  });

  it("builds public URLs under the prefix", () => {
    expect(storage.publicUrl?.("2026/12/a b.png")).toBe(
      "https://cdn.example.com/blog/2026/12/a%20b.png",
    );
    expect(() => storage.publicUrl?.("../etc/passwd")).toThrow(ValidationError);
  });

  it("has no public URL without a public base URL", () => {
    const plain = createS3Storage({
      id: "main",
      endpoint: "https://s3.example.com",
      region: "auto",
      bucket: "site",
      accessKeyId: "key",
      secretAccessKey: "secret",
    });
    expect(plain.publicUrl).toBeUndefined();
  });
});
