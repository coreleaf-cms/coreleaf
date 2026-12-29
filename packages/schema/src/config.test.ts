import { describe, expect, it } from "vitest";
import { CmsConfigSchema } from "./config.ts";
import { SiteSettingsSchema } from "./settings.ts";

const notes = {
  slug: "notes",
  labels: { singular: "Note", plural: "Notes" },
  fields: [{ name: "title", label: "Title", type: "text" }],
} as const;

describe("CmsConfigSchema", () => {
  it("defaults to no definitions, posts enabled, local media, no other theme and a 64 MiB cache", () => {
    expect(CmsConfigSchema.parse({})).toEqual({
      collections: [],
      singletons: [],
      taxonomies: [],
      posts: true,
      media: { storage: { driver: "local" } },
      settings: {},
      themes: [],
      plugins: { packages: [], allowUploads: true, disabled: [] },
      cache: { maxBytes: 64 * 1024 * 1024 },
      server: {},
    });
  });

  it("trusts no proxy by default, and takes a preset or addresses and CIDRs, never both", () => {
    const parse = (trustedProxies: unknown) =>
      CmsConfigSchema.safeParse({ server: { trustedProxies } }).success;
    for (const ok of ["tunnel", ["10.0.0.0/8", "172.18.0.0/16", "fd00::/8", "10.0.0.2", "::1"]]) {
      expect(parse(ok)).toBe(true);
    }
    for (const bad of [
      "nginx",
      // Removed: Cloudflare reaching the server directly means HTTP to the origin (ADR 0053).
      "cloudflare",
      [],
      ["cloudflare"],
      ["10.0.0.0/8", "tunnel"],
      ["10.0.0.0/33"],
      ["example.com"],
    ]) {
      expect(parse(bad)).toBe(false);
    }
    expect(CmsConfigSchema.safeParse({ server: { other: true } }).success).toBe(false);
  });

  it("lists plugins by package name or path, allows uploads unless turned off, and turns plugins off", () => {
    const packages = ["@acme/forms", "./plugins/notes"];
    expect(CmsConfigSchema.parse({ plugins: { packages } }).plugins).toEqual({
      packages,
      allowUploads: true,
      disabled: [],
    });
    expect(CmsConfigSchema.parse({ plugins: { allowUploads: false } }).plugins).toEqual({
      packages: [],
      allowUploads: false,
      disabled: [],
    });
    expect(
      CmsConfigSchema.parse({ plugins: { disabled: ["@coreleaf/plugin-posts"] } }).plugins.disabled,
    ).toEqual(["@coreleaf/plugin-posts"]);
    for (const plugins of [
      ["@acme/forms"],
      { packages: [""] },
      { packages: ["@acme/forms", "@acme/forms"] },
      { disabled: ["@acme/forms", "@acme/forms"] },
      { disabled: [""] },
      { allowUploads: "no" },
      { trusted: true },
    ]) {
      expect(CmsConfigSchema.safeParse({ plugins }).success, JSON.stringify(plugins)).toBe(false);
    }
  });

  it("takes the page cache's size, 0 turning it off, and refuses another key", () => {
    expect(CmsConfigSchema.parse({ cache: { maxBytes: 0 } }).cache).toEqual({ maxBytes: 0 });
    expect(CmsConfigSchema.safeParse({ cache: { maxBytes: -1 } }).success).toBe(false);
    expect(CmsConfigSchema.safeParse({ cache: { maxBytes: 1.5 } }).success).toBe(false);
    expect(CmsConfigSchema.safeParse({ cache: { ttl: 60 } }).success).toBe(false);
  });

  it("lists themes by package name or path", () => {
    const themes = ["@acme/theme-dusk", "./themes/aurora"];
    expect(CmsConfigSchema.parse({ themes }).themes).toEqual(themes);
    expect(CmsConfigSchema.safeParse({ themes: [""] }).success).toBe(false);
    expect(CmsConfigSchema.safeParse({ themes: "theme-dusk" }).success).toBe(false);
  });

  it("names a default theme by its package name, or none (ADR 0064)", () => {
    expect(CmsConfigSchema.parse({}).defaultTheme).toBeUndefined();
    expect(CmsConfigSchema.parse({ defaultTheme: "starter" }).defaultTheme).toBe("starter");
    expect(CmsConfigSchema.parse({ defaultTheme: "@acme/theme-dusk" }).defaultTheme).toBe(
      "@acme/theme-dusk",
    );
    expect(CmsConfigSchema.safeParse({ defaultTheme: "./themes/starter" }).success).toBe(false);
    expect(CmsConfigSchema.safeParse({ defaultTheme: "" }).success).toBe(false);
  });

  it("accepts definitions, posts on or off and settings", () => {
    const config = CmsConfigSchema.parse({
      collections: [notes],
      settings: { "posts.permalink": "/:year/:month/:slug" },
    });
    expect(config.collections[0]?.slug).toBe("notes");
    expect(config.settings).toEqual({ "posts.permalink": "/:year/:month/:slug" });
    expect(CmsConfigSchema.parse({ posts: false }).posts).toBe(false);
  });

  it.each([
    [
      "posts: { routing }",
      { posts: { routing: { pattern: "/blog/:slug" } } },
      '"plugin.@coreleaf/plugin-posts.permalink"',
    ],
    ["media: { limits }", { media: { limits: { maxBytes: 1 } } }, '"media.maxBytes"'],
  ])("says where %s moved", (_label, input, key) => {
    const result = CmsConfigSchema.safeParse(input);
    expect(result.error?.issues[0]?.message).toContain(key);
  });

  it.each([
    ["an unknown key", { pages: false }],
    ["an invalid collection", { collections: [{ ...notes, slug: "Bad" }] }],
    ["unknown posts settings", { posts: { enabled: true } }],
    ["settings that are not an object", { settings: [] }],
  ])("rejects %s", (_label, input) => {
    expect(CmsConfigSchema.safeParse(input).success).toBe(false);
  });
});

