import {
  type Collection,
  type CollectionInput,
  CollectionSchema,
  type Field,
  type Singleton,
  type SingletonInput,
  SingletonSchema,
  type Subfield,
  toSnakeCase,
} from "@coreleaf/schema";
import { describeCollection, describeSingleton } from "./describe.ts";
import { definitionHash } from "./hash.ts";
import { fieldTableName, groupColumnName } from "./names.ts";
import type {
  ColumnDescription,
  ColumnType,
  ForeignKeyDescription,
  IndexDescription,
  TableDescription,
  TableSet,
} from "./types.ts";

/**
 * Migration plans for collection and singleton tables (ADR 0007). Planning is
 * pure: it compares two definitions and never reads the database. The dry run
 * (`previewMigration`) adds the row counts.
 */

/** A field renamed between two definitions. Paths use dots for subfields: `seo.metaTitle`. */
export interface FieldRename {
  /** Path in the previous definition. */
  from: string;
  /** Path in the next definition. */
  to: string;
}

/** What to do with the stored values of a removed `select` option. */
export interface OptionChange {
  /** Path of the field in the next definition. */
  field: string;
  /** The removed option value. */
  from: string;
  /** An option of the next definition, or `null` to clear the value. */
  to: string | null;
}

export type MigrationTarget =
  | {
      kind: "collection";
      previous?: CollectionInput | undefined;
      next?: CollectionInput | undefined;
    }
  | { kind: "singleton"; previous?: SingletonInput | undefined; next?: SingletonInput | undefined };

export interface PlanOptions {
  renames?: FieldRename[] | undefined;
  optionChanges?: OptionChange[] | undefined;
}

/** Where a value column lives, for reports: the table and the column that identifies a row. */
interface Located {
  table: string;
  /** Column that identifies a row in reports: `entry_id`, `locale` or `id`. */
  key: string;
  /** Path of the field in the next definition (the previous one for drops). */
  field: string;
}

export type MigrationStep =
  | { op: "createTable"; table: TableDescription }
  | { op: "createIndex"; table: string; index: IndexDescription; field: string }
  | { op: "dropIndex"; table: string; index: IndexDescription; field: string }
  | { op: "dropTable"; table: string; field: string }
  | { op: "renameTable"; from: string; to: string; field: string }
  | {
      op: "addColumn";
      table: string;
      column: ColumnDescription;
      foreignKey?: ForeignKeyDescription | undefined;
      index?: IndexDescription | undefined;
      field: string;
    }
  | ({ op: "dropColumn"; column: string } & Located)
  | ({ op: "renameColumn"; from: string; to: string } & Located)
  | ({ op: "backfill"; column: string; type: ColumnType; value: unknown } & Located)
  | {
      op: "backfillJoin";
      table: string;
      owner: { table: string; column: string };
      valueColumn: string;
      values: string[];
      field: string;
    }
  | ({
      op: "convertColumn";
      column: string;
      from: ColumnType;
      to: ColumnType;
      conversion: "rescale" | "wrapRichText" | "wrapList";
    } & Located)
  | ({
      op: "moveToJoinTable";
      column: string;
      join: TableDescription;
      valueColumn: string;
    } & Located)
  | ({
      op: "replaceOptions";
      storage: "value" | "list" | "join";
      column: string;
      /** `to` is `undefined` while the caller has not decided. */
      changes: { from: string; to: string | null | undefined }[];
    } & Located);

export interface Refusal {
  field: string;
  message: string;
}

export interface MigrationPlan {
  kind: "collection" | "singleton";
  slug: string;
  previousHash: string | null;
  nextHash: string | null;
  /** The parsed next definition, stored once the plan is applied. */
  next: Collection | Singleton | null;
  steps: MigrationStep[];
  /** Changes that phase 1 does not migrate. A plan with refusals cannot be applied. */
  refusals: Refusal[];
}

