import { describe, expect, it } from "vitest";
import {
  type CachedPage,
  createMemoryPageCacheStore,
  createPageCache,
  keyWith,
  type RenderOutcome,
  sizeOf,
} from "./page-cache.ts";

const page = (html: string, reads: string[] = []): CachedPage => ({
  html,
  headers: { "content-type": "text/html; charset=utf-8" },
  etag: `"${html.length}"`,
  reads,
});

/** A promise and the function that settles it: a step of a controlled interleaving. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

describe("the in-memory store", () => {
  it("counts the key, the body, the headers and the tag index, and never exceeds its limit", () => {
    const store = createMemoryPageCacheStore({ maxBytes: 64 * 1024 });
    const one = page("x".repeat(100));
    const size = sizeOf("en /a", one, ["entry:1", "settings"]);
    expect(size).toBeGreaterThan(100 + "en /a".length + "entry:1settings".length);
    store.set("en /a", one, ["entry:1", "settings"]);
    expect(store.stats()).toEqual({ entries: 1, bytes: size, maxBytes: 64 * 1024 });

    for (let i = 0; i < 500; i += 1) {
      store.set(`en /p${i}`, page("y".repeat(1000 + (i % 7) * 100)), [`entry:${i}`, "settings"]);
      expect(store.stats().bytes).toBeLessThanOrEqual(64 * 1024);
    }
    expect(store.stats().entries).toBeGreaterThan(10);
  });

  it("drops the least recently used first", () => {
    const one = page("z".repeat(200));
    // Room for exactly 16 pages of this size: a page may take 1/16 of the limit.
    const store = createMemoryPageCacheStore({ maxBytes: sizeOf("en /a", one, []) * 16 });
    for (const key of ["en /a", "en /b", "en /c"]) store.set(key, one, []);
    store.get("en /a");
    // 13 more fill it; the 14th pushes out the least recently used: /b.
    // Keys of the same length, so every page costs the same.
    for (const letter of "defghijklmnopq") store.set(`en /${letter}`, one, []);
    expect(store.stats().entries).toBe(16);
    expect(store.get("en /b")).toBeUndefined();
    expect(store.get("en /a")).toBeDefined();
    expect(store.get("en /c")).toBeDefined();
  });

  it("refuses a page larger than 1/16 of the limit, and stores nothing at 0", () => {
    const store = createMemoryPageCacheStore({ maxBytes: 16 * 1024 });
    store.set("en /big", page("b".repeat(2000)), []);
    expect(store.get("en /big")).toBeUndefined();
    const off = createMemoryPageCacheStore({ maxBytes: 0 });
    off.set("en /a", page("a"), []);
    expect(off.stats()).toEqual({ entries: 0, bytes: 0, maxBytes: 0 });
  });

  it("drops by tag only the pages that carry it", () => {
    const store = createMemoryPageCacheStore({ maxBytes: 1024 * 1024 });
    store.set("en /a", page("a"), ["entry:1", "collection:posts"]);
    store.set("en /b", page("b"), ["entry:2"]);
    store.invalidateTags(["entry:1"]);
    expect(store.get("en /a")).toBeUndefined();
    expect(store.get("en /b")).toBeDefined();
    store.clear();
    expect(store.stats().entries).toBe(0);
  });
});

describe("keys", () => {
  it("sorts the parameters and keeps only those a path reads", () => {
    const params = new Map([
      ["page", "2"],
      ["color", "red"],
    ]);
    expect(keyWith("en /shop", params)).toBe("en /shop?color=red&page=2");
    expect(keyWith("en /shop", params, ["page"])).toBe("en /shop?page=2");
    expect(keyWith("en /about", params, [])).toBe("en /about");
  });
});

describe("the page cache", () => {
  const cache = () => createPageCache(createMemoryPageCacheStore({ maxBytes: 1024 * 1024 }));
  const stored = (key: string, html: string, tags: string[], reads: string[] = []) =>
    ({
      result: html,
      store: { key, page: page(html, reads), tags },
    }) satisfies RenderOutcome<string>;

  it("does not store a render that started before an invalidation of its tags", async () => {
    const pages = cache();
    const step = gate();
    const rendering = pages.render("en /a", async () => {
      await step.opened;
      return stored("en /a", "old", ["entry:1"]);
    });
    // The entry changes while the render reads it.
    pages.invalidateTags(["entry:1"]);
    step.open();
    expect(await rendering).toBe("old");
    expect(pages.lookup("en /a", new Map())).toBeUndefined();

    // Another tag's invalidation does not stop it; a clear does.
    const other = gate();
    const second = pages.render("en /a", async () => {
      await other.opened;
      return stored("en /a", "new", ["entry:1"]);
    });
    pages.invalidateTags(["entry:2"]);
    other.open();
    await second;
    expect(pages.lookup("en /a", new Map())?.html).toBe("new");

    const third = gate();
    const cleared = pages.render("en /b", async () => {
      await third.opened;
      return stored("en /b", "b", ["entry:3"]);
    });
    pages.clear();
    third.open();
    await cleared;
    expect(pages.lookup("en /b", new Map())).toBeUndefined();
  });

  it("renders once for concurrent misses of a key", async () => {
    const pages = cache();
    let renders = 0;
    const step = gate();
    const all = Array.from({ length: 20 }, () =>
      pages.render("en /a", async () => {
        renders += 1;
        await step.opened;
        return stored("en /a", "a", ["entry:1"]);
      }),
    );
    step.open();
    expect(await Promise.all(all)).toEqual(Array(20).fill("a"));
    expect(renders).toBe(1);
  });

  it("serves a path that reads no parameter for any of them, and counts hits and misses", async () => {
    const pages = cache();
    const params = new Map([["page", "7"]]);
    let renders = 0;
    for (let i = 0; i < 100; i += 1) {
      if (pages.lookup("en /about", params) !== undefined) continue;
      await pages.render("en /about?page=7", async () => {
        renders += 1;
        return stored("en /about", "about", ["entry:1"], []);
      });
    }
    expect(renders).toBe(1);
    expect(pages.stats()).toMatchObject({ hits: 99, misses: 1, entries: 1 });

    // A path that reads `page` is not served for another page.
    await pages.render("en /blog", async () => stored("en /blog", "page 1", [], ["page"]));
    expect(pages.lookup("en /blog", new Map([["page", "2"]]))).toBeUndefined();
    expect(pages.lookup("en /blog", new Map())?.html).toBe("page 1");
  });

  it("stores nothing when disabled", async () => {
    const off = createPageCache(createMemoryPageCacheStore({ maxBytes: 0 }));
    await off.render("en /a", async () => stored("en /a", "a", []));
    expect(off.enabled).toBe(false);
    expect(off.lookup("en /a", new Map())).toBeUndefined();
  });
});
