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
import {
  collectionTableName,
  constraintName,
  fieldTableName,
  groupColumnName,
  singletonTableName,
} from "./names.ts";
import type {
  ColumnDescription,
  ColumnType,
  ForeignKeyDescription,
  IndexDescription,
  OnDelete,
  TableDescription,
  TableSet,
} from "./types.ts";

/** Core tables that generated tables reference. */
interface Target {
  table: string;
  column: string;
  /** What a deleted target does to the values that reference it. */
  onDelete: { single: OnDelete; multiple: OnDelete };
}

const ENTRIES: Target = {
  table: "cms_entries",
  column: "id",
  onDelete: { single: "set null", multiple: "cascade" },
};
/** Media in use cannot be deleted (ADR 0015). */
const MEDIA: Target = {
  table: "cms_media",
  column: "id",
  onDelete: { single: "restrict", multiple: "restrict" },
};
const TERMS: Target = {
  table: "cms_terms",
  column: "id",
  onDelete: { single: "set null", multiple: "cascade" },
};

const ID: ColumnType = { kind: "id" };

/** The table that owns the rows of join and child tables. */
interface Owner {
  table: string;
  /** Owner column in join and child tables, and the referenced column. */
  column: string;
  referencedColumn: string;
  type: ColumnType;
}

/** Describes the tables of a collection. The input is validated first. */
export function describeCollection(input: CollectionInput | Collection): TableSet {
  const collection = CollectionSchema.parse(input);
  const name = collectionTableName(collection.slug);
  const main = new TableBuilder(name, "main", []);
  main.column({ name: "entry_id", type: ID, notNull: true, field: [] });
  main.primaryKey(["entry_id"]);
  main.foreignKey(["entry_id"], ENTRIES.table, [ENTRIES.column], "cascade");
  const owner: Owner = { table: name, column: "entry_id", referencedColumn: "entry_id", type: ID };
  return {
    kind: "collection",
    slug: collection.slug,
    tables: describeFields(main, collection.fields, owner),
    locations: locationPaths(collection.fields),
  };
}

/** Describes the tables of a singleton: one row per locale. The input is validated first. */
export function describeSingleton(input: SingletonInput | Singleton): TableSet {
  const singleton = SingletonSchema.parse(input);
  const name = singletonTableName(singleton.slug);
  const main = new TableBuilder(name, "main", []);
  main.column({ name: "locale", type: { kind: "text" }, notNull: true, field: [] });
  main.column({ name: "created_at", type: { kind: "timestamp" }, notNull: true, field: [] });
  main.column({ name: "updated_at", type: { kind: "timestamp" }, notNull: true, field: [] });
  main.primaryKey(["locale"]);
  const owner: Owner = {
    table: name,
    column: "locale",
    referencedColumn: "locale",
    type: { kind: "text" },
  };
  return {
    kind: "singleton",
    slug: singleton.slug,
    tables: describeFields(main, singleton.fields, owner),
    locations: locationPaths(singleton.fields),
  };
}

/** Where `location` values are, groups included. */
function locationPaths(fields: readonly (Field | Subfield)[], prefix: string[] = []): string[][] {
  return fields.flatMap((field) => {
    if (field.type === "location") return [[...prefix, field.name]];
    if (field.type === "group") return locationPaths(field.fields, [...prefix, field.name]);
    return [];
  });
}

function describeFields(main: TableBuilder, fields: Field[], owner: Owner): TableDescription[] {
  const extra: TableDescription[] = [];
  for (const field of fields) {
    const column = toSnakeCase(field.name);
    if (field.type === "group") {
      if (field.multiple) {
        const child = ownedTable(owner, fieldTableName(owner.table, column), "child", [field.name]);
        child.column({ name: "id", type: ID, notNull: true, field: [] });
        child.column({ name: "position", type: { kind: "integer" }, notNull: true, field: [] });
        child.primaryKey(["id"]);
        child.index([owner.column, "position"]);
        for (const subfield of field.fields) {
          valueColumns(child, toSnakeCase(subfield.name), subfield, [field.name, subfield.name]);
        }
        extra.push(child.build());
      } else {
        for (const subfield of field.fields) {
          const name = groupColumnName(column, toSnakeCase(subfield.name));
          valueColumns(main, name, subfield, [field.name, subfield.name]);
        }
      }
      continue;
    }
    if ("multiple" in field && field.multiple) {
      extra.push(joinTable(owner, column, field));
      continue;
    }
    valueColumns(main, column, field, [field.name]);
  }
  return [main.build(), ...extra];
}