/** Steps that change or remove existing data. `replaceOptions` depends on usage (dry run). */
export function isDestructiveStep(step: MigrationStep): boolean | "ifUsed" {
  switch (step.op) {
    case "createTable":
    case "createIndex":
    case "dropIndex":
    case "addColumn":
    case "backfill":
    case "backfillJoin":
      return false;
    case "replaceOptions":
      return "ifUsed";
    default:
      return true;
  }
}

type Definition = Collection | Singleton;
type AnyField = Field | Subfield;

/** A `location` is planned as the group of its three columns (see `describe.ts`). */
const LOCATION_PARTS: Subfield[] = [
  { name: "lat", label: "Latitude", type: "number", required: false, integer: false },
  { name: "lng", label: "Longitude", type: "number", required: false, integer: false },
  { name: "address", label: "Address", type: "text", required: false },
];

export function planMigration(target: MigrationTarget, options: PlanOptions = {}): MigrationPlan {
  const parse = (input: CollectionInput | SingletonInput | undefined): Definition | null => {
    if (input === undefined) return null;
    return target.kind === "collection"
      ? CollectionSchema.parse(input)
      : SingletonSchema.parse(input as SingletonInput);
  };
  const previous = parse(target.previous);
  const next = parse(target.next);
  const slug = next?.slug ?? previous?.slug;
  if (slug === undefined) throw new Error("A migration needs a previous or a next definition");
  if (previous !== null && next !== null && previous.slug !== next.slug) {
    throw new Error(`Slugs differ: "${previous.slug}" and "${next.slug}"`);
  }
  const describe = (d: Definition): TableSet =>
    target.kind === "collection"
      ? describeCollection(d as Collection)
      : describeSingleton(d as Singleton);
  const plan: MigrationPlan = {
    kind: target.kind,
    slug,
    previousHash: previous === null ? null : definitionHash(previous),
    nextHash: next === null ? null : definitionHash(next),
    next,
    steps: [],
    refusals: [],
  };
  if (previous === null && next !== null) {
    plan.steps = describe(next).tables.map((table) => ({ op: "createTable", table }));
  } else if (previous !== null && next === null) {
    plan.steps = [...describe(previous).tables]
      .reverse()
      .map((table) => ({ op: "dropTable", table: table.name, field: table.field.join(".") }));
  } else if (previous !== null && next !== null) {
    new Differ(describe(next), options, plan).run(previous.fields, next.fields);
    // Compare index columns after renames; the apply engine renames
    // retained indexes, so only additions and removals become steps here.
    const drops: MigrationStep[] = [],
      creates: MigrationStep[] = [];
    for (const oldTable of describe(previous).tables) {
      let tableName = oldTable.name;
      const indexes = oldTable.indexes.map((index) => ({ ...index, columns: [...index.columns] }));
      for (const step of plan.steps) {
        if (step.op === "renameTable" && step.from === tableName) tableName = step.to;
        if (step.op === "renameColumn" && step.table === tableName)
          for (const index of indexes)
            index.columns = index.columns.map((column) =>
              column === step.from ? step.to : column,
            );
      }
      const newTable = describe(next).tables.find((table) => table.name === tableName);
      if (newTable === undefined) continue;
      const same = (a: IndexDescription, b: IndexDescription) =>
        a.unique === b.unique && a.columns.join(",") === b.columns.join(",");
      for (const index of indexes)
        if (
          index.columns.every((name) => newTable.columns.some((column) => column.name === name)) &&
          !newTable.indexes.some((wanted) => same(index, wanted))
        )
          drops.push({
            op: "dropIndex",
            table: tableName,
            index,
            field:
              oldTable.columns
                .find((column) => column.name === index.columns[0])
                ?.field.join(".") ?? oldTable.field.join("."),
          });
      for (const index of newTable.indexes)
        if (
          !indexes.some((old) => same(index, old)) &&
          !plan.steps.some(
            (step) =>
              step.op === "addColumn" &&
              step.table === tableName &&
              step.index?.name === index.name,
          )
        )
          creates.push({
            op: "createIndex",
            table: tableName,
            index,
            field:
              newTable.columns
                .find((column) => column.name === index.columns[0])
                ?.field.join(".") ?? newTable.field.join("."),
          });
    }
    plan.steps.push(...drops, ...creates);
  }
  return plan;
}

