# 0013. Taxonomies, terms and singletons

- Status: Accepted
- Date: 2026-12-04

## Context

Phase 1 task 6 adds the engine for taxonomies, terms and singletons. The contracts exist (ADR 0003, `TaxonomySchema`, `SingletonSchema`) and so do the tables, but several behaviors were open: whether terms are localized, how their slugs and hierarchy behave, what deleting a term or a taxonomy does to content, how entries get their terms, how singletons are read before they exist, and how references between definitions are checked when they can be circular.

## Decision

### Terms

- **No locale in phase 1.** `cms_terms` has no locale column. When terms are translated, it will be an additive table `cms_term_translations (term_id, locale, name, slug)`, never a `locale` column on `cms_terms`: a term stays one row, so translating it does not duplicate it (the WordPress problem, where each translation is a separate term and assignments must be kept in sync).
- **Slugs** follow the entry rules (ADR 0012): generated from `name` with `slugify`, unique per taxonomy, `-2`, `-3`… on collision; a typed slug is normalized, and a typed slug that is taken is an error. A term has no publication, so its slug does not follow the name after creation: it only changes when edited.
- **Slug history for terms.** Archive URLs of terms (`/category/x`) are public like those of entries, so every slug change of a term is recorded. `cms_slug_history` is generalized: `(subject_type: 'entry' | 'term', subject_id, slug, locale nullable, changed_at)`. It has no foreign key; the services delete the history together with its subject.
- **Hierarchy.** `parent` only in hierarchical taxonomies; the parent must be a term of the same taxonomy and cycles are refused.
- **Deleting a term:**
  - Its children move to the deleted term's parent (as WordPress does), not to the root.
  - Its rows in `cms_entry_terms` are deleted by cascade, and `term` fields that used it become `null` (single) or lose the value (multiple). If such a field is required, published entries become incomplete (ADR 0007).
  - Before deleting, the dry run reports how many entries are affected (assignments and `term` fields); a term in use needs an explicit confirmation.

### Taxonomies

- Code-defined taxonomies are applied at boot and runtime ones are loaded from the store, as collections (ADR 0007). A slug defined in both is a boot error.
- **Hierarchical to flat:** the dry run reports how many terms would lose their parent; with confirmation, `parent` is set to `null` for every term of the taxonomy.
- **Deleting a taxonomy** is refused while a collection lists it in `supports.taxonomies` or a `term` field points to it. Otherwise it needs a confirmation when it has terms, and deletes the terms with their assignments and slug history.

### Entry terms

- The entry input has `terms: { [taxonomy]: termId[] }`. In an update, a taxonomy present in `terms` replaces that taxonomy's whole set; taxonomies that are absent are not touched; an empty array removes all.
- The taxonomy must be listed in the collection's `supports.taxonomies` and every term must belong to it. The order is stored in `cms_entry_terms.position`.
- Revisions store the terms; restoring a revision restores them (terms deleted since then are skipped).

### Singletons

- One row per locale (ADR 0003). `get` for a locale without a row returns the field defaults with `exists: false`; the row is created by the first `update`. There is no fallback to `defaultLocale`: that belongs to rendering (phase 3).
- `update` is partial (as with entries; `null` clears a field) and always uses the publish rules: singletons have no drafts.
- Stored data that no longer passes the rules (a required field added later) is still served, with `invalid: true`; saving requires completing it (ADR 0007).
- No revisions in phase 1 (`cms_revisions` belongs to entries).

### References between definitions

References (`supports.taxonomies`, `term` fields, `relation.to`, also inside groups) can be circular: a collection that relates to itself, or two collections that relate to each other. So they are checked in two passes:

1. Every taxonomy, singleton and collection is registered without resolving references.
2. All references are checked against the complete set (`findReferenceIssues` in `@coreleaf/schema`).

At runtime the same check runs against the registry as it would be after the change; a change that leaves a broken reference is refused.

## Consequences

- Term translations can be added later without migrating existing terms or assignments.
- One redirect table serves entries and terms; without a foreign key, deletes must clean it explicitly (entries, terms, and collections or taxonomies that are dropped).
- Deleting terms and flattening taxonomies never loses data silently: the dry run shows the impact first.
- Circular references between collections are allowed and validated as a whole.
