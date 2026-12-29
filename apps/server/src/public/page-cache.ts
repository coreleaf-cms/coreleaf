// The page cache (ADR 0028): a store of rendered pages by key, dropped by
// tag, and the rules around it: generations, so a render that raced an
// invalidation is never stored, and single-flight, so concurrent misses of a
// key render once. In memory, in this process; a shared store (Redis) is a
// later adapter of `PageCacheStore`.

/** A page as stored: what the pipeline answers, and what it read of the request. */
export interface CachedPage {
  readonly html: string;
  readonly headers: Readonly<Record<string, string>>;
  /** Strong, from the body's SHA-256: the server does not compress (ADR 0028). */
  readonly etag: string;
  /**
   * The query parameters the render read (`page`, the filters of task 10),
   * sorted. Its key holds only these, so another parameter cannot split it.
   */
  readonly reads: readonly string[];
}

export interface PageCacheStats {
  readonly entries: number;
  readonly bytes: number;
  readonly maxBytes: number;
}

export interface PageCacheStore {
  get(key: string): CachedPage | undefined;
  set(key: string, page: CachedPage, tags: readonly string[]): void;
  invalidateTags(tags: readonly string[]): void;
  clear(): void;
  stats(): PageCacheStats;
}

const encoder = new TextEncoder();
const bytesOf = (text: string): number => encoder.encode(text).length;

/** Bookkeeping of an entry and of each of its tags in the index, beyond their text. */
const ENTRY_OVERHEAD = 128;
const TAG_OVERHEAD = 48;

/**
 * What an entry costs: its key, its body, its headers and ETag, and its
 * place in the tag index (ADR 0028: `maxBytes` counts all of it).
 */
export function sizeOf(key: string, page: CachedPage, tags: readonly string[]): number {
  let size = ENTRY_OVERHEAD + bytesOf(key) + bytesOf(page.html) + bytesOf(page.etag);
  for (const [name, value] of Object.entries(page.headers)) size += bytesOf(name) + bytesOf(value);
  for (const read of page.reads) size += bytesOf(read);
  for (const tag of tags) size += TAG_OVERHEAD + bytesOf(tag) + bytesOf(key);
  return size;
}

/**
 * An LRU bounded in bytes. A page larger than 1/16 of `maxBytes` is not
 * stored, so one huge page cannot empty it; `maxBytes` 0 stores nothing.
 */
export function createMemoryPageCacheStore(options: { maxBytes: number }): PageCacheStore {
  const { maxBytes } = options;
  const largest = Math.floor(maxBytes / 16);
  // A Map keeps insertion order: the first key is the least recently used.
  const entries = new Map<string, { page: CachedPage; tags: readonly string[]; size: number }>();
  const byTag = new Map<string, Set<string>>();
  let bytes = 0;

  function remove(key: string): void {
    const entry = entries.get(key);
    if (entry === undefined) return;
    entries.delete(key);
    bytes -= entry.size;
    for (const tag of entry.tags) {
      const keys = byTag.get(tag);
      keys?.delete(key);
      if (keys?.size === 0) byTag.delete(tag);
    }
  }

  return {
    get(key) {
      const entry = entries.get(key);
      if (entry === undefined) return undefined;
      entries.delete(key);
      entries.set(key, entry);
      return entry.page;
    },
    set(key, page, tags) {
      remove(key);
      const unique = [...new Set(tags)];
      const size = sizeOf(key, page, unique);
      if (size > largest) return;
      while (bytes + size > maxBytes) {
        const oldest = entries.keys().next();
        if (oldest.done === true) return;
        remove(oldest.value);
      }
      entries.set(key, { page, tags: unique, size });
      bytes += size;
      for (const tag of unique) {
        let keys = byTag.get(tag);
        if (keys === undefined) {
          keys = new Set();
          byTag.set(tag, keys);
        }
        keys.add(key);
      }
    },
    invalidateTags(tags) {
      for (const tag of tags) for (const key of [...(byTag.get(tag) ?? [])]) remove(key);
    },
    clear() {
      entries.clear();
      byTag.clear();
      bytes = 0;
    },
    stats: () => ({ entries: entries.size, bytes, maxBytes }),
  };
}