/** A set of fields stored in one table, with an optional column prefix (single groups). */
interface Container {
  /** Current name of the table (after any rename in the plan). */
  table: string;
  key: string;
  previousPrefix: string;
  nextPrefix: string;
  previousPath: string[];
  nextPath: string[];
  inGroup: boolean;
}

class Differ {
  private readonly next: TableSet;
  private readonly plan: MigrationPlan;
  private readonly renames = new Map<string, string>();
  private readonly usedRenames = new Set<string>();
  private readonly optionChanges: OptionChange[];
  private readonly usedOptionChanges = new Set<OptionChange>();

  constructor(next: TableSet, options: PlanOptions, plan: MigrationPlan) {
    this.next = next;
    this.plan = plan;
    this.optionChanges = options.optionChanges ?? [];
    for (const rename of options.renames ?? []) this.renames.set(rename.from, rename.to);
  }

  run(previousFields: Field[], nextFields: Field[]): void {
    const main = this.mainTable(this.next);
    this.validateRenames(previousFields, nextFields);
    this.compare(previousFields, nextFields, {
      table: main.name,
      key: main.primaryKey.columns[0] ?? "entry_id",
      previousPrefix: "",
      nextPrefix: "",
      previousPath: [],
      nextPath: [],
      inGroup: false,
    });
    for (const [from, to] of this.renames) {
      if (
        !this.usedRenames.has(from) &&
        !this.plan.refusals.some((r) => r.field === from || r.field === to)
      ) {
        this.refuse(
          from,
          `"${from}" cannot be renamed to "${to}": a field can only be renamed within its group`,
        );
      }
    }
    for (const change of this.optionChanges) {
      if (!this.usedOptionChanges.has(change)) {
        this.refuse(change.field, `Option change "${change.from}" does not match a removed option`);
      }
    }
  }

  private validateRenames(previousFields: Field[], nextFields: Field[]): void {
    const previousPaths = new Set(allPaths(previousFields));
    const nextPaths = new Set(allPaths(nextFields));
    for (const [from, to] of this.renames) {
      if (!previousPaths.has(from)) this.refuse(from, `Renamed field "${from}" does not exist`);
      else if (!nextPaths.has(to)) this.refuse(to, `Rename target "${to}" does not exist`);
      else if (nextPaths.has(from)) {
        this.refuse(from, `"${from}" still exists, so it cannot be renamed to "${to}"`);
      } else if (previousPaths.has(to)) {
        this.refuse(to, `"${to}" already exists in the previous definition`);
      }
    }
  }

  private compare(previousFields: AnyField[], nextFields: AnyField[], container: Container): void {
    const matched = new Set<AnyField>();
    for (const field of nextFields) {
      const nextPath = [...container.nextPath, field.name].join(".");
      const previousField = previousFields.find((p) => {
        const previousPath = [...container.previousPath, p.name].join(".");
        const renamedTo = this.renames.get(previousPath);
        if (renamedTo !== undefined) return renamedTo === nextPath;
        return p.name === field.name;
      });
      if (previousField === undefined) {
        this.add(field, container);
        continue;
      }
      matched.add(previousField);
      if (previousField.name !== field.name) {
        this.usedRenames.add([...container.previousPath, previousField.name].join("."));
      }
      this.change(previousField, field, container);
    }
    for (const field of previousFields) {
      if (!matched.has(field)) this.drop(field, container);
    }
  }

  // --- Added fields -------------------------------------------------------

