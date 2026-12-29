import type { RunningVisitorDimension } from "@coreleaf/core";

/** How long a user's value of a dimension is kept (ADR 0042): a changed level shows after it. */
export const DIMENSION_TTL_MS = 60_000;
/** How long a resolver may take before the anonymous value is used. */
export const DIMENSION_TIMEOUT_MS = 1000;
/** Users whose values are kept at once; the oldest go first. */
const MEMO_MAX = 10_000;

/** A visitor's value of each running dimension, and whether one of them failed. */
export interface VisitorValues {
  readonly values: ReadonlyMap<string, string>;
  /** A resolver threw, timed out or gave an unknown value: its anonymous value stands in. */
  readonly failed: boolean;
}

export interface Dimensions {
  /** The values of `user`, or the anonymous ones for `null`. Kept a minute per user. */
  valuesFor(user: { id: string; role: string } | null): Promise<VisitorValues>;
  /** The anonymous values, without awaiting anything. */
  anonymous(): VisitorValues;
  /** Forgets every kept value: a plugin was activated, deactivated or uninstalled. */
  clear(): void;
}

/**
 * The visitor dimensions of the running plugins (ADR 0042). A value is
 * computed by its plugin once a minute per user, a second at most, never on
 * each request; a failure gives the anonymous value and says so.
 */
export function createDimensions(options: {
  running: () => readonly RunningVisitorDimension[];
  warn?: ((message: string) => void) | undefined;
  ttlMs?: number | undefined;
  timeoutMs?: number | undefined;
  now?: (() => number) | undefined;
}): Dimensions {
  const ttlMs = options.ttlMs ?? DIMENSION_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DIMENSION_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const memo = new Map<string, { value: string; failed: boolean; expires: number }>();

  const anonymous = (): VisitorValues => ({
    values: new Map(options.running().map((dimension) => [dimension.name, dimension.anonymous])),
    failed: false,
  });

  async function resolve(
    dimension: RunningVisitorDimension,
    user: { id: string; role: string },
  ): Promise<{ value: string; failed: boolean }> {
    const key = `${dimension.name}\u0000${user.id}`;
    const kept = memo.get(key);
    if (kept !== undefined && kept.expires > now()) return kept;
    let timer: NodeJS.Timeout | undefined;
    let outcome: { value: string; failed: boolean };
    try {
      const value = await Promise.race([
        Promise.resolve().then(() => dimension.resolve(Object.freeze({ ...user }))),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`it did not answer within ${timeoutMs / 1000} s`)),
            timeoutMs,
          );
        }),
      ]);
      if (typeof value !== "string" || !dimension.values.includes(value)) {
        throw new Error(`"${String(value)}" is not one of its values`);
      }
      outcome = { value, failed: false };
    } catch (error) {
      options.warn?.(
        `The visitor dimension "${dimension.name}" of "${dimension.plugin}" gave the anonymous value: ${error instanceof Error ? error.message : String(error)}`,
      );
      outcome = { value: dimension.anonymous, failed: true };
    } finally {
      clearTimeout(timer);
    }
    // A failure is kept too, so a broken resolver is not called on every request.
    memo.delete(key);
    memo.set(key, { ...outcome, expires: now() + ttlMs });
    while (memo.size > MEMO_MAX) {
      const oldest = memo.keys().next().value;
      if (oldest === undefined) break;
      memo.delete(oldest);
    }
    return outcome;
  }

  return {
    anonymous,
    async valuesFor(user) {
      if (user === null) return anonymous();
      const running = options.running();
      if (running.length === 0) return { values: new Map(), failed: false };
      const resolved = await Promise.all(
        running.map(async (dimension) => [dimension.name, await resolve(dimension, user)] as const),
      );
      return {
        values: new Map(resolved.map(([name, { value }]) => [name, value])),
        failed: resolved.some(([, { failed }]) => failed),
      };
    },
    clear() {
      memo.clear();
    },
  };
}

/** The part of a cache key a page's dimensions add: the values it read, by name. */
export function dimensionSuffix(
  names: readonly string[],
  values: ReadonlyMap<string, string>,
): string {
  if (names.length === 0) return "";
  return ` [${names.map((name) => `${name}=${values.get(name) ?? ""}`).join(",")}]`;
}
