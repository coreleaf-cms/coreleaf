/**
 * Change events (ADR 0028): what the core changed, told after the change is
 * committed, never inside its transaction. They feed the page cache and are
 * core-internal: plugins do not listen to them, and the circuit breaker of
 * ADR 0008 never switches a listener off. A listener that throws is logged
 * and the others still run; the change itself is already committed.
 */

/** Every change event and what it says. The page cache classifies each one. */
export interface ChangeEventMap {
  /**
   * Entries that are, were or become published changed: a write, a change of
   * status, the trash, a restore, a deletion or a move. A draft that stays a
   * draft emits nothing. `ids` also lists the entries whose path a move changed.
   */
  "entries:changed": { readonly collection: string; readonly ids: readonly string[] };
  /** A term was created, renamed, moved or deleted. */
  "term:changed": { readonly taxonomy: string; readonly id: string };
  /** A singleton's values changed. */
  "singleton:changed": { readonly slug: string };
  /** A menu or the menu locations changed, with the cache tags it invalidates. */
  "menus:changed": { readonly tags: readonly string[] };
  /** A media item's alternative text, its files or its existence changed. */
  "media:changed": { readonly id: string };
  /** A user's public profile (their name) changed, or the user was deleted. */
  "user:changed": { readonly id: string };
  /** Settings were stored, by key. */
  "settings:changed": { readonly keys: readonly string[] };
  /** A definition (collection, singleton, taxonomy) or a collection's routing changed. */
  "definitions:changed": Readonly<Record<string, never>>;
}

export type ChangeEventName = keyof ChangeEventMap;

/** The names, for tests that check each one is classified. */
export const CHANGE_EVENTS: readonly ChangeEventName[] = [
  "entries:changed",
  "term:changed",
  "singleton:changed",
  "menus:changed",
  "media:changed",
  "user:changed",
  "settings:changed",
  "definitions:changed",
];

export type ChangeListener = <N extends ChangeEventName>(name: N, event: ChangeEventMap[N]) => void;

export interface ChangeEvents {
  /** Called by the services after their commit. */
  emit<N extends ChangeEventName>(name: N, event: ChangeEventMap[N]): void;
  /** Returns a function that removes the listener. */
  listen(listener: ChangeListener): () => void;
}

export function createChangeEvents(
  logger: { error(message: string, details?: unknown): void } = console,
): ChangeEvents {
  const listeners = new Set<ChangeListener>();
  return {
    emit(name, event) {
      for (const listener of listeners) {
        try {
          listener(name, event);
        } catch (error) {
          logger.error(`A listener of ${name} failed`, error);
        }
      }
    },
    listen(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
