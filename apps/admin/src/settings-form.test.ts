import { ApiError, type Setting } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { suggestedLocale, tokenFromHash } from "./install.ts";
import { languageName, languageOptions } from "./languages.ts";
import {
  bytesToMegabytes,
  changedValues,
  contentChanges,
  examplePath,
  inaccessibleSecrets,
  insertText,
  megabytesToBytes,
  permalinkChoice,
  permalinkProblems,
  plainValues,
} from "./settings-form.ts";

const secret = (key: string, error: string | null): Setting => ({
  key,
  locked: false,
  value: null,
  secret: {
    key,
    source: "encrypted",
    env: null,
    required: false,
    locked: false,
    available: error === null,
    error,
  },
});

describe("the settings form", () => {
  it("sends only what changed", () => {
    const original = { siteName: "Shop", enabledLocales: ["en"], "media.maxBytes": 10 };
    expect(
      changedValues(original, { ...original, enabledLocales: ["en", "es"], siteName: "Shop" }),
    ).toEqual({ enabledLocales: ["en", "es"] });
    expect(changedValues(original, original)).toEqual({});
  });

  it("keeps secrets out of the plain values, and lists those that cannot be read", () => {
    const settings: Setting[] = [
      { key: "siteName", locked: true, value: "Shop", secret: null },
      secret("smtp.password", "The secret was encrypted with another key"),
      secret("s3.secretKey", null),
    ];
    expect(plainValues(settings)).toEqual({ siteName: "Shop" });
    expect(inaccessibleSecrets(settings).map((s) => s.key)).toEqual(["smtp.password"]);
  });

  it("converts sizes", () => {
    expect(bytesToMegabytes(10 * 1024 * 1024)).toBe(10);
    expect(megabytesToBytes(2.5)).toBe(2_621_440);
  });

  it("tells what a confirmation is about: moved posts, content in another language", () => {
    const conflict = new ApiError(409, "migration_needs_confirmation", "Confirm", {
      details: {
        status: "needsConfirmation",
        routes: { changed: 3, suffixed: 0, conflicts: [] },
        locale: { from: "en", to: "es-MX", entries: 12, singletons: 1 },
      },
    });
    expect(contentChanges(conflict)).toEqual({
      posts: 3,
      locale: { from: "en", to: "es-MX", entries: 12, singletons: 1 },
    });
    const posts = new ApiError(409, "migration_needs_confirmation", "Confirm", {
      details: { status: "needsConfirmation", routes: { changed: 1 } },
    });
    expect(contentChanges(posts)).toEqual({ posts: 1, locale: null });
    expect(contentChanges(new ApiError(400, "validation", "Invalid"))).toBeNull();
  });
});

describe("permalinks", () => {
  const sample = { id: "0192", slug: "hello-world", date: new Date("2026-12-05T23:30:00Z") };

  it("selects the preset a saved pattern is, else custom", () => {
    expect(permalinkChoice("/:slug")).toBe("name");
    expect(permalinkChoice("/:year/:month/:day/:slug")).toBe("date");
    expect(permalinkChoice("/:year/:month/:slug")).toBe("month");
    expect(permalinkChoice("/blog/:slug")).toBe("blog");
    expect(permalinkChoice("/:id")).toBe("custom");
  });

  it("shows a pattern with a post, its date in UTC like the server", () => {
    expect(examplePath("/:year/:month/:day/:slug", sample)).toBe("/2026/12/05/hello-world");
    expect(examplePath("/news/:id", sample)).toBe("/news/0192");
    expect(examplePath("/:nope", sample)).toBe("/:nope");
  });

  it("checks a pattern with the server's rules and messages", () => {
    expect(permalinkProblems("/blog/:slug")).toEqual([]);
    expect(permalinkProblems("/blog/:year")).toEqual([
      "The pattern must include :slug, :id or :path to identify the entry",
    ]);
    expect(permalinkProblems("/api/:slug").join(" ")).toMatch(/reserved prefix/);
  });

  it("inserts a key at the caret as a segment of its own", () => {
    expect(insertText("", 0, 0, ":slug")).toEqual({ text: "/:slug", caret: 6 });
    expect(insertText("/blog/", 6, 6, ":slug")).toEqual({ text: "/blog/:slug", caret: 11 });
    expect(insertText("/blog", 5, 5, ":slug")).toEqual({ text: "/blog/:slug", caret: 11 });
    expect(insertText("/:year/:slug", 6, 6, ":month")).toEqual({
      text: "/:year/:month/:slug",
      caret: 13,
    });
  });
});

describe("the site's language", () => {
  it("names languages in their own language, or in the admin's", () => {
    expect(languageName("es-MX")).toBe("Español (México)");
    expect(languageName("en-US")).toBe("English (United States)");
    expect(languageName("es-MX", "en")).toBe("Spanish (Mexico)");
  });

  it("offers the curated list, sorted, with the current tag even when it is not there", () => {
    const options = languageOptions("en", "gsw");
    expect(options.find((o) => o.value === "es-MX")).toMatchObject({
      label: "Español (México)",
      description: "Spanish (Mexico)",
    });
    expect(options.find((o) => o.value === "en")?.description).toBeUndefined();
    expect(options.some((o) => o.value === "gsw")).toBe(true);
    const labels = options.map((o) => o.label);
    expect(labels).toEqual([...labels].sort(new Intl.Collator("en").compare));
  });
});

describe("the installer", () => {
  it("reads the token from the link's fragment", () => {
    expect(tokenFromHash("#token=abc-DEF_1")).toBe("abc-DEF_1");
    expect(tokenFromHash("")).toBe("");
  });

  it("suggests the browser's language when it offers it", () => {
    expect(suggestedLocale(["es-AR", "en"], "en")).toBe("es");
    expect(suggestedLocale(["ja"], "en")).toBe("en");
  });
});