/** What a render gave, for the cache to decide. */
export interface RenderOutcome<T> {
  readonly result: T;
  /** Set only when the page may be stored: a 200 without cookies, not a preview. */
  readonly store?: {
    readonly key: string;
    readonly page: CachedPage;
    readonly tags: readonly string[];
  };
}

export interface PageCacheStatsView extends PageCacheStats {
  /** Lookups since the server started that found a page, and those that did not. */
  readonly hits: number;
  readonly misses: number;
}

export interface PageCache {
  readonly enabled: boolean;
  /**
   * The page for a request: its full key (every parameter a render may read)
   * first, then by the key of its path, whose entry says which parameters
   * that path reads. `undefined` is a miss.
   */
  lookup(base: string, params: ReadonlyMap<string, string>): CachedPage | undefined;
  /**
   * Renders once for concurrent misses of a request key. The outcome is
   * stored only if none of its tags (nor the whole cache) was invalidated
   * since the render started.
   */
  render<T>(requestKey: string, work: () => Promise<RenderOutcome<T>>): Promise<T>;
  invalidateTags(tags: readonly string[]): void;
  clear(): void;
  /** How many times the whole cache was emptied: what was read for an older count is stale. */
  clears(): number;
  stats(): PageCacheStatsView;
}

/** A key: the path's key, then only the given parameters, sorted by name. */
export function keyWith(
  base: string,
  params: ReadonlyMap<string, string>,
  names?: readonly string[],
): string {
  const kept = [...params]
    .filter(([name]) => names === undefined || names.includes(name))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return kept.length === 0
    ? base
    : `${base}?${kept.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join("&")}`;
}

export function createPageCache(store: PageCacheStore): PageCache {
  const enabled = store.stats().maxBytes > 0;
  // Generations: every invalidation takes the next number; a tag remembers
  // its last one, a clear the whole cache's.
  let sequence = 0;
  let clearedAt = 0;
  let clears = 0;
  const invalidatedAt = new Map<string, number>();
  let rendering = 0;
  const inFlight = new Map<string, Promise<unknown>>();
  let hits = 0;
  let misses = 0;

  const raced = (since: number, tags: readonly string[]): boolean =>
    clearedAt > since || tags.some((tag) => (invalidatedAt.get(tag) ?? 0) > since);

  return {
    enabled,

    lookup(base, params) {
      if (!enabled) return undefined;
      const full = store.get(keyWith(base, params));
      if (full !== undefined) {
        hits += 1;
        return full;
      }
      const path = store.get(base);
      if (path !== undefined && params.size > 0) {
        const narrowed = keyWith(base, params, path.reads);
        const page = narrowed === base ? path : store.get(narrowed);
        if (page !== undefined) {
          hits += 1;
          return page;
        }
      }
      misses += 1;
      return undefined;
    },

    render<T>(requestKey: string, work: () => Promise<RenderOutcome<T>>): Promise<T> {
      const running = inFlight.get(requestKey);
      if (running !== undefined) return running as Promise<T>;
      const since = sequence;
      rendering += 1;
      const promise = (async () => {
        try {
          const outcome = await work();
          const { store: stored } = outcome;
          if (enabled && stored !== undefined && !raced(since, stored.tags)) {
            store.set(stored.key, stored.page, stored.tags);
          }
          return outcome.result;
        } finally {
          inFlight.delete(requestKey);
          rendering -= 1;
          // No render can race an old invalidation any more: forget them.
          if (rendering === 0) invalidatedAt.clear();
        }
      })();
      inFlight.set(requestKey, promise);
      return promise;
    },

    invalidateTags(tags) {
      sequence += 1;
      if (rendering > 0) for (const tag of tags) invalidatedAt.set(tag, sequence);
      store.invalidateTags(tags);
    },

    clear() {
      sequence += 1;
      clearedAt = sequence;
      clears += 1;
      store.clear();
    },

    clears: () => clears,

    stats: () => ({ ...store.stats(), hits, misses }),
  };
}