  private add(field: AnyField, container: Container): void {
    const path = [...container.nextPath, field.name].join(".");
    const column = container.nextPrefix + toSnakeCase(field.name);
    if (field.type === "location") {
      for (const part of LOCATION_PARTS) {
        this.add(part, {
          ...container,
          nextPrefix: groupColumnName(column, ""),
          nextPath: [...container.nextPath, field.name],
          inGroup: true,
        });
      }
      return;
    }
    if (field.type === "group") {
      if (field.multiple) {
        this.plan.steps.push({ op: "createTable", table: this.nextTable(this.fieldTable(column)) });
        return;
      }
      for (const subfield of field.fields) {
        this.add(subfield, {
          ...container,
          nextPrefix: groupColumnName(column, ""),
          nextPath: [...container.nextPath, field.name],
          inGroup: true,
        });
      }
      return;
    }
    if (isJoinField(field, container)) {
      const join = this.nextTable(this.fieldTable(column));
      this.plan.steps.push({ op: "createTable", table: join });
      const values = "default" in field && Array.isArray(field.default) ? field.default : [];
      if (values.length > 0) {
        this.plan.steps.push({
          op: "backfillJoin",
          table: join.name,
          owner: { table: this.mainTable(this.next).name, column: container.key },
          valueColumn: "value",
          values: values.map(String),
          field: path,
        });
      }
      return;
    }
    const table = this.nextTable(container.table);
    const description = findColumn(table, column);
    this.plan.steps.push({
      op: "addColumn",
      table: container.table,
      column: description,
      foreignKey: table.foreignKeys.find((fk) => fk.columns[0] === column),
      index: table.indexes.find((i) => i.columns.length === 1 && i.columns[0] === column),
      field: path,
    });
    if ("default" in field && field.default !== undefined) {
      this.plan.steps.push({
        op: "backfill",
        table: container.table,
        key: container.key,
        column,
        type: description.type,
        value: field.default,
        field: path,
      });
    }
  }

  // --- Dropped fields -----------------------------------------------------

  private drop(field: AnyField, container: Container): void {
    const path = [...container.previousPath, field.name].join(".");
    const column = container.previousPrefix + toSnakeCase(field.name);
    if (field.type === "location") {
      for (const part of LOCATION_PARTS) {
        this.drop(part, {
          ...container,
          previousPrefix: groupColumnName(column, ""),
          previousPath: [...container.previousPath, field.name],
          inGroup: true,
        });
      }
      return;
    }
    if (field.type === "group" && !field.multiple) {
      for (const subfield of field.fields) {
        this.drop(subfield, {
          ...container,
          previousPrefix: groupColumnName(column, ""),
          previousPath: [...container.previousPath, field.name],
          inGroup: true,
        });
      }
      return;
    }
    if (field.type === "group" || isJoinField(field, container)) {
      this.plan.steps.push({ op: "dropTable", table: this.fieldTable(column), field: path });
      return;
    }
    this.plan.steps.push({
      op: "dropColumn",
      table: container.table,
      key: container.key,
      column,
      field: path,
    });
  }

  // --- Changed fields -----------------------------------------------------

