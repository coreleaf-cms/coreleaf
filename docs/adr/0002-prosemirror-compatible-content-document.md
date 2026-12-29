# 0002. Content document as ProseMirror-compatible JSON

- Status: Accepted
- Date: 2026-12-04
- Amended: 2026-12-04 (content expressions validated with `prosemirror-model`)

## Context

WordPress stores rich content as HTML in `post_content`, with Gutenberg blocks encoded as HTML comments. Content is therefore coupled to markup decisions made by the theme and editor of the day, hard to validate, hard to query and hard to render anywhere other than a web page (headless clients, email, feeds).

The editor planned for phase 2 is Tiptap, which is built on ProseMirror and uses its JSON document format.

## Decision

Rich content is stored as a **versioned JSON tree compatible with ProseMirror**:

```ts
{ type: "doc", version: 1, content: Node[] }
Node = { type, attrs?, content?, marks?, text? }
```

Validation has two layers, both in `@coreleaf/schema`:

1. `DocumentSchema` validates structure only: tree shape, `type: "doc"`, the format `version`, and text node rules (`text` only on non-empty `text` nodes, which have no children).
2. `createContentRegistry()` returns an **extensible registry** of node and mark types. Each node type declares, as in ProseMirror's `NodeSpec`:
   - `group?`: space-separated group names (`block`, `inline media`). A node is inline when its groups include `inline`.
   - `content?`: a ProseMirror **content expression** (`inline*`, `listItem+`, `paragraph block*`, `column{2,4}`). Omitted, the node is a leaf.
   - `marks?`: the marks allowed in its content (`""` for none).
   - `attrs?`: a Zod schema for its attributes.

   Marks declare an optional `attrs` schema. `registry.documentSchema` validates a document in two passes: first, known node and mark types and their `attrs` with Zod (precise issue paths); then content expressions and allowed marks with a **`prosemirror-model` `Schema` built from the registry** (`registry.toProseMirrorSchema()`). The `doc` node's content expression defaults to `block*` and can be changed per registry. Registries have no global state and read their types at validation time, so blocks registered later by the editor or by plugins are recognized.

   Using ProseMirror's own schema means the editor (Tiptap, phase 2) and the server share exactly the same content rules instead of two implementations that can drift apart. `prosemirror-model` is a dependency of `@coreleaf/schema` (approved 2026-12-04).

`doc` and `text` are reserved; namespaced names (`acme/callout`) let plugins add blocks without collisions.

## Consequences

- Content is independent of the theme: themes render the tree, they do not own the stored markup. Switching themes never rewrites content.
- The same document can be rendered to HTML, served raw to headless clients or transformed for other channels.
- The `version` field allows explicit migrations of the document format.
- Content rules use ProseMirror's full content expression syntax, so structures such as "a list contains only list items" or "columns hold two to four columns" are enforced on the server. The first version of the registry (`@coreleaf/schema` 0.1.0) only had `block` | `inline` content models; it was replaced before any other package used it.
- Attrs are validated with Zod, not by ProseMirror: the ProseMirror schema built for validation declares no attrs. The editor declares its own attrs per extension and must stay consistent with the Zod schemas registered here.
- Unknown block types fail validation in the typed layer. Uninstalling a plugin that defined blocks needs a policy (keep and flag, or fallback rendering), to be decided with the plugin runtime.