/** The column (and its foreign key) of a single value, in the main or a child table. */
function valueColumns(
  table: TableBuilder,
  name: string,
  field: Exclude<Field, { type: "group" }> | Subfield,
  path: string[],
): void {
  if (field.filterable === true) {
    table.index(
      field.type === "location"
        ? [groupColumnName(name, "lat"), groupColumnName(name, "lng")]
        : [name],
    );
  }
  switch (field.type) {
    case "location":
      // Like a group of three: `<name>__lat`, `<name>__lng`, `<name>__address`.
      table.column({
        name: groupColumnName(name, "lat"),
        type: FLOAT,
        notNull: false,
        field: [...path, "lat"],
      });
      table.column({
        name: groupColumnName(name, "lng"),
        type: FLOAT,
        notNull: false,
        field: [...path, "lng"],
      });
      table.column({
        name: groupColumnName(name, "address"),
        type: { kind: "text" },
        notNull: false,
        field: [...path, "address"],
      });
      return;
    case "relation":
      referenceColumn(table, name, path, ENTRIES);
      return;
    case "media":
      referenceColumn(table, name, path, MEDIA);
      return;
    case "term":
      referenceColumn(table, name, path, TERMS);
      return;
    case "select":
      // A multiple select inside a group is a JSON list (ADR 0003).
      table.column({
        name,
        type: field.multiple ? { kind: "json" } : { kind: "text" },
        notNull: false,
        field: path,
      });
      return;
    default:
      table.column({ name, type: scalarType(field), notNull: false, field: path });
  }
}

/** 8 bytes in both dialects: `double precision` on Postgres, `REAL` on SQLite. */
const FLOAT: ColumnType = { kind: "float" };

function referenceColumn(table: TableBuilder, name: string, path: string[], target: Target): void {
  table.column({ name, type: ID, notNull: false, field: path });
  table.foreignKey([name], target.table, [target.column], target.onDelete.single);
  table.index([name]);
}

function scalarType(
  field: Extract<
    Field,
    { type: "text" | "richText" | "number" | "boolean" | "date" | "url" | "email" }
  >,
): ColumnType {
  switch (field.type) {
    case "text":
    case "url":
    case "email":
      return { kind: "text" };
    case "richText":
      return { kind: "json" };
    case "number":
      if (field.decimals !== undefined && field.decimals > 0) {
        return { kind: "decimal", decimals: field.decimals };
      }
      return field.integer || field.decimals === 0 ? { kind: "integer" } : { kind: "float" };
    case "boolean":
      return { kind: "boolean" };
    case "date":
      return field.mode === "date" ? { kind: "date" } : { kind: "timestamp" };
  }
}

/** Join table of a multiple `select`, `relation`, `media` or `term` field. */
function joinTable(
  owner: Owner,
  column: string,
  field: Extract<Field, { type: "select" | "relation" | "media" | "term" }>,
): TableDescription {
  const table = ownedTable(owner, fieldTableName(owner.table, column), "join", [field.name]);
  const target =
    field.type === "relation"
      ? { valueColumn: "target_id", ...ENTRIES }
      : field.type === "media"
        ? { valueColumn: "media_id", ...MEDIA }
        : field.type === "term"
          ? { valueColumn: "term_id", ...TERMS }
          : undefined;
  const valueColumn = target?.valueColumn ?? "value";
  table.column({
    name: valueColumn,
    type: target === undefined ? { kind: "text" } : ID,
    notNull: true,
    field: [field.name],
  });
  table.column({ name: "position", type: { kind: "integer" }, notNull: true, field: [] });
  table.primaryKey([owner.column, valueColumn]);
  table.index([owner.column, "position"]);
  if (target === undefined && field.filterable === true) table.index([valueColumn]);
  if (target !== undefined) {
    table.foreignKey([valueColumn], target.table, [target.column], target.onDelete.multiple);
    table.index([valueColumn]);
  }
  return table.build();
}

/** A join or child table whose rows belong to a row of the owner table. */
function ownedTable(
  owner: Owner,
  name: string,
  role: "join" | "child",
  field: string[],
): TableBuilder {
  const table = new TableBuilder(name, role, field);
  table.column({ name: owner.column, type: owner.type, notNull: true, field: [] });
  table.foreignKey([owner.column], owner.table, [owner.referencedColumn], "cascade");
  return table;
}

class TableBuilder {
  private readonly columns: ColumnDescription[] = [];
  private readonly foreignKeys: ForeignKeyDescription[] = [];
  private readonly indexes: IndexDescription[] = [];
  private pk: { name: string; columns: string[] } | undefined;
  private readonly name: string;
  private readonly role: TableDescription["role"];
  private readonly field: string[];

  constructor(name: string, role: TableDescription["role"], field: string[]) {
    this.name = name;
    this.role = role;
    this.field = field;
  }

  column(column: ColumnDescription): void {
    this.columns.push(column);
  }

  primaryKey(columns: string[]): void {
    this.pk = { name: constraintName("pk", this.name, ...columns), columns };
  }

  foreignKey(columns: string[], table: string, foreignColumns: string[], onDelete: OnDelete) {
    const name = constraintName("fk", this.name, ...columns, table, ...foreignColumns);
    this.foreignKeys.push({ name, columns, table, foreignColumns, onDelete });
  }

  index(columns: string[], unique = false): void {
    const name = constraintName(unique ? "uq" : "ix", this.name, ...columns);
    if (!this.indexes.some((index) => index.name === name))
      this.indexes.push({ name, columns, unique });
  }

  build(): TableDescription {
    if (this.pk === undefined) throw new Error(`Table ${this.name} has no primary key`);
    return {
      name: this.name,
      role: this.role,
      field: this.field,
      columns: this.columns,
      primaryKey: this.pk,
      foreignKeys: this.foreignKeys,
      indexes: this.indexes,
    };
  }
}
