# 0003. Data model: `entries` table plus one table per collection

- Status: Accepted
- Date: 2026-12-04
- Amended: 2026-12-04 (`group` and `term` fields, exact decimals; single references inside groups)

## Context

WordPress keeps every content type in `wp_posts` and every custom field in `wp_postmeta`, an entity-attribute-value table where values are untyped strings. Queries on custom fields need joins per field, cannot use proper indexes or constraints, and plugins pile unrelated data into the same tables. Site configuration (`wp_options`) also lives next to content and is often serialized PHP.

At the same time, a single shared table for what all content has in common is what makes WordPress features (revisions, drafts, permalinks, search, menus linking to "any content") generic.

## Decision

- An **`entries` table** holds what every entry has regardless of its collection: `id`, `collection`, `slug`, `status`, `author`, `locale`, `createdAt`, `updatedAt`, `publishedAt`. These names are reserved and cannot be used as field names. They are part of the collection contract from phase 0 (`RESERVED_FIELD_NAMES` in `@coreleaf/schema`), so adding them later would be a breaking change; the actual database columns are created in phase 1.
- **Each collection gets its own table** with one typed column per field, generated from the collection definition (`defineCollection`, validated by `CollectionSchema` in `@coreleaf/schema`). Its rows reference `entries.id` one-to-one.
- Multi-value fields (`relation`, `media`, `term` and `select` with `multiple: true`) and taxonomies use join tables, not serialized arrays.
- Rich text fields store the JSON document described in ADR 0002.
- Configuration and settings live in their own tables, separate from content.
- Input data is validated by `collectionToEntrySchema(collection)` before it reaches the database.

### Field storage added in phase 1 (task 0)

Real pages (product variants, hotel lists) showed structured data that the eight initial field types could not express. Three additions, decided on 2026-12-04:

- **`group` fields** hold their own subfields.
  - Single group: prefixed columns in the collection table, `<field>__<subfield>`. The double underscore cannot clash with field names, which are camelCase.
  - Multiple group: a child table `<collection>__<field>` with its own `id`, `entry_id` (FK, `ON DELETE CASCADE`) and `position`.
  - Revisions store the full snapshot of an entry, child rows included.
  - Subfields can be any type except `richText` and `group`: one level only in phase 1. `id`, `entryId`, `locale` and `position` are reserved subfield names, because they are columns of the child table. `entryId` is also a reserved field name: it is the key of every collection table.
  - `relation`, `media` and `term` subfields hold **one** value: the contract refuses `multiple: true` on them. A list of references per group item would need join tables nested under the child table, with names longer than Postgres's 63-byte limit. When repeatable data needs several references of its own, it is modeled as a separate collection with a `relation` to the parent entry.
  - A `select` subfield can be multiple. Its values are a closed list and need no foreign key, so they are stored in one JSON column (`jsonb` on Postgres, `TEXT` holding JSON on SQLite) and validated by Zod against the field's options.
  - `min` and `max` item counts are part of the Zod schema, so the server enforces them; the admin never does it alone.
- **`term` fields** point to a term of a declared taxonomy. This is different from `supports.taxonomies`:
  - `supports.taxonomies` classifies the whole entry (like categories and tags in WordPress), through the join table between entries and terms.
  - A `term` field is a term as a property of a piece of data, such as the size of a product variant.
  - Single: a column with an FK to `terms` (`ON DELETE SET NULL`). Multiple: a join table of the field's own. The database layer checks that the term belongs to the declared taxonomy.
- **Exact decimals:** `number` fields accept `decimals` (0–6).
  - Postgres stores `NUMERIC(18, decimals)`.
  - SQLite has no real decimal type and `REAL` has floating-point errors, so it stores an `INTEGER` scaled by `10^decimals` (`199.90` with `decimals: 2` is `19990`).
  - With `decimals > 0`, values travel through TypeScript and the API as strings (`"199.90"`), never as JS numbers; the database layer converts both ways.
  - Currencies are out of scope; a `money` type may come later.

### UI hints (phase 2, task 6b)

A field may carry `admin`, hints for the admin that never change the data, the columns or the validation:

- `placement: "main" | "sidebar"`: where the entry form shows the field; `"main"` when absent. Top-level fields only: a subfield goes with its group, and the schema refuses `placement` on one.
- `multiline: boolean`, on `text` only: a `<textarea>` instead of a one-line input.

The hints are optional and additive: a definition without them is unchanged, and adding one changes no table. The built-in collections put `featuredImage` in the sidebar and make `excerpt` multiline. The collection builder (phase 2, task 9) shows and keeps them. Unknown keys under `admin` are refused, so a new hint is a change of this contract.

## Consequences

- No EAV: fields have real types, indexes and constraints, and queries on fields are plain SQL.
- Generic features (revisions, drafts, routing, cross-collection listing) work on `entries` without knowing each collection.
- Changing a collection definition changes the database schema: collections registered by plugins require generating and applying migrations at runtime, safely and reversibly. This is the main cost of this decision and belongs to the `@coreleaf/db` work.
- Reading a full entry needs a join between `entries` and the collection table; the core hides it behind its API.
- Removing a field or a collection must be an explicit, non-destructive-by-default operation.