  private change(previous: AnyField, next: AnyField, container: Container): void {
    const path = [...container.nextPath, next.name].join(".");
    const previousColumn = container.previousPrefix + toSnakeCase(previous.name);
    const nextColumn = container.nextPrefix + toSnakeCase(next.name);
    const located = { table: container.table, key: container.key, field: path };

    if (previous.type === "location" || next.type === "location") {
      if (previous.type !== next.type) {
        this.refuse(
          path,
          `Changing "${path}" from ${previous.type} to ${next.type} is not supported: add a new field, move the data with a script and remove the old one`,
        );
        return;
      }
      // A rename renames its three columns.
      this.compare(LOCATION_PARTS, LOCATION_PARTS, {
        ...container,
        previousPath: [...container.previousPath, previous.name],
        nextPath: [...container.nextPath, next.name],
        inGroup: true,
        previousPrefix: groupColumnName(previousColumn, ""),
        nextPrefix: groupColumnName(nextColumn, ""),
      });
      return;
    }

    if (previous.type === "group" || next.type === "group") {
      if (previous.type !== "group" || next.type !== "group") {
        this.refuse(path, `Changing "${path}" to or from a group is not supported`);
        return;
      }
      if (previous.multiple !== next.multiple) {
        this.refuse(
          path,
          `Changing "${path}" between a single and a multiple group is not supported`,
        );
        return;
      }
      const groupPaths = {
        previousPath: [...container.previousPath, previous.name],
        nextPath: [...container.nextPath, next.name],
        inGroup: true,
      };
      if (next.multiple) {
        const table = this.fieldTable(nextColumn);
        if (previousColumn !== nextColumn) {
          this.plan.steps.push({
            op: "renameTable",
            from: this.fieldTable(previousColumn),
            to: table,
            field: path,
          });
        }
        this.compare(previous.fields, next.fields, {
          ...groupPaths,
          table,
          key: "id",
          previousPrefix: "",
          nextPrefix: "",
        });
      } else {
        this.compare(previous.fields, next.fields, {
          ...container,
          ...groupPaths,
          previousPrefix: groupColumnName(previousColumn, ""),
          nextPrefix: groupColumnName(nextColumn, ""),
        });
      }
      return;
    }

    const previousJoin = isJoinField(previous, container);
    // Renames first: later steps use the new names.
    if (previousColumn !== nextColumn) {
      if (previousJoin) {
        this.plan.steps.push({
          op: "renameTable",
          from: this.fieldTable(previousColumn),
          to: this.fieldTable(nextColumn),
          field: path,
        });
      } else {
        this.plan.steps.push({
          op: "renameColumn",
          ...located,
          from: previousColumn,
          to: nextColumn,
        });
      }
    }

    if (previous.type !== next.type) {
      if (previous.type === "text" && next.type === "richText") {
        this.plan.steps.push({
          op: "convertColumn",
          ...located,
          column: nextColumn,
          from: { kind: "text" },
          to: { kind: "json" },
          conversion: "wrapRichText",
        });
        return;
      }
      this.refuse(
        path,
        `Changing "${path}" from ${previous.type} to ${next.type} is not supported: add a new field, move the data with a script and remove the old one`,
      );
      return;
    }

    if (previous.type === "select" && next.type === "select") {
      this.changeOptions(previous, next, previousJoin, nextColumn, located);
    }
    if (previous.type === "relation" && next.type === "relation" && previous.to !== next.to) {
      this.refuse(path, `Changing the target collection of "${path}" is not supported`);
      return;
    }
    if (previous.type === "term" && next.type === "term" && previous.taxonomy !== next.taxonomy) {
      this.refuse(path, `Changing the taxonomy of "${path}" is not supported`);
      return;
    }
    if (previous.type === "date" && next.type === "date" && previous.mode !== next.mode) {
      this.refuse(path, `Changing the date mode of "${path}" is not supported`);
      return;
    }
    if (previous.type === "number" && next.type === "number") {
      this.changeNumber(previous, next, nextColumn, located);
      return;
    }
    if ("multiple" in previous && "multiple" in next && previous.multiple !== next.multiple) {
      if (previous.multiple) {
        this.refuse(path, `Changing "${path}" from multiple to single is not supported`);
        return;
      }
      if (container.inGroup) {
        // Only `select` can be multiple inside a group: a JSON list column.
        this.plan.steps.push({
          op: "convertColumn",
          ...located,
          column: nextColumn,
          from: { kind: "text" },
          to: { kind: "json" },
          conversion: "wrapList",
        });
        return;
      }
      const join = this.nextTable(this.fieldTable(nextColumn));
      this.plan.steps.push({
        op: "moveToJoinTable",
        ...located,
        column: nextColumn,
        join,
        valueColumn: join.columns[1]?.name ?? "value",
      });
    }
  }

