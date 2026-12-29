import { quote } from "../collections/ddl.ts";
import type { TableSet } from "../collections/types.ts";
import { fromDatabaseValue, toDatabaseValue } from "../collections/values.ts";
import { executorFor, type Session } from "../session.ts";
import { type FieldValues, fieldStore } from "./fields.ts";

/** The stored data of a singleton in one locale (ADR 0003, ADR 0013). */
export interface StoredSingleton {
  locale: string;
  values: FieldValues;
  createdAt: string;
  updatedAt: string;
}

export interface SingletonRepository {
  get(session: Session, locale: string): Promise<StoredSingleton | null>;
  /** Creates the locale's row, or changes the fields present in `values`. */
  save(session: Session, locale: string, values: FieldValues, time: string): Promise<void>;
  /** The locales that have a row. */
  locales(session: Session): Promise<string[]>;
  /**
   * Moves the row of `from` (and its child rows) to `to`, keeping its dates;
   * `false` when `from` has none. The caller makes sure `to` has none.
   */
  relabel(session: Session, from: string, to: string): Promise<boolean>;
}

/** The repository of one singleton, built from its table description. */
export function singletonRepository(set: TableSet): SingletonRepository {
  if (set.kind !== "singleton") throw new Error(`"${set.slug}" is not a singleton`);
  const fields = fieldStore(set);
  const table = quote(fields.main.name);

  const repository: SingletonRepository = {
    async get(session, locale) {
      const ex = executorFor(session);
      const [row] = await ex.all<{ created_at: unknown; updated_at: unknown }>(
        `SELECT created_at, updated_at FROM ${table} WHERE locale = ?`,
        [locale],
      );
      if (row === undefined) return null;
      const values = await fields.load(ex, [locale]);
      const time = (value: unknown) =>
        fromDatabaseValue(ex.dialect, { kind: "timestamp" }, value) as string;
      return {
        locale,
        values: values.get(locale) ?? {},
        createdAt: time(row.created_at),
        updatedAt: time(row.updated_at),
      };
    },

    async save(session, locale, values, time) {
      const ex = executorFor(session);
      const stamp = toDatabaseValue(ex.dialect, { kind: "timestamp" }, time);
      const changed = await ex.run(`UPDATE ${table} SET updated_at = ? WHERE locale = ?`, [
        stamp,
        locale,
      ]);
      if (changed > 0) {
        await fields.update(ex, locale, values);
        return;
      }
      const main = fields.mainInsert(ex, values);
      await ex.run(
        `INSERT INTO ${table} (${["locale", "created_at", "updated_at", ...main.columns].join(", ")}) VALUES (${["?", "?", "?", ...main.marks].join(", ")})`,
        [locale, stamp, stamp, ...main.params],
      );
      await fields.insertRows(ex, locale, values);
    },

    async locales(session) {
      const rows = await executorFor(session).all<{ locale: string }>(
        `SELECT locale FROM ${table} ORDER BY locale`,
      );
      return rows.map((row) => row.locale);
    },

    async relabel(session, from, to) {
      const stored = await repository.get(session, from);
      if (stored === null) return false;
      const ex = executorFor(session);
      const stamp = (time: string) => toDatabaseValue(ex.dialect, { kind: "timestamp" }, time);
      // `locale` is the key its child rows point to: copy the row, then drop the old one.
      const main = fields.mainInsert(ex, stored.values);
      await ex.run(
        `INSERT INTO ${table} (${["locale", "created_at", "updated_at", ...main.columns].join(", ")}) VALUES (${["?", "?", "?", ...main.marks].join(", ")})`,
        [to, stamp(stored.createdAt), stamp(stored.updatedAt), ...main.params],
      );
      await fields.insertRows(ex, to, stored.values);
      await ex.run(`DELETE FROM ${table} WHERE locale = ?`, [from]);
      return true;
    },
  };
  return repository;
}