describe("SiteSettingsSchema", () => {
  const shape = SiteSettingsSchema.shape;

  it.each([
    ["media.maxBytes", 1.5],
    ["media.maxBytes", 0],
    ["media.allowedMimeTypes", ["image/svg+xml"]],
    ["media.allowedMimeTypes", []],
    ["media.pdfDisposition", "embed"],
    ["siteName", "  "],
    ["defaultLocale", "EN"],
  ] as const)("rejects %s = %j", (key, value) => {
    expect(shape[key].safeParse(value).success).toBe(false);
  });

  it("takes scheduled backups to a private bucket of their own, never the media bucket nor a public URL (ADR 0060)", () => {
    const bucket = (bucket: string, endpoint = "https://acct.r2.cloudflarestorage.com") => ({
      driver: "s3",
      id: bucket,
      endpoint,
      region: "auto",
      bucket,
      accessKeyId: { $env: "KEY" },
      secretAccessKey: { $env: "SECRET" },
    });
    const media = {
      storage: { ...bucket("site-media"), publicBaseUrl: "https://media.example.com" },
    };
    const parsed = CmsConfigSchema.parse({ media, backups: { storage: bucket("site-backups") } });
    expect(parsed.backups).toMatchObject({ everyHours: 24, keep: 7, includeBucketMedia: false });

    const issues = (config: unknown) =>
      CmsConfigSchema.safeParse(config).error?.issues.map((issue) => issue.path.join(".")) ?? [];
    // The media bucket, even under another prefix: it is served to the public.
    expect(
      issues({
        media,
        backups: { storage: { ...bucket("site-media"), id: "b", prefix: "backups" } },
      }),
    ).toEqual(["backups.storage.bucket"]);
    expect(
      issues({
        media,
        backups: {
          storage: { ...bucket("site-media"), endpoint: "https://ACCT.r2.cloudflarestorage.com/" },
        },
      }),
    ).toEqual(["backups.storage.bucket"]);
    // A bucket of the same name at another provider is another bucket.
    expect(
      issues({ media, backups: { storage: bucket("site-media", "https://s3.example.com") } }),
    ).toEqual([]);
    expect(
      issues({
        backups: { storage: { ...bucket("site-backups"), publicBaseUrl: "https://b.example.com" } },
      }),
    ).toEqual(["backups.storage"]);
    expect(issues({ backups: { storage: bucket("site-backups"), keep: 0 } })).toEqual([
      "backups.keep",
    ]);
  });
});