  private changeNumber(
    previous: Extract<AnyField, { type: "number" }>,
    next: Extract<AnyField, { type: "number" }>,
    column: string,
    located: Located,
  ): void {
    const from = numberType(previous);
    const to = numberType(next);
    if (from.kind === to.kind && (from.kind !== "decimal" || sameDecimals(from, to))) return;
    const fromDecimals = from.kind === "integer" ? 0 : from.kind === "decimal" ? from.decimals : -1;
    if (to.kind === "decimal" && fromDecimals >= 0 && to.decimals > fromDecimals) {
      this.plan.steps.push({
        op: "convertColumn",
        ...located,
        column,
        from,
        to,
        conversion: "rescale",
      });
      return;
    }
    this.refuse(
      located.field,
      `Changing "${located.field}" from ${describeNumber(from)} to ${describeNumber(to)} is not supported: only integers to decimals, and more decimal places, are`,
    );
  }

  private changeOptions(
    previous: Extract<AnyField, { type: "select" }>,
    next: Extract<AnyField, { type: "select" }>,
    previousJoin: boolean,
    column: string,
    located: Located,
  ): void {
    const kept = new Set(next.options.map((o) => o.value));
    const removed = previous.options.map((o) => o.value).filter((v) => !kept.has(v));
    if (removed.length === 0) return;
    const changes = removed.map((from) => {
      const change = this.optionChanges.find((c) => c.field === located.field && c.from === from);
      if (change === undefined) return { from, to: undefined };
      this.usedOptionChanges.add(change);
      if (change.to !== null && !kept.has(change.to)) {
        this.refuse(located.field, `Option "${change.to}" does not exist in "${located.field}"`);
      }
      return { from, to: change.to };
    });
    if (previousJoin) {
      this.plan.steps.push({
        op: "replaceOptions",
        storage: "join",
        table: this.fieldTable(column),
        key: this.ownerColumn(),
        column: "value",
        field: located.field,
        changes,
      });
    } else {
      this.plan.steps.push({
        op: "replaceOptions",
        storage: previous.multiple ? "list" : "value",
        ...located,
        column,
        changes,
      });
    }
  }

  // --- Helpers ------------------------------------------------------------

  private refuse(field: string, message: string): void {
    this.plan.refusals.push({ field, message });
  }

  private mainTable(set: TableSet): TableDescription {
    const main = set.tables[0];
    if (main === undefined) throw new Error(`No main table for "${set.slug}"`);
    return main;
  }

  private ownerColumn(): string {
    return this.mainTable(this.next).primaryKey.columns[0] ?? "entry_id";
  }

  private fieldTable(column: string): string {
    return fieldTableName(this.mainTable(this.next).name, column);
  }

  private nextTable(name: string): TableDescription {
    const table = this.next.tables.find((t) => t.name === name);
    if (table === undefined) throw new Error(`Table "${name}" is not in the next definition`);
    return table;
  }
}

function findColumn(table: TableDescription, name: string): ColumnDescription {
  const column = table.columns.find((c) => c.name === name);
  if (column === undefined) throw new Error(`Column "${name}" is not in table "${table.name}"`);
  return column;
}

/** Multiple fields outside groups have a join table; a multiple select in a group is a column. */
function isJoinField(field: AnyField, container: Container): boolean {
  return !container.inGroup && "multiple" in field && field.multiple && field.type !== "group";
}

function allPaths(fields: AnyField[], prefix: string[] = []): string[] {
  return fields.flatMap((field) => {
    const path = [...prefix, field.name];
    const own = path.join(".");
    return field.type === "group" ? [own, ...allPaths(field.fields, path)] : [own];
  });
}

function numberType(field: Extract<AnyField, { type: "number" }>): ColumnType {
  if (field.decimals !== undefined && field.decimals > 0) {
    return { kind: "decimal", decimals: field.decimals };
  }
  return field.integer || field.decimals === 0 ? { kind: "integer" } : { kind: "float" };
}

function sameDecimals(a: ColumnType, b: ColumnType): boolean {
  return a.kind === "decimal" && b.kind === "decimal" && a.decimals === b.decimals;
}

function describeNumber(type: ColumnType): string {
  return type.kind === "decimal" ? `${type.decimals} decimal places` : type.kind;
}
